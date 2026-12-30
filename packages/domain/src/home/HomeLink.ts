import {
  HomeOffline,
  HomeRequired,
  type InstanceId,
  type JournalEntry,
  type JournalQuery,
  say,
  type TrackerId
} from "@quai/api"
import { canonicalPath } from "@quai/api/Path"
import { Context, Data, Effect, Layer, Option } from "effect"
import { type HomeInstances, nameIn } from "./Instances.ts"

/**
 * What the app and the console are told while no Quai Home is connected. In every language (`say`): Quai Cloud, which
 * has no `AnswersInLanguage`, reads it in the request's where it answers with it.
 */
export const offlineMessage = say("homeLink.offline")

/** Quai Home isn't connected, didn't answer in time, or answered with a failure. */
export class HomeError extends Data.TaggedError("HomeError")<{
  readonly reason: "offline" | "timeout" | "failed"
  readonly message: string
}> {}

/** A HomeError as the API reports it: 503. */
export const toOffline = (error: HomeError) =>
  new HomeOffline({
    message: error.reason === "offline"
      ? offlineMessage
      : say("homeLink.homeError", { message: error.message })
  })

/**
 * Each service's web addresses, where an iPhone opens its site: at home first, then from outside.
 * The Services tile's links, and Radarr's and Sonarr's pages of a title.
 */
export type WebUrls = Partial<Record<InstanceId, ReadonlyArray<string>>>

/** The home, once it is up. */
export interface LinkedHome extends HomeInstances {
  readonly homeId: string
  /** The services Quai Home reaches (a URL and a key set), each instance (GLOSSARY) of one by its id. */
  readonly services: ReadonlyArray<InstanceId>
  readonly webUrls?: WebUrls
  /** The trackers whose account's key is set in Quai Home's console: their ratio is read. */
  readonly trackers?: ReadonlyArray<TrackerId>
}

/** The services whose webhook starts and moves a download's activity: without it, Quai follows their history. */
export type WebhookService = "radarr" | "sonarr"

/** What Quai Home tells, in the order it told it. */
export type HomeEvent =
  | { readonly _tag: "Ready"; readonly home: LinkedHome }
  /** The services or trackers Quai Home reaches changed (set from its console), on the same connection. */
  | { readonly _tag: "Services"; readonly home: LinkedHome }
  | { readonly _tag: "Snapshot"; readonly watchId: string; readonly status: number; readonly body: string }
  | { readonly _tag: "WatchFailed"; readonly watchId: string; readonly reason: string }
  | { readonly _tag: "Webhook"; readonly service: InstanceId; readonly receivedAt: number; readonly body: unknown }
  /**
   * What became of a service's webhook when Quai Home set it up: `missing`, why it has none (GLOSSARY:
   * No webhook); without it, the webhook is there, or the service isn't one of the home's.
   */
  | { readonly _tag: "WebhookSetup"; readonly service: WebhookService; readonly missing?: string }
  /** Lines Quai Home wrote to its journal itself. */
  | { readonly _tag: "Journal"; readonly entries: ReadonlyArray<JournalEntry> }

export interface HomeDocument {
  readonly key: string
  readonly value: unknown
}

export type CallMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

/** One HTTP call to a service: a button press, or a one-off read. */
export interface CallRequest {
  readonly service: InstanceId
  readonly method: CallMethod
  /** Path and query, as the service expects them: `/api/v2/torrents/info?hashes=a|b`. */
  readonly path: string
  /** Sent as JSON. */
  readonly body?: unknown
}

/** What the kernel of Quai Home's machine counts. */
export interface MachineCounters {
  /** The processor's time since the machine started, every core's together, in the kernel's own unit. */
  readonly cpu: { readonly busy: number; readonly total: number }
  readonly memory: { readonly usedBytes: number; readonly totalBytes: number }
  /** The processor's now, in degrees Celsius; absent on a machine that says none. */
  readonly temperature?: number
  /** Of the interface the machine goes out by; absent while Quai Home isn't given them. */
  readonly network?: { readonly interface: string; readonly receivedBytes: number; readonly sentBytes: number }
}

/** A file as Quai Home's disk knows it. */
export interface DiskFile {
  /** Its device and inode: two paths of one id are one file, hardlinked. */
  readonly id: string
  /** How many paths the disk has for it (its hardlinks), wherever they are. */
  readonly links: number
  /** The path asked for, its symlinks followed: one of those `links`. */
  readonly realPath: string
}

