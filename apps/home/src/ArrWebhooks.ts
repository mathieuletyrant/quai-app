import { type HomeProtocol, say } from "@quai/api"
import { Data, Effect, Layer, Option, PubSub, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HomeConfig } from "./Config.ts"
import { ServiceError } from "./Errors.ts"
import { HomeKey } from "./HomeKey.ts"
import { Journal } from "./Journal.ts"
import { LocalHome } from "./LocalHome.ts"
import { ensureSeerrWebhook } from "./SeerrWebhook.ts"
import { ServiceAuth } from "./ServiceAuth.ts"
import { ServiceSettings } from "./ServiceSettings.ts"
import { webhookUrl } from "./Webhooks.ts"

const Notifications = Schema.Array(Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  implementation: Schema.String
}))

/** Radarr or Sonarr answered, and didn't take the webhook: `reason`, in its words when it has some. */
export class WebhookRefused extends Data.TaggedError("WebhookRefused")<{ readonly reason: string }> {}

const Validation = Schema.Array(Schema.Struct({ errorMessage: Schema.String }))
const decodeValidation = Schema.decodeUnknownOption(Schema.fromJsonString(Validation))

/** A reason no longer than an alert's line. */
const reasonAtMost = 160

/**
 * Why Radarr or Sonarr didn't take the webhook: what it says of the URL it tried (it posts a test to
 * it before saving), else its status.
 */
export const refusal = (status: number, body: string): string => {
  const said = Option.getOrUndefined(decodeValidation(body))?.[0]?.errorMessage.trim()
  const reason = said === undefined || said === "" ? `HTTP ${status}` : said
  return reason.length > reasonAtMost ? `${reason.slice(0, reasonAtMost - 1)}…` : reason
}

/** What the No webhook alert says while `QUAI_INTERNAL_URL` isn't set. */
export const urlNotSet = say({ en: "QUAI_INTERNAL_URL isn't set", fr: "QUAI_INTERNAL_URL n'est pas défini" })

/** The name Quai's webhook carries in Radarr and Sonarr, so it finds (and later removes) its own. */
export const webhookName = "Quai"

/** The notification Quai asks for. Radarr and Sonarr share the Webhook implementation. */
export const webhookBody = (service: "radarr" | "sonarr", url: string) => ({
  name: webhookName,
  implementation: "Webhook",
  configContract: "WebhookSettings",
  onGrab: true,
  onDownload: true,
  onUpgrade: true,
  // An import that waits for someone: the activity says so.
  onManualInteractionRequired: true,
  ...(service === "radarr" ? { onMovieAdded: true } : { onSeriesAdd: true }),
  // A title deleted in Radarr or Sonarr itself: its activities end with it.
  ...(service === "radarr" ? { onMovieDelete: true } : { onSeriesDelete: true }),
  tags: [],
  fields: [
    { name: "url", value: url },
    { name: "method", value: 1 }
  ]
})

/**
 * Makes sure Radarr or Sonarr calls Quai Home: creates the webhook, or points the existing one at
 * `url`.
 */
export const ensureWebhook = (service: "radarr" | "sonarr", url: string) =>
  Effect.gen(function*() {
    const auth = yield* ServiceAuth
    const existing = yield* auth.execute(service, HttpClientRequest.get("/api/v3/notification")).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Notifications))
    )
    const mine = existing.find((notification) =>
      notification.name === webhookName && notification.implementation === "Webhook"
    )
    const body = webhookBody(service, url)
    const request = mine === undefined
      ? HttpClientRequest.post("/api/v3/notification")
      : HttpClientRequest.put(`/api/v3/notification/${mine.id}`)
    const response = yield* auth.execute(
      service,
      request.pipe(HttpClientRequest.bodyJsonUnsafe(mine === undefined ? body : { ...body, id: mine.id }))
    )
    if (response.status >= 300) {
      return yield* new WebhookRefused({ reason: refusal(response.status, yield* response.text) })
    }
    return mine === undefined ? "created" as const : "updated" as const
  }).pipe(Effect.mapError((cause) =>
    new ServiceError({
      service,
      message: say({ en: "could not set up the webhook", fr: "le webhook n'a pas pu être mis en place" }),
      cause
    })
  ))

/** Why a service has no webhook after a failed setup; undefined when it didn't answer, which says nothing of it. */
export const missingAfter = (error: ServiceError): string | undefined =>
  error.cause instanceof WebhookRefused ? error.cause.reason : undefined

/**
 * Makes sure Radarr, Sonarr and Seerr post their webhooks to Quai Home: on start, and again for a
 * service whose address or key changes on the Services page. Radarr or Sonarr that doesn't answer is
 * logged once and asked again every minute until it does. The domain hears what became of
 * Radarr's and Sonarr's (GLOSSARY: No webhook): set up, or missing and why. Seerr's isn't said: its
 * requests are polled all the same.
 */
