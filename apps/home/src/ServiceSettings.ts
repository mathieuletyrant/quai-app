import {
  type AccessHeaderInput,
  DownloadClientService,
  type HomeProtocol,
  InvalidService,
  say,
  type ServiceInput,
  type ServiceSetup,
  SetByEnvironment,
  type WebAddresses,
  type WebAddressField
} from "@quai/api"
import type { WebUrls } from "@quai/domain/home/HomeLink.ts"
import { type AccessHeader, checkAccessHeaders } from "@quai/domain/PublicAccess.ts"
import { Context, Effect, FileSystem, Layer, PubSub, Redacted, Ref, Schema, type Scope } from "effect"
import { randomBytes } from "node:crypto"
import { dirname, join } from "node:path"
import { allServices, type Endpoints, HomeConfig } from "./Config.ts"
import { StoreError } from "./Errors.ts"

type HomeService = HomeProtocol.HomeService

/**
 * What `services.json` holds: what the Services page saved, keys and access headers in clear (the
 * file is 0600). A service may hold its web addresses alone, when the environment sets its address and key.
 */
const Saved = Schema.Record(
  Schema.String,
  Schema.Struct({
    url: Schema.optionalKey(Schema.String),
    secret: Schema.optionalKey(Schema.String),
    username: Schema.optionalKey(Schema.String),
    /** Its access headers, for a service behind a proxy. */
    accessHeaders: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String }))),
    webUrl: Schema.optionalKey(Schema.String),
    publicUrl: Schema.optionalKey(Schema.String)
  })
)
type Saved = typeof Saved.Type
type SavedService = Saved[string]

const SavedJson = Schema.fromJsonString(Saved)

const noEndpoints: Endpoints = Object.fromEntries(allServices.map((service) => [service, null])) as unknown as Endpoints

/**
 * Writes a file of secrets whole, readable by Quai Home alone (0600): a temporary file renamed over
 * it, so a crash never leaves half of it.
 */
export const writePrivateFile = (fs: FileSystem.FileSystem, path: string, text: string) => {
  const temp = join(dirname(path), `.${randomBytes(6).toString("hex")}.tmp`)
  return fs.makeDirectory(dirname(path), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(temp, text, { mode: 0o600 })),
    Effect.andThen(fs.rename(temp, path)),
    Effect.tapError(() => Effect.ignore(fs.remove(temp, { force: true }))),
    Effect.mapError((cause) => new StoreError({ message: `could not write ${path}`, cause }))
  )
}

/**
 * The services that take a login rather than a key: the download clients, and Maintainerr, whose API
 * has no key (a login is then the one of a web server in front of it).
 */
export const takesLogin = (service: HomeService): service is DownloadClientService | "maintainerr" =>
  service === "maintainerr" || DownloadClientService.literals.some((client) => client === service)

/** A saved service as `ServiceAuth` uses it. A download client may log in without a user name. */
export const endpointOf = (service: HomeService, saved: SavedService): Endpoints[HomeService] =>
  saved.url === undefined
    ? null
    : takesLogin(service)
    ? {
      url: saved.url,
      username: saved.username ?? null,
      password: saved.secret === undefined ? null : Redacted.make(saved.secret)
    }
    : saved.secret === undefined
    ? null
    : { url: saved.url, apiKey: Redacted.make(saved.secret) }

/** Each service's access headers, for those that have some. */
export type ServiceAccessHeaders = Partial<Record<HomeService, ReadonlyArray<AccessHeader>>>

/** The access headers saved for a service; a file edited by hand into something unreadable has none. */
const savedAccessHeaders = (saved: SavedService | undefined): ReadonlyArray<AccessHeader> => {
  const read = checkAccessHeaders(saved?.accessHeaders ?? [])
  return typeof read === "string" ? [] : read
}

/**
 * The access headers the Services page sends, as they are saved: left out, the saved ones; none, none;
 * else those sent, each without a value keeping the one saved under its name, refused when one can't be used.
 */