/** A GET Quai Home polls, sending a snapshot each time its answer changes. */
export interface Watch {
  readonly id: string
  readonly service: InstanceId
  readonly path: string
  /** For a service that reads by POST (Transmission's RPC): what it is asked, sent as JSON. */
  readonly body?: unknown
  /** Between `minWatchSeconds` and `maxWatchSeconds`. */
  readonly everySeconds: number
}

/** The watches to read again at once when a list is set: those of some services, or all of them. */
export type ReadAgain = ReadonlyArray<InstanceId> | "all"

/** 2 seconds: a Share is read every 3 while its Identification runs. */
export const minWatchSeconds = 2
export const maxWatchSeconds = 3600

/**
 * Keys of home documents: lowercase segments separated by slashes (`flows/download`), lowercase so
 * they can't collide on a case-insensitive disk. A key and a folder may share a name (`flows` and
 * `flows/download`): they are separate documents, and listing `flows` returns both.
 */
export const isStoreKey = (key: string) =>
  /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/.test(key) && key.length <= 200

/** A request of the console, which Quai Home serves: answered by the domain's routes. */
export interface ConsoleRequest {
  readonly method: "GET" | "POST" | "PUT" | "DELETE"
  /** Path and query: `/console-api/journal?limit=50`. */
  readonly path: string
  /** JSON, as the console sent it. */
  readonly body?: string
  /** The languages the browser asks for (`Accept-Language`): the answer's texts are in the first Quai is in. */
  readonly headers?: { readonly "accept-language"?: string }
}

/** What the console asks the domain for: its `/console-api` routes and its health. */
export const isConsolePath = (path: string) => {
  const route = canonicalPath(path)
  return route !== undefined && !route.includes("..") && (route.startsWith("/console-api/") || route === "/api/health")
}
export type ConsoleHandler = (
  request: ConsoleRequest
) => Effect.Effect<{ readonly status: number; readonly body: string }>

/**
 * The home's documents (paired iPhones, flows, activities), as Quai Home keeps them on its disk: a
 * write returns once it is there.
 */
export class HomeDocuments extends Context.Service<HomeDocuments, {
  /** Whose documents these are. */
  readonly homeId: string
  readonly get: (key: string) => Effect.Effect<Option.Option<unknown>, HomeError>
  /** Every document whose key starts with `prefix`, sorted by key. */
  readonly list: (prefix: string) => Effect.Effect<ReadonlyArray<HomeDocument>, HomeError>
  readonly put: (key: string, value: unknown) => Effect.Effect<void, HomeError>
  readonly delete: (key: string) => Effect.Effect<void, HomeError>
}>()("quai/HomeDocuments") {
  /** Always connected, kept in memory: for tests of what sits on top. */
  static readonly memory = Layer.sync(HomeDocuments, () => {
    const documents = new Map<string, unknown>()
    return {
      homeId: memoryHomeId,
      ...makeDocuments(Effect.succeed(documents), (key, value) =>
        Effect.sync(() => {
          if (value === undefined) documents.delete(key)
          else documents.set(key, value)
        }))
    }
  })
}

/** A copy as it would come back from disk: what is cached is what a restarted Quai Home would read. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null")

/** The home `HomeDocuments.memory` keeps documents for. */
export const memoryHomeId = "0".repeat(32)

/** The documents of a home, read from `documents` and written with `write`. */
export const makeDocuments = (
  documents: Effect.Effect<Map<string, unknown>, HomeError>,
  write: (key: string, value: unknown | undefined) => Effect.Effect<void, HomeError>
): Omit<HomeDocuments["Service"], "homeId"> => {
  const checked = (key: string) =>
    isStoreKey(key) ? Effect.void : Effect.die(new Error(`invalid home document key: ${key}`))
  return {
    get: (key) => Effect.map(documents, (all) => Option.fromNullishOr(all.get(key))),
    list: (prefix) =>
      Effect.map(
        documents,
        (all) =>
          [...all].filter(([key]) => key.startsWith(prefix)).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0
          )
            .map(([key, value]) => ({ key, value }))
      ),
    put: (key, value) => Effect.andThen(checked(key), write(key, asStored(value))),
    delete: (key) => Effect.andThen(checked(key), write(key, undefined))
  }
}

/**
 * The domain's way to its home: the calls to the services, the watches, the documents, the
 * journal, and what comes on its own (snapshots, webhooks), as events. Quai Home answers it in
 * place (`LocalHome`); the tests with a fake home.
 */