export const WebhookSetupLive = Layer.effectDiscard(
  Effect.gen(function*() {
    const config = yield* HomeConfig
    const settings = yield* ServiceSettings
    const auth = yield* ServiceAuth
    const { webhookToken: token } = yield* HomeKey
    const journal = yield* Journal
    const local = yield* LocalHome
    const internalUrl = config.internalUrl
    if (internalUrl === null) {
      yield* Effect.logInfo("QUAI_INTERNAL_URL not set: not setting up the Radarr, Sonarr and Seerr webhooks")
      yield* journal.note({
        level: "info",
        source: "home",
        kind: "webhook.skipped",
        text: say({ en: `Webhooks not set up: ${urlNotSet}`, fr: `Webhooks non mis en place\u00a0: ${urlNotSet}` })
      })
    }
    const name = { radarr: "Radarr", sonarr: "Sonarr", seerr: "Seerr" } as const
    const done = (service: keyof typeof name, result: "created" | "updated") =>
      Effect.andThen(
        Effect.logInfo(`${service} webhook ${result}`),
        journal.note({
          level: "info",
          source: service,
          kind: "webhook.setup",
          text: say({
            en: `${name[service]}'s webhook to Quai Home ${result}`,
            fr: `Webhook de ${name[service]} vers Quai Home ${result === "created" ? "créé" : "mis à jour"}`
          })
        })
      )
    const refused = (service: keyof typeof name, error: ServiceError) =>
      Effect.andThen(
        Effect.logWarning(`${service}: ${error.message}`, error.cause),
        journal.note({
          level: "error",
          source: service,
          kind: "webhook.failed",
          // With what the service said of the address, when it answered: what to put right.
          text: say({
            en: `${name[service]}: ${error.message}${said(error)}`,
            fr: `${name[service]}\u00a0: ${error.message}${said(error)}`
          })
        })
      )
    const said = (error: ServiceError) => missingAfter(error) === undefined ? "" : ` (${missingAfter(error)})`
    /** Radarr or Sonarr that didn't answer the last setup: asked again every minute. */
    const unanswered = new Set<"radarr" | "sonarr">()
    const setUp = (service: HomeProtocol.HomeService) =>
      Effect.gen(function*() {
        const configured = (yield* auth.configured).includes(service)
        if (service === "radarr" || service === "sonarr") {
          // Not one of the home's (any more): it has no webhook to miss.
          const again = unanswered.delete(service)
          if (!configured) return yield* local.webhookSetup(service)
          if (internalUrl === null) return yield* local.webhookSetup(service, urlNotSet)
          yield* ensureWebhook(service, webhookUrl(internalUrl, service, token)).pipe(
            Effect.tap((result) => Effect.andThen(done(service, result), local.webhookSetup(service))),
            Effect.catchTag("ServiceError", (error) => {
              const missing = missingAfter(error)
              if (missing !== undefined) {
                return Effect.andThen(refused(service, error), local.webhookSetup(service, missing))
              }
              unanswered.add(service)
              // Still not answering: said once, not every minute.
              return again ? Effect.void : refused(service, error)
            })
          )
        } else if (service === "seerr" && configured && internalUrl !== null) {
          yield* ensureSeerrWebhook(webhookUrl(internalUrl, "seerr", token), token).pipe(
            Effect.tap((result) =>
              result === "taken"
                ? Effect.andThen(
                  Effect.logInfo(
                    "seerr: its webhook already posts elsewhere, left as it is; Quai Home polls the pending requests instead"
                  ),
                  journal.note({
                    level: "warn",
                    source: "seerr",
                    kind: "webhook.taken",
                    text: say({
                      en:
                        "Seerr's webhook already posts elsewhere: left as it is, Quai Home polls the requests instead",
                      fr:
                        "Le webhook de Seerr envoie déjà ailleurs\u00a0: laissé tel quel, Quai Home interroge les demandes à la place"
                    })
                  })
                )
                : done("seerr", result)
            ),
            Effect.catchTag("ServiceError", (error) => refused("seerr", error))
          )
        }
      })
    const changes = yield* settings.changes
    for (const service of ["radarr", "sonarr", "seerr"] as const) yield* setUp(service)
    yield* Effect.forever(
      PubSub.take(changes).pipe(
        Effect.timeoutOption("1 minute"),
        Effect.flatMap(Option.match({
          onNone: () => Effect.forEach([...unanswered], setUp, { discard: true }),
          onSome: setUp
        }))
      )
    )
  }).pipe(Effect.forkScoped)
)
