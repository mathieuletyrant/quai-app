import {
  DownloadClientService,
  type HomeProtocol,
  InvalidService,
  LibraryService,
  type ServiceInput,
  type ServiceSetup,
  SetByEnvironment,
  type WebAddresses,
  type WebAddressField
} from "@quai/api"
import type { WebUrls } from "@quai/domain/home/HomeLink.ts"
import { Context, Effect, FileSystem, Layer, PubSub, Redacted, Ref, Schema, type Scope } from "effect"
import { randomBytes } from "node:crypto"
import { dirname, join } from "node:path"
import { allServices, type Endpoints, HomeConfig } from "./Config.ts"
import { StoreError } from "./Errors.ts"

type HomeService = HomeProtocol.HomeService

/**
 * What `services.json` holds: what the Services page saved, keys in clear (the file is 0600). A
 * service may hold its web addresses alone, when the environment sets its address and key.
 */
const Saved = Schema.Record(
  Schema.String,
  Schema.Struct({
    url: Schema.optionalKey(Schema.String),
    secret: Schema.optionalKey(Schema.String),
    username: Schema.optionalKey(Schema.String),
    /** Radarr's or Sonarr's: the password of the web server's login, beside the key (`secret`). */
    password: Schema.optionalKey(Schema.String),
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

/** The services that take a login rather than a key: the download clients. */
export const takesLogin = (service: HomeService): service is DownloadClientService =>
  DownloadClientService.literals.some((client) => client === service)

/** The services that take, with their key, the login of a web server in front of them: Radarr and Sonarr. */
export const takesWebLogin = (service: HomeService): service is LibraryService =>
  LibraryService.literals.some((library) => library === service)

/** The saved login of the web server in front of Radarr or Sonarr: its user name and its password, or none. */
const webLoginOf = (service: HomeService, saved: SavedService) =>
  takesWebLogin(service) && saved.username !== undefined && saved.password !== undefined
    ? { login: { username: saved.username, password: Redacted.make(saved.password) } }
    : {}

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
    : { url: saved.url, apiKey: Redacted.make(saved.secret), ...webLoginOf(service, saved) }

/** The user name the environment sets: a download client's, or that of the web server's login, with its password. */
const usernameOf = (env: NonNullable<Endpoints[HomeService]>): Pick<ServiceSetup, "username" | "hasPassword"> => {
  if ("login" in env && env.login !== undefined) return { username: env.login.username, hasPassword: true }
  return "username" in env && env.username !== null ? { username: env.username } : {}
}

/** An address as typed: trimmed, without its trailing slash, and http(s) or refused. */
const addressOf = (typed: string): string | InvalidService => {
  const url = typed.trim().replace(/\/+$/, "")
  return /^https?:\/\/[^\s/]+/.test(url)
    ? url
    : new InvalidService({ message: "The address must start with http:// or https://" })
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
 * the saved one, and the web addresses stay. A URL must be http(s); every service but a download
 * client needs a key.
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
    return new InvalidService({ message: "The API key is missing" })
  }
  const username = input.username?.trim()
  const webLogin = takesWebLogin(service) ? mergedWebLogin(input, before) : {}
  if (webLogin instanceof InvalidService) return webLogin
  return {
    ...webOf(before),
    url,
    ...(secret === undefined ? {} : { secret }),
    ...(takesLogin(service) && username !== undefined && username !== "" ? { username } : {}),
    ...webLogin
  }
}

/**
 * The login of the web server in front of Radarr or Sonarr, as the Services page sends it: a user
 * name left out keeps the saved login, emptied does without one (its password forgotten); a
 * password left out keeps the saved one, and a user name that never had one is refused.
 */
const mergedWebLogin = (
  input: ServiceInput,
  before: SavedService | undefined
): Pick<SavedService, "username" | "password"> | InvalidService => {
  const username = input.username === undefined ? before?.username : input.username.trim()
  if (username === undefined || username === "") return {}
  const password = input.password === undefined || input.password === "" ? before?.password : input.password
  return password === undefined
    ? new InvalidService({ message: "The login's password is missing" })
    : { username, password }
}

/** What removing a service leaves of it: its web addresses, else nothing. */
const withoutConnection = (all: Saved, service: HomeService): Saved => {
  const web = webOf(all[service])
  const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== service))
  return Object.keys(web).length === 0 ? rest : { ...rest, [service]: web }
}

/**
 * The services' addresses and keys, and their web addresses: the environment's
 * (`QUAI_RADARR_URL`…), which win, and what the console's Services page saved in
 * `/data/services.json`. Never sent to the Cloud: the Home only tells it which services it
 * reaches. A change applies at once, and is published to `changes`.
 */
export class ServiceSettings extends Context.Service<ServiceSettings, {
  readonly current: Effect.Effect<Endpoints>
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
        new SetByEnvironment({ message: `Set by QUAI_${service.toUpperCase()}_* on Quai Home: change it there` })

      const setupOf = (service: HomeService, all: Saved): ServiceSetup => ({
        ...connectionOf(service, all),
        ...webSetupOf(service, all)
      })

      const connectionOf = (service: HomeService, all: Saved): Omit<ServiceSetup, "web" | "webFromEnvironment"> => {
        const env = config[service]
        if (env !== null) {
          return {
            service,
            source: "environment",
            url: env.url,
            ...usernameOf(env),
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
          hasSecret: own.secret !== undefined,
          ...(takesWebLogin(service) && own.password !== undefined ? { hasPassword: true } : {})
        }
      }

      return {
        current: Effect.map(Ref.get(saved), endpoints),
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
                  message:
                    `Set by QUAI_${service.toUpperCase()}_WEB_URL and _PUBLIC_URL on Quai Home: change them there`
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
