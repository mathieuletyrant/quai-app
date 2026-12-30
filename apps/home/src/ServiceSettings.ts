import {
  type AccessHeaderInput,
  HomeProtocol,
  type InstanceField,
  type InstanceId,
  instanceIds,
  instanceIdsOf,
  instanceName,
  type InstanceSettings,
  InvalidService,
  isLaterInstance,
  longestInstanceName,
  say,
  SeedingClientService,
  type ServiceInput,
  serviceOf,
  type ServiceSetup,
  SetByEnvironment,
  takesLogin,
  variablePrefix,
  type WebAddresses,
  type WebAddressField
} from "@quai/api"
import type { WebUrls } from "@quai/domain/home/HomeLink.ts"
import { type InstanceInfo, nameIn, plainAddress } from "@quai/domain/home/Instances.ts"
import { type AccessHeader, checkAccessHeaders } from "@quai/domain/PublicAccess.ts"
import { Context, Effect, FileSystem, Layer, PubSub, Redacted, Ref, Schema, type Scope } from "effect"
import { randomBytes } from "node:crypto"
import { dirname, join } from "node:path"
import {
  clashOf,
  configuredServices,
  endpointAt,
  type Endpoints,
  type EnvironmentInstance,
  HomeConfig,
  type LoginEndpoint,
  type ServiceEndpoint
} from "./Config.ts"
import { StoreError } from "./Errors.ts"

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
    publicUrl: Schema.optionalKey(Schema.String),
    /** An instance's (GLOSSARY), saved under its id: its name, and whether its files are on another server. */
    name: Schema.optionalKey(Schema.String),
    filesOnAnotherServer: Schema.optionalKey(Schema.Boolean)
  })
)
type Saved = typeof Saved.Type
type SavedService = Saved[string]

const SavedJson = Schema.fromJsonString(Saved)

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

/** A saved service as `ServiceAuth` uses it. A download client may log in without a user name. */
export const endpointOf = (
  service: HomeProtocol.HomeService,
  saved: SavedService
): ServiceEndpoint | LoginEndpoint | null =>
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
export type ServiceAccessHeaders = Partial<Record<InstanceId, ReadonlyArray<AccessHeader>>>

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
      message: say("serviceSettings.accessHeaders", { problem: checked })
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
      message: say("serviceSettings.addressScheme")
    })
}

/** A service's web addresses, as the Services page shows them. */
const webOf = (saved: WebAddresses | undefined): WebAddresses => ({
  ...(saved?.webUrl === undefined ? {} : { webUrl: saved.webUrl }),
  ...(saved?.publicUrl === undefined ? {} : { publicUrl: saved.publicUrl })
})

/** What a saved service says of its instance (GLOSSARY): its name, and where its files are. */
const savedInstanceSettings = (saved: SavedService | undefined): EnvironmentInstance => ({
  ...(saved?.name === undefined ? {} : { name: saved.name }),
  ...(saved?.filesOnAnotherServer === true ? { filesOnAnotherServer: true } : {})
})

/** The service may have several instances: a download client's have a name and say where their files are. */
const hasInstances = (id: InstanceId) => instanceIdsOf(serviceOf(id)).length > 1

/** An instance's name and where its files are, as the Services page sends them; Quai's own name is none, and what the environment sets is left out. */
const instanceToSave = (
  id: InstanceId,
  input: InstanceSettings,
  fromEnvironment: ReadonlyArray<InstanceField>
): EnvironmentInstance | InvalidService => {
  const name = input.name?.trim() ?? ""
  if (name.length > longestInstanceName) {
    return new InvalidService({ message: say("serviceSettings.nameTooLong", { longest: longestInstanceName }) })
  }
  return {
    ...(name === "" || name === instanceName(id) || fromEnvironment.includes("name") ? {} : { name }),
    ...(input.filesOnAnotherServer && !fromEnvironment.includes("filesOnAnotherServer")
      ? { filesOnAnotherServer: true }
      : {})
  }
}

