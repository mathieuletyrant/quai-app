import { journalSourceNames, say, type Service } from "@quai/api"
import type { CallRequest } from "@quai/domain/home/HomeLink.ts"
import { type Cause, Context, Effect, Layer, Option } from "effect"
import { type HttpClientError, HttpClientRequest, type HttpClientResponse } from "effect/http"
import type { ServiceError } from "./Errors.ts"
import { Journal } from "./Journal.ts"
import { ServiceAuth } from "./ServiceAuth.ts"

/** What a service answered a call, or why it didn't. */
export type CallAnswer =
  | { readonly _tag: "Answered"; readonly status: number; readonly body: string }
  | { readonly _tag: "Failed"; readonly reason: string }

/**
 * Largest response body Quai reads; bigger ones come back as a failure. Sized for the library
 * lists: Radarr's `/api/v3/movie` runs to a few kilobytes per title, 17 MB for 10 000 movies as
 * recorded. Too small a cap fails a big library at every read, and every reader asks it again.
 */
export const maxBodyBytes = 64_000_000

/**
 * A response's body, or None when it is larger than `maxBodyBytes`: the length it declares is
 * checked before anything is read, so a huge answer is never held in memory.
 */
export const boundedBody = (response: HttpClientResponse.HttpClientResponse) => {
  const length = Number(response.headers["content-length"])
  if (length > maxBodyBytes) return Effect.succeed(Option.none<string>())
  return Effect.map(
    response.text,
    (body) => Buffer.byteLength(body) > maxBodyBytes ? Option.none<string>() : Option.some(body)
  )
}

/** Quai Home waits this long for a service, unless the call says otherwise. */
export const defaultCallTimeoutMs = 10_000

/** A body of text fields only: what a form carries. */
const isForm = (body: unknown): body is Readonly<Record<string, string>> =>
  typeof body === "object" && body !== null && !Array.isArray(body) &&
  Object.values(body).every((value) => typeof value === "string")

const failed = (reason: string): CallAnswer => ({ _tag: "Failed", reason })

/**
 * Runs the calls Quai makes to the services, on the LAN, with their keys. Never fails: anything that
 * goes wrong is a `Failed` the caller can read. The journal gets a line when a service stops
 * answering (unreachable, a login refused, too slow) and when it answers again: once per streak,
 * not per call.
 */
export class Calls extends Context.Service<Calls, {
  readonly run: (call: CallRequest, options?: { readonly timeoutMs?: number }) => Effect.Effect<CallAnswer>
}>()("quai-home/Calls") {
  static readonly layer = Layer.effect(
    Calls,
    Effect.gen(function*() {
      const auth = yield* ServiceAuth
      const journal = yield* Journal
      /** Why each service doesn't answer, while it doesn't. */
      const failing = new Map<Service, string>()
      const reached = (service: Service) =>
        Effect.suspend(() => {
          if (!failing.delete(service)) return Effect.void
          return journal.note({
            level: "info",
            source: service,
            kind: "service.reached",
            text: say({
              en: `Quai Home reaches ${journalSourceNames[service]} again`,
              fr: `Quai Home joint de nouveau ${journalSourceNames[service]}`
            })
          })
        })
      const unreached = (service: Service, reason: string) =>
        Effect.suspend(() => {
          if (failing.get(service) === reason) return Effect.void
          failing.set(service, reason)
          return journal.note({
            level: "warn",
            source: service,
            kind: "service.unreached",
            text: say({
              en: `Quai Home can't reach ${journalSourceNames[service]}: ${reason}`,
              fr: `Quai Home ne peut pas joindre ${journalSourceNames[service]}\u00a0: ${reason}`
            })
          })
        })

      const requestOf = (call: CallRequest) => {
        const request = call.method === "GET"
          ? HttpClientRequest.get(call.path)
          : call.method === "DELETE"
          ? HttpClientRequest.delete(call.path)
          : call.method === "PATCH"
          ? HttpClientRequest.patch(call.path)
          : call.method === "PUT"
          ? HttpClientRequest.put(call.path)
          : HttpClientRequest.post(call.path)
        if (call.body === undefined) return request
        // rTorrent's XML-RPC: the body is the XML itself.
        if (typeof call.body === "string") return HttpClientRequest.bodyText(request, call.body, "text/xml")
        // qBittorrent reads a POST's parameters from a form only, never JSON nor the query.
        return call.service === "qbittorrent" && isForm(call.body)
          ? HttpClientRequest.bodyUrlParams(request, call.body)
          : HttpClientRequest.bodyJsonUnsafe(request, call.body)
      }

      /** A call's answer, or why there's none: a too-large body is a `Failed`; what didn't answer fails. */
      const exchange = (call: CallRequest) =>
        Effect.flatMap(
          auth.execute(call.service, requestOf(call)),
          (response) =>
            Effect.map(boundedBody(response), (body): CallAnswer =>
              Option.match(body, {
                onNone: () => failed(say({ en: "too large", fr: "trop volumineux" })),
                onSome: (text) => ({ _tag: "Answered", status: response.status, body: text })
              }))
        )

      /** The service didn't answer (unreachable, a login refused, too slow): the journal hears it once, the caller each time. */
      const notAnswered =
        (call: CallRequest) => (error: ServiceError | HttpClientError.HttpClientError | Cause.TimeoutError) => {
          const reason = error._tag === "ServiceError"
            ? error.message
            : error._tag === "TimeoutError"
            ? say({ en: "timed out", fr: "délai dépassé" })
            : say({ en: "could not read the response", fr: "réponse illisible" })
          return Effect.as(unreached(call.service, reason), failed(reason))
        }

      return {
        run: (call, options) =>
          Effect.flatMap(auth.configured, (configured) =>
            !configured.includes(call.service)
              ? Effect.succeed(failed(say({
                en: `${call.service} is not configured`,
                fr: `${call.service} n'est pas configuré`
              })))
              : exchange(call).pipe(
                Effect.timeout(options?.timeoutMs ?? defaultCallTimeoutMs),
                Effect.tap(() => reached(call.service)),
                Effect.catch(notAnswered(call))
              ))
      }
    })
  )
}