const accessHeadersToSave = (
  sent: ReadonlyArray<AccessHeaderInput> | undefined,
  before: SavedService | undefined
): SavedService["accessHeaders"] | InvalidService => {
  if (sent === undefined) return before?.accessHeaders
  const savedValue = (name: string) =>
    before?.accessHeaders?.find((header) => header.name.toLowerCase() === name.trim().toLowerCase())?.value
  const entries = sent.map((header) => ({
    name: header.name.trim(),
    value: header.value === undefined || header.value.trim() === ""
      ? savedValue(header.name) ?? ""
      : header.value.trim()
  }))
  const checked = checkAccessHeaders(entries)
  if (typeof checked === "string") {
    return new InvalidService({
      message: say({ en: `Access headers: ${checked}`, fr: `En-têtes d'accès\u00a0: ${checked}` })
    })
  }
  return entries.length === 0 ? undefined : entries
}

/** An address as typed: trimmed, without its trailing slash, and http(s) or refused. */
const addressOf = (typed: string): string | InvalidService => {
  const url = typed.trim().replace(/\/+$/, "")
  return /^https?:\/\/[^\s/]+/.test(url)
    ? url
    : new InvalidService({
      message: say({
        en: "The address must start with http:// or https://",
        fr: "L'adresse doit commencer par http:// ou https://"
      })
    })
}

/** A service's web addresses, as the Services page shows them. */
const webOf = (saved: WebAddresses | undefined): WebAddresses => ({
  ...(saved?.webUrl === undefined ? {} : { webUrl: saved.webUrl }),
  ...(saved?.publicUrl === undefined ? {} : { publicUrl: saved.publicUrl })
})

const webFields: ReadonlyArray<WebAddressField> = ["webUrl", "publicUrl"]

/** Its web addresses as an iPhone tries them: at home first, then from outside. */
export const webUrlsOf = (web: WebAddresses): ReadonlyArray<string> =>
  [web.webUrl, web.publicUrl].filter((url) => url !== undefined)

/**
 * Checks the web addresses the Services page sends: each one http(s), or empty to clear it. They
 * replace the saved ones; the service's address and key stay.
 */
export const mergedWeb = (input: WebAddresses, before: SavedService | undefined): SavedService | InvalidService => {
  const { publicUrl: _publicUrl, webUrl: _webUrl, ...connection } = before ?? {}
  const web: Record<string, string> = {}
  for (const field of webFields) {
    const typed = input[field]?.trim() ?? ""
    if (typed === "") continue
    const url = addressOf(typed)
    if (url instanceof InvalidService) return url
    web[field] = url
  }
  return { ...connection, ...web }
}

/**
 * Checks what the Services page sends, and merges it into what was saved: a secret left out keeps
 * the saved one, as access headers left out do, and the web addresses stay. A URL must be http(s);
 * every service but a download client needs a key.
 */
export const merged = (
  service: HomeService,
  input: ServiceInput,
  before: SavedService | undefined
): SavedService | InvalidService => {
  const url = addressOf(input.url)
  if (url instanceof InvalidService) return url
  const secret = input.secret === undefined || input.secret === "" ? before?.secret : input.secret
  if (!takesLogin(service) && secret === undefined) {
    return new InvalidService({ message: say({ en: "The API key is missing", fr: "Il manque la clé d'API" }) })
  }
  const accessHeaders = accessHeadersToSave(input.accessHeaders, before)
  if (accessHeaders instanceof InvalidService) return accessHeaders
  const username = input.username?.trim()
  return {
    ...webOf(before),
    url,
    ...(secret === undefined ? {} : { secret }),
    ...(takesLogin(service) && username !== undefined && username !== "" ? { username } : {}),
    ...(accessHeaders === undefined ? {} : { accessHeaders })
  }
}

/** What removing a service leaves of it: its web addresses, else nothing. */
const withoutConnection = (all: Saved, service: HomeService): Saved => {
  const web = webOf(all[service])
  const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== service))
  return Object.keys(web).length === 0 ? rest : { ...rest, [service]: web }
}

/**
 * The services' addresses, keys and access headers, and their web addresses: the environment's
 * (`QUAI_RADARR_URL`…), which win, and what the console's Services page saved in
 * `/data/services.json`. Never sent to the Cloud: the Home only tells it which services it
 * reaches. A change applies at once, and is published to `changes`.
 */