const instanceFields: ReadonlyArray<InstanceField> = ["name", "filesOnAnotherServer"]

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
  service: HomeProtocol.HomeService,
  input: ServiceInput,
  before: SavedService | undefined
): SavedService | InvalidService => {
  const url = addressOf(input.url)
  if (url instanceof InvalidService) return url
  const secret = input.secret === undefined || input.secret === "" ? before?.secret : input.secret
  if (!takesLogin(service) && secret === undefined) {
    return new InvalidService({ message: say("serviceSettings.keyMissing") })
  }
  const accessHeaders = accessHeadersToSave(input.accessHeaders, before)
  if (accessHeaders instanceof InvalidService) return accessHeaders
  const username = input.username?.trim()
  return {
    ...webOf(before),
    ...savedInstanceSettings(before),
    url,
    ...(secret === undefined ? {} : { secret }),
    ...(takesLogin(service) && username !== undefined && username !== "" ? { username } : {}),
    ...(accessHeaders === undefined ? {} : { accessHeaders })
  }
}

/** What removing a service leaves of it: its web addresses, else nothing. A later instance is gone whole. */
const withoutConnection = (all: Saved, id: InstanceId): Saved => {
  const web = isLaterInstance(id) ? {} : webOf(all[id])
  const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))
  return Object.keys(web).length === 0 ? rest : { ...rest, [id]: web }
}

/** An address as it tells two instances of a service apart. */
const addressKey = (id: InstanceId, url: string) => `${serviceOf(id)} ${plainAddress(url) ?? url}`

/** What tells each download client's instance reached from the others: its name, where its files are, its address. */
const instancesOf = (
  endpoints: Endpoints,
  settingsOf: (id: InstanceId) => EnvironmentInstance
): Partial<Record<InstanceId, InstanceInfo>> =>
  Object.fromEntries(
    configuredServices(endpoints).filter((id) => hasInstances(id)).map((id) => {
      const address = plainAddress(endpointAt(endpoints, id)!.url)
      return [id, { ...settingsOf(id), ...(address === undefined ? {} : { address }) }]
    })
  )

/**
 * An instance (GLOSSARY) as this home has it: what the environment sets for it, which wins, over what the
 * Services page saved. In memory only, its key with it: private, so that nothing prints it, and `setup` is
 * all of it the page is told.
 */
class Instance {
  readonly id: InstanceId
  readonly #homeConfig: HomeConfig["Service"]
  readonly #savedService: SavedService | undefined

  constructor(id: InstanceId, homeConfig: HomeConfig["Service"], savedService: SavedService | undefined) {
    this.id = id
    this.#homeConfig = homeConfig
    this.#savedService = savedService
  }