export class HomeLink extends Context.Service<HomeLink, {
  /** The home this link is to. */
  readonly homeId: string
  /** The home, once it is up; None while it isn't. */
  readonly home: Effect.Effect<Option.Option<LinkedHome>>
  /** One HTTP call to a service. `timeoutMs` for the slow ones (a release search). */
  readonly call: (
    request: CallRequest,
    options?: { readonly timeoutMs?: number }
  ) => Effect.Effect<{ readonly status: number; readonly body: string }, HomeError>
  /**
   * The tracker's account, read by Quai Home with its key at the tracker's own adapter's address
   * (`trackerAdapters`): the domain names the tracker, never a host.
   */
  readonly readTracker: (
    tracker: TrackerId
  ) => Effect.Effect<{ readonly status: number; readonly body: string }, HomeError>
  /**
   * The files at these absolute paths, in order, as Quai Home's disk knows them: undefined for one
   * it can't see (not mounted in Quai Home, or gone). It only looks: no file is opened or changed.
   */
  readonly files: (paths: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<DiskFile | undefined>, HomeError>
  /** The counters of the machine Quai Home runs on; none when it can't read them. */
  readonly machine: Effect.Effect<Option.Option<MachineCounters>, HomeError>
  /**
   * The services whose container (GLOSSARY) Quai Home found in Docker, from their addresses: none
   * in a home that gave it no Docker to ask. The domain never hears a container's name.
   */
  readonly containers: Effect.Effect<ReadonlyArray<InstanceId>, HomeError>
  /** Has Docker restart that service's container, and waits until it has; fails with Docker's reason. */
  readonly restartContainer: (service: InstanceId) => Effect.Effect<void, HomeError>
  /** Replaces what Quai Home polls: what is new is read at once, and what is to be read `again`. */
  readonly setWatches: (watches: ReadonlyArray<Watch>, again?: ReadAgain) => Effect.Effect<void, HomeError>
  /** Hands Quai Home lines for its journal. */
  readonly appendJournal: (entries: ReadonlyArray<JournalEntry>) => Effect.Effect<void, HomeError>
  /** A page of the journal Quai Home keeps. */
  readonly readJournal: (
    query: JournalQuery
  ) => Effect.Effect<{ readonly entries: ReadonlyArray<JournalEntry>; readonly more: boolean }, HomeError>
  readonly documents: HomeDocuments["Service"]
  /** The next event from the home. One reader: the Hub. */
  readonly nextEvent: Effect.Effect<HomeEvent>
  /** Answers the console's requests (its console is served by Quai Home). Until set, 503. */
  readonly answerConsole: (handler: ConsoleHandler) => Effect.Effect<void>
}>()("quai/HomeLink") {
  /** A link to no home: always offline, never an event. */
  static readonly offline: HomeLink["Service"] = (() => {
    const offline = Effect.fail(new HomeError({ reason: "offline", message: offlineMessage }))
    return {
      homeId: "",
      home: Effect.succeed(Option.none()),
      call: () => offline,
      readTracker: () => offline,
      files: () => offline,
      machine: offline,
      containers: offline,
      restartContainer: () => offline,
      setWatches: () => offline,
      appendJournal: () => offline,
      readJournal: () => offline,
      documents: { homeId: "", ...makeDocuments(offline, () => offline) },
      nextEvent: Effect.never,
      answerConsole: () => Effect.void
    }
  })()

  /** The home's documents. */
  static readonly documents = Layer.effect(
    HomeDocuments,
    Effect.map(Effect.service(HomeLink), (link) => link.documents)
  )
}

/** An instance's name, as the home has it now; Quai's own while no home is connected. */
export const nameOf = (link: Pick<HomeLink["Service"], "home">, id: InstanceId): Effect.Effect<string> =>
  Effect.map(link.home, (home) => nameIn(Option.getOrElse(home, () => ({})), id))

/** The home, for what can't answer without it: `HomeOffline` (503) while it isn't up. */
export const linkedHome = (link: HomeLink["Service"]): Effect.Effect<LinkedHome, HomeOffline> =>
  Effect.flatMap(
    link.home,
    (home) =>
      Option.isSome(home) ? Effect.succeed(home.value) : Effect.fail(new HomeOffline({ message: offlineMessage }))
  )

/** The API's routes that need the home: 503 while it isn't up. */
export const HomeRequiredLive = Layer.effect(
  HomeRequired,
  Effect.gen(function*() {
    const link = yield* HomeLink
    return (httpEffect) => Effect.andThen(linkedHome(link), httpEffect)
  })
)