export class ServiceSettings extends Context.Service<ServiceSettings, {
  readonly current: Effect.Effect<Endpoints>
  /** The access headers of each service behind a proxy: `QUAI_RADARR_HEADERS`, which wins, else those saved. */
  readonly accessHeaders: Effect.Effect<ServiceAccessHeaders>
  /** Where an iPhone opens each service's site, at home first, then from outside. */
  readonly webUrls: Effect.Effect<WebUrls>
  /** Each service as the Services page shows it: its source, its address, never its key. */
  readonly list: Effect.Effect<ReadonlyArray<ServiceSetup>>
  readonly save: (
    service: HomeService,
    input: ServiceInput
  ) => Effect.Effect<void, SetByEnvironment | InvalidService | StoreError>
  readonly saveWeb: (
    service: HomeService,
    input: WebAddresses
  ) => Effect.Effect<void, SetByEnvironment | InvalidService | StoreError>
  /** Its address and key; its web addresses stay. */
  readonly remove: (service: HomeService) => Effect.Effect<void, SetByEnvironment | StoreError>
  /** The services that change from now on, one by one. */
  readonly changes: Effect.Effect<PubSub.Subscription<HomeService>, never, Scope.Scope>
}>()("quai-home/ServiceSettings") {
  static readonly make = (path: string) =>
    Effect.gen(function*() {
      const config = yield* HomeConfig
      const fs = yield* FileSystem.FileSystem
      const fail = (message: string) => (cause: unknown) => new StoreError({ message, cause })

      const exists = yield* fs.exists(path).pipe(Effect.mapError(fail(`could not read ${path}`)))
      const initial: Saved = exists
        ? yield* fs.readFileString(path).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SavedJson)),
          Effect.catch((cause) =>
            Effect.as(Effect.logWarning(`${path} can't be read: no service saved from the console`, cause), {})
          )
        )
        : {}
      const saved = yield* Ref.make<Saved>(initial)
      const pubsub = yield* PubSub.unbounded<HomeService>()

      const fromEnvironment = (service: HomeService) => config[service] !== null

      const endpoints = (all: Saved): Endpoints => {
        const result: Record<string, unknown> = { ...noEndpoints }
        for (const service of allServices) {
          const own = all[service]
          result[service] = config[service] ?? (own === undefined ? null : endpointOf(service, own))
        }
        return result as unknown as Endpoints
      }

      const accessHeadersOf = (service: HomeService, all: Saved): ReadonlyArray<AccessHeader> =>
        config.accessHeaders[service] ?? savedAccessHeaders(all[service])

      const accessHeaders = (all: Saved): ServiceAccessHeaders =>
        Object.fromEntries(
          allServices.flatMap((service) => {
            const headers = accessHeadersOf(service, all)
            return headers.length === 0 ? [] : [[service, headers]]
          })
        )

      const accessSetupOf = (
        service: HomeService,
        all: Saved
      ): Pick<ServiceSetup, "accessHeaderNames" | "accessHeadersFromEnvironment"> => ({
        accessHeaderNames: accessHeadersOf(service, all).map((header) => header.name),
        accessHeadersFromEnvironment: config.accessHeaders[service] !== undefined
      })

      /** The web addresses the environment sets for a service: each one wins over the saved one. */
      const webFromEnvironment = (service: HomeService) =>
        webFields.filter((field) => config.webAddresses[service]?.[field] !== undefined)

      const webSetupOf = (service: HomeService, all: Saved): Pick<ServiceSetup, "web" | "webFromEnvironment"> => ({
        web: { ...webOf(all[service]), ...webOf(config.webAddresses[service]) },
        webFromEnvironment: webFromEnvironment(service)
      })

      const webUrls = (all: Saved): WebUrls =>
        Object.fromEntries(
          allServices.flatMap((service) => {
            const urls = webUrlsOf(webSetupOf(service, all).web)
            return urls.length === 0 ? [] : [[service, urls]]
          })
        )

      const write = (all: Saved) =>
        Effect.gen(function*() {
          const text = yield* Schema.encodeEffect(SavedJson)(all).pipe(
            Effect.mapError(fail("could not encode the services"))
          )
          yield* writePrivateFile(fs, path, text)
        })

      const update = (service: HomeService, change: (all: Saved) => Saved) =>
        Effect.gen(function*() {
          const next = change(yield* Ref.get(saved))
          yield* write(next)
          yield* Ref.set(saved, next)
          yield* PubSub.publish(pubsub, service)
        })

      const setByEnvironment = (service: HomeService) =>
        new SetByEnvironment({
          message: say({
            en: `Set by QUAI_${service.toUpperCase()}_* on Quai Home: change it there`,
            fr: `Défini par QUAI_${service.toUpperCase()}_* sur Quai Home\u00a0: modifiez-le là-bas`
          })
        })

      const setupOf = (service: HomeService, all: Saved): ServiceSetup => ({
        ...connectionOf(service, all),
        ...webSetupOf(service, all),
        ...accessSetupOf(service, all)
      })

      const connectionOf = (
        service: HomeService,
        all: Saved
      ): Pick<ServiceSetup, "service" | "source" | "url" | "username" | "hasSecret" | "suggestedUrl"> => {
        const env = config[service]
        if (env !== null) {
          return {
            service,
            source: "environment",
            url: env.url,
            ...("username" in env && env.username !== null ? { username: env.username } : {}),
            hasSecret: "apiKey" in env || env.password !== null
          }
        }
        const own = all[service]
        if (own?.url === undefined) {
          const suggestedUrl = config.suggestedUrls[service]
          return { service, source: "none", hasSecret: false, ...(suggestedUrl === undefined ? {} : { suggestedUrl }) }
        }
        return {
          service,
          source: "saved",
          url: own.url,
          ...(own.username === undefined ? {} : { username: own.username }),
          hasSecret: own.secret !== undefined
        }
      }

      return {
        current: Effect.map(Ref.get(saved), endpoints),
        accessHeaders: Effect.map(Ref.get(saved), accessHeaders),
        webUrls: Effect.map(Ref.get(saved), webUrls),
        list: Effect.map(Ref.get(saved), (all) => allServices.map((service) => setupOf(service, all))),
        save: (service, input) =>
          Effect.gen(function*() {
            if (fromEnvironment(service)) return yield* Effect.fail(setByEnvironment(service))
            const next = merged(service, input, (yield* Ref.get(saved))[service])
            if (next instanceof InvalidService) return yield* Effect.fail(next)
            yield* update(service, (all) => ({ ...all, [service]: next }))
          }),
        saveWeb: (service, input) =>
          Effect.gen(function*() {
            const fromEnv = webFromEnvironment(service)
            if (fromEnv.length === webFields.length) {
              return yield* Effect.fail(
                new SetByEnvironment({
                  message: say({
                    en: `Set by QUAI_${service.toUpperCase()}_WEB_URL and _PUBLIC_URL on Quai Home: change them there`,
                    fr:
                      `Définies par QUAI_${service.toUpperCase()}_WEB_URL et _PUBLIC_URL sur Quai Home\u00a0: modifiez-les là-bas`
                  })
                })
              )
            }
            // What the environment sets is left out: it wins anyway.
            const own = Object.fromEntries(
              webFields.filter((field) => !fromEnv.includes(field)).map((field) => [field, input[field]])
            )
            const next = mergedWeb(own, (yield* Ref.get(saved))[service])
            if (next instanceof InvalidService) return yield* Effect.fail(next)
            yield* update(service, (all) => {
              const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== service))
              return Object.keys(next).length === 0 ? rest : { ...rest, [service]: next }
            })
          }),
        remove: (service) =>
          Effect.gen(function*() {
            if (fromEnvironment(service)) return yield* Effect.fail(setByEnvironment(service))
            if ((yield* Ref.get(saved))[service]?.url === undefined) return
            yield* update(service, (all) => withoutConnection(all, service))
          }),
        changes: PubSub.subscribe(pubsub)
      } satisfies ServiceSettings["Service"]
    })

  static readonly layer = Layer.effect(
    ServiceSettings,
    Effect.gen(function*() {
      const { dataDir } = yield* HomeConfig
      return yield* ServiceSettings.make(join(dataDir, "services.json"))
    })
  )

  /** The environment's services only, nothing saved: for tests. */
  static readonly fromConfig = Layer.effect(
    ServiceSettings,
    Effect.gen(function*() {
      const config = yield* HomeConfig
      const pubsub = yield* PubSub.unbounded<HomeService>()
      const endpoints = Object.fromEntries(
        allServices.map((service) => [service, config[service]])
      ) as unknown as Endpoints
      return {
        current: Effect.succeed(endpoints),
        accessHeaders: Effect.succeed(config.accessHeaders),
        webUrls: Effect.succeed(
          Object.fromEntries(
            Object.entries(config.webAddresses).map(([service, web]) => [service, webUrlsOf(web ?? {})])
          )
        ),
        list: Effect.succeed([]),
        save: () => Effect.die(new Error("not in this test")),
        saveWeb: () => Effect.die(new Error("not in this test")),
        remove: () => Effect.die(new Error("not in this test")),
        changes: PubSub.subscribe(pubsub)
      }
    })
  )
}