  /** Where its address and key come from. */
  get source(): ServiceSetup["source"] {
    if (endpointAt(this.#homeConfig, this.id) !== null) return "environment"
    return this.#savedService?.url === undefined ? "none" : "saved"
  }

  /** Where it is reached, and with what; null while it isn't set, or not whole. */
  get endpoint(): ServiceEndpoint | LoginEndpoint | null {
    const environmentEndpoint = endpointAt(this.#homeConfig, this.id)
    if (environmentEndpoint !== null || this.#savedService === undefined) return environmentEndpoint
    return endpointOf(serviceOf(this.id), this.#savedService)
  }

  /** Its name and where its files are, each from the environment or saved. */
  get instanceSettings(): EnvironmentInstance {
    return { ...savedInstanceSettings(this.#savedService), ...this.#homeConfig.instances[this.id] }
  }

  get instanceFromEnvironment(): ReadonlyArray<InstanceField> {
    return instanceFields.filter((field) => this.#homeConfig.instances[this.id]?.[field] !== undefined)
  }

  /** Its web addresses, each from the environment or saved. */
  get webAddresses(): WebAddresses {
    return { ...webOf(this.#savedService), ...webOf(this.#homeConfig.webAddresses[this.id]) }
  }

  get webFromEnvironment(): ReadonlyArray<WebAddressField> {
    return webFields.filter((field) => this.#homeConfig.webAddresses[this.id]?.[field] !== undefined)
  }

  /** Its access headers, all the environment's or all saved; a file edited by hand into something unreadable has none. */
  get accessHeaders(): ReadonlyArray<AccessHeader> {
    const environmentHeaders = this.#homeConfig.accessHeaders[this.id]
    if (environmentHeaders !== undefined) return environmentHeaders
    const savedHeaders = checkAccessHeaders(this.#savedService?.accessHeaders ?? [])
    return typeof savedHeaders === "string" ? [] : savedHeaders
  }

  /** What the Services page shows of it, as plain data: never its key, nor an access header's value. */
  get setup(): ServiceSetup {
    const { filesOnAnotherServer = false, name } = this.instanceSettings
    return {
      service: serviceOf(this.id),
      id: this.id,
      source: this.source,
      ...this.#connectionSetup,
      ...(hasInstances(this.id)
        ? {
          instance: {
            ...(name === undefined ? {} : { name }),
            ...(Schema.is(SeedingClientService)(serviceOf(this.id)) ? { filesOnAnotherServer } : {})
          }
        }
        : {}),
      instanceFromEnvironment: this.instanceFromEnvironment,
      web: this.webAddresses,
      webFromEnvironment: this.webFromEnvironment,
      accessHeaderNames: this.accessHeaders.map((header) => header.name),
      accessHeadersFromEnvironment: this.#homeConfig.accessHeaders[this.id] !== undefined
    }
  }

  /** Its address and user name, and whether it has a key; not set yet, the address to suggest. */
  get #connectionSetup(): Pick<ServiceSetup, "url" | "username" | "hasSecret" | "suggestedUrl"> {
    const environmentEndpoint = endpointAt(this.#homeConfig, this.id)
    if (environmentEndpoint !== null) {
      return {
        url: environmentEndpoint.url,
        ...("username" in environmentEndpoint && environmentEndpoint.username !== null
          ? { username: environmentEndpoint.username }
          : {}),
        hasSecret: "apiKey" in environmentEndpoint || environmentEndpoint.password !== null
      }
    }
    const { secret, url, username } = this.#savedService ?? {}
    if (url === undefined) {
      const suggestedUrl = this.#homeConfig.suggestedUrls[this.id]
      return { hasSecret: false, ...(suggestedUrl === undefined ? {} : { suggestedUrl }) }
    }
    return { url, ...(username === undefined ? {} : { username }), hasSecret: secret !== undefined }
  }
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
  /** What tells each download client's instance from the others: those reached. */
  readonly instances: Effect.Effect<Partial<Record<InstanceId, InstanceInfo>>>
  /** Where an iPhone opens each service's site, at home first, then from outside. */
  readonly webUrls: Effect.Effect<WebUrls>
  /** Each service as the Services page shows it: its source, its address, never its key. */
  readonly list: Effect.Effect<ReadonlyArray<ServiceSetup>>
  readonly save: (
    id: InstanceId,
    input: ServiceInput
  ) => Effect.Effect<void, SetByEnvironment | InvalidService | StoreError>
  readonly saveWeb: (
    id: InstanceId,
    input: WebAddresses
  ) => Effect.Effect<void, SetByEnvironment | InvalidService | StoreError>
  /** An instance's name, and whether its files are on another server. */
  readonly saveInstance: (
    id: InstanceId,
    input: InstanceSettings
  ) => Effect.Effect<void, SetByEnvironment | InvalidService | StoreError>
  /** Its address and key; its web addresses stay, but a later instance's, gone whole. */
  readonly remove: (id: InstanceId) => Effect.Effect<void, SetByEnvironment | StoreError>
  /** The services that change from now on, one by one. */
  readonly changes: Effect.Effect<PubSub.Subscription<InstanceId>, never, Scope.Scope>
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
      const pubsub = yield* PubSub.unbounded<InstanceId>()

      const instanceIn = (savedServices: Saved, id: InstanceId) => new Instance(id, config, savedServices[id])
      const allInstances = Effect.map(
        Ref.get(saved),
        (savedServices) => instanceIds.map((id) => instanceIn(savedServices, id))
      )

      /** The addresses the environment gives a service's instances: one saved at the same address would be it twice. */
      const environmentAddresses = new Set(
        instanceIds.flatMap((id) => {
          const endpoint = endpointAt(config, id)
          return endpoint === null || !hasInstances(id) ? [] : [addressKey(id, endpoint.url)]
        })
      )

      const endpoints = (savedServices: Saved): Endpoints => {
        const endpointsById = instanceIds.map((id) => {
          const { endpoint, source } = instanceIn(savedServices, id)
          const isEnvironmentsTwin = source === "saved" && endpoint !== null &&
            environmentAddresses.has(addressKey(id, endpoint.url))
          return [id, isEnvironmentsTwin ? null : endpoint] as const
        })
        return {
          ...Object.fromEntries(endpointsById.filter(([id]) => !isLaterInstance(id))),
          laterInstances: Object.fromEntries(
            endpointsById.filter(([id, endpoint]) => isLaterInstance(id) && endpoint !== null)
          )
        } as unknown as Endpoints
      }

      const instances = (savedServices: Saved) =>
        instancesOf(endpoints(savedServices), (id) => instanceIn(savedServices, id).instanceSettings)

      /** Whether another instance has this address, or this name: said with that instance's name. */
      const takenProblem = (id: InstanceId, savedServices: Saved, toSave: SavedService): InvalidService | undefined => {
        const instancesNow = instances(savedServices)
        const settingsToSave = new Instance(id, config, toSave).instanceSettings
        const address = toSave.url === undefined ? undefined : plainAddress(toSave.url)
        const clash = clashOf(id, { ...settingsToSave, ...(address === undefined ? {} : { address }) }, instancesNow)
        if (clash === undefined) return undefined
        return new InvalidService({
          message: clash.same === "address"
            ? say("serviceSettings.addressTaken", { name: nameIn({ instances: instancesNow }, clash.as) })
            : say("serviceSettings.nameTaken", { name: instanceName(id, settingsToSave.name) })
        })
      }

      const update = (id: InstanceId, change: (savedServices: Saved) => Saved) =>
        Effect.gen(function*() {
          const changedServices = change(yield* Ref.get(saved))
          const text = yield* Schema.encodeEffect(SavedJson)(changedServices).pipe(
            Effect.mapError(fail("could not encode the services"))
          )
          yield* writePrivateFile(fs, path, text)
          yield* Ref.set(saved, changedServices)
          yield* PubSub.publish(pubsub, id)
        })

      const setByEnvironment = (id: InstanceId) =>
        new SetByEnvironment({
          message: say("serviceSettings.setByVariables", { service: variablePrefix(id) })
        })

      /** Saves an instance: its connection, and what tells it from the others, `connection`'s own when the page sent none. */
      const saveInstance = (id: InstanceId, all: Saved, connection: SavedService, input?: InstanceSettings) =>
        Effect.gen(function*() {
          const named = input === undefined
            ? savedInstanceSettings(connection)
            : instanceToSave(id, input, instanceIn(all, id).instanceFromEnvironment)
          if (named instanceof InvalidService) return yield* named
          const { filesOnAnotherServer: _files, name: _name, ...rest } = connection
          const next = { ...rest, ...named }
          const conflict = hasInstances(id) ? takenProblem(id, all, next) : undefined
          if (conflict !== undefined) return yield* conflict
          yield* update(id, (current) => ({ ...current, [id]: next }))
        })

      return {
        current: Effect.map(Ref.get(saved), endpoints),
        accessHeaders: Effect.map(allInstances, (homeInstances): ServiceAccessHeaders =>
          Object.fromEntries(
            homeInstances.map(({ accessHeaders, id }) => [id, accessHeaders] as const)
              .filter(([, headers]) => headers.length > 0)
          )),
        webUrls: Effect.map(allInstances, (homeInstances): WebUrls =>
          Object.fromEntries(
            homeInstances.map(({ id, webAddresses }) => [id, webUrlsOf(webAddresses)] as const)
              .filter(([, urls]) => urls.length > 0)
          )),
        instances: Effect.map(Ref.get(saved), instances),
        list: Effect.map(allInstances, (homeInstances) =>
          homeInstances.map((instance) => instance.setup)
            // A service is there to set up; its instances after the first, once they are, or once the environment gives one's address.
            .filter((setup) =>
              !isLaterInstance(setup.id) || setup.source !== "none" || setup.suggestedUrl !== undefined
            )),
        save: (id, input) =>
          Effect.gen(function*() {
            const all = yield* Ref.get(saved)
            if (instanceIn(all, id).source === "environment") return yield* setByEnvironment(id)
            const next = merged(serviceOf(id), input, all[id])
            if (next instanceof InvalidService) return yield* next
            yield* saveInstance(id, all, next, hasInstances(id) ? input.instance : undefined)
          }),
        saveInstance: (id, input) =>
          Effect.gen(function*() {
            const all = yield* Ref.get(saved)
            if (instanceIn(all, id).instanceFromEnvironment.length === instanceFields.length) {
              return yield* setByEnvironment(id)
            }
            if (!hasInstances(id) || !configuredServices(endpoints(all)).includes(id)) {
              return yield* new InvalidService({ message: say("serviceAuth.notConfigured") })
            }
            yield* saveInstance(id, all, all[id] ?? {}, input)
          }),
        saveWeb: (id, input) =>
          Effect.gen(function*() {
            const { webFromEnvironment } = instanceIn(yield* Ref.get(saved), id)
            if (webFromEnvironment.length === webFields.length) {
              return yield* Effect.fail(
                new SetByEnvironment({
                  message: say("serviceSettings.addressesSetByVariables", { service: variablePrefix(id) })
                })
              )
            }
            if (isLaterInstance(id) && !configuredServices(endpoints(yield* Ref.get(saved))).includes(id)) {
              return yield* new InvalidService({ message: say("serviceAuth.notConfigured") })
            }
            // What the environment sets is left out: it wins anyway.
            const own = Object.fromEntries(
              webFields.filter((field) => !webFromEnvironment.includes(field)).map((field) => [field, input[field]])
            )
            const next = mergedWeb(own, (yield* Ref.get(saved))[id])
            if (next instanceof InvalidService) return yield* Effect.fail(next)
            yield* update(id, (all) => {
              const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))
              return Object.keys(next).length === 0 ? rest : { ...rest, [id]: next }
            })
          }),
        remove: (id) =>
          Effect.gen(function*() {
            const { source } = instanceIn(yield* Ref.get(saved), id)
            if (source === "environment") return yield* Effect.fail(setByEnvironment(id))
            if (source === "none") return
            yield* update(id, (all) => withoutConnection(all, id))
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
      const pubsub = yield* PubSub.unbounded<InstanceId>()
      return {
        current: Effect.succeed(config),
        instances: Effect.succeed(instancesOf(config, (id) => config.instances[id] ?? {})),
        accessHeaders: Effect.succeed(config.accessHeaders),
        webUrls: Effect.succeed(
          Object.fromEntries(
            Object.entries(config.webAddresses).map(([service, web]) => [service, webUrlsOf(web ?? {})])
          )
        ),
        list: Effect.succeed([]),
        save: () => Effect.die(new Error("not in this test")),
        saveWeb: () => Effect.die(new Error("not in this test")),
        saveInstance: () => Effect.die(new Error("not in this test")),
        remove: () => Effect.die(new Error("not in this test")),
        changes: PubSub.subscribe(pubsub)
      }
    })
  )
}
