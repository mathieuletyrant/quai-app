import { NodeFileSystem } from "@effect/platform-node"
import type { Service } from "@quai/api"
import type { RelayedAnswer } from "@quai/domain/home/ConsoleRelay.ts"
import {
  type ConsoleHandler,
  type ConsoleRequest,
  HomeError,
  type HomeEvent,
  type HomeLink,
  type LinkedHome,
  makeDocuments,
  type WebhookService
} from "@quai/domain/home/HomeLink.ts"
import { Clock, Context, Effect, FileSystem, Layer, Option, PubSub, Queue, Ref, Schema } from "effect"
import { Calls } from "./Calls.ts"
import { configuredServices, HomeConfig } from "./Config.ts"
import { Containers } from "./Containers.ts"
import { diskFiles } from "./Disk.ts"
import { HomeKey } from "./HomeKey.ts"
import { HomeStore } from "./HomeStore.ts"
import { Journal } from "./Journal.ts"
import { machineCounters } from "./MachineReader.ts"
import { ServiceSettings } from "./ServiceSettings.ts"
import { TrackerAccounts } from "./TrackerAccounts.ts"
import { Watches } from "./Watches.ts"

const pairingPrefix = "pairing/"
const decodePairing = Schema.decodeUnknownOption(Schema.Struct({ expiresAt: Schema.Number }))

/** What the console is told until the home's routes are up. */
export const startingMessage = "Quai Home is starting"

/** The pairing codes still open at `now`, by their hashes: the keys of their documents. */
export const openPairingHashes = (documents: ReadonlyMap<string, unknown>, now: number): ReadonlyArray<string> =>
  [...documents].flatMap(([key, value]) => {
    if (!key.startsWith(pairingPrefix)) return []
    const pairing = decodePairing(value)
    return Option.isSome(pairing) && pairing.value.expiresAt >= now ? [key.slice(pairingPrefix.length)] : []
  }).sort()

/**
 * The home, for the domain that runs in Quai Home: its home link answered in place. The
 * calls go to the services on the LAN (`Calls`, as many at once as are asked), a tracker's account
 * to its site with its key (`TrackerAccounts`), the watches are polled here
 * (`Watches`), the documents are the home store's, the journal is Quai Home's own, the files are
 * looked at on its disk (`Disk`), its machine is read there too (`MachineReader`). Nothing crosses
 * a WebSocket: this home is never offline.
 */
export class LocalHome extends Context.Service<LocalHome, {
  /** The link the domain's services use. */
  readonly link: HomeLink["Service"]
  /** A webhook a service sent: an event for the domain. */
  readonly webhook: (service: Service, receivedAt: number, body: unknown) => Effect.Effect<void>
  /** What became of a service's webhook to Quai Home: `missing`, why it has none. An event for the domain. */
  readonly webhookSetup: (service: WebhookService, missing?: string) => Effect.Effect<void>
  /** One of the console's requests, answered by the domain's routes; 503 until they are up. */
  readonly console: (request: ConsoleRequest) => Effect.Effect<RelayedAnswer>
  /** The hashes of the pairing codes open now. */
  readonly pairingHashes: Effect.Effect<ReadonlyArray<string>>
  /** Waits for a pairing code to open or be spent. One reader: the link to Quai Cloud. */
  readonly pairingChanged: Effect.Effect<void>
}>()("quai-home/LocalHome") {
  static readonly layer = Layer.effect(
    LocalHome,
    Effect.gen(function*() {
      const key = yield* HomeKey
      const settings = yield* ServiceSettings
      const accounts = yield* TrackerAccounts
      const calls = yield* Calls
      const containers = yield* Containers
      const watches = yield* Watches
      const store = yield* HomeStore
      const journal = yield* Journal
      const fs = yield* FileSystem.FileSystem
      const { downloadsDir, machineNetDir } = yield* HomeConfig

      const events = yield* Queue.unbounded<HomeEvent>()
      const pairingChanges = yield* Queue.sliding<void>(1)
      const consoleHandler = yield* Ref.make<ConsoleHandler | null>(null)

      const failed = (error: { readonly message: string }) =>
        new HomeError({ reason: "failed", message: error.message })
      // Every document, read once: the store is this process's alone, so what is cached is what is on disk.
      const cached = new Map(
        (yield* Effect.orDie(store.list(""))).map((document) => [document.key, document.value])
      )
      const documents = makeDocuments(Effect.succeed(cached), (documentKey, value) =>
        Effect.gen(function*() {
          yield* Effect.mapError(
            value === undefined ? store.delete(documentKey) : store.put(documentKey, value),
            failed
          )
          if (value === undefined) cached.delete(documentKey)
          else cached.set(documentKey, value)
          if (documentKey.startsWith(pairingPrefix)) yield* Queue.offer(pairingChanges, undefined)
        }))

      const home = Effect.map(
        Effect.all([settings.current, settings.instances, settings.webUrls, accounts.followed]),
        ([endpoints, instances, webUrls, trackers]): LinkedHome => ({
          homeId: key.homeId,
          services: configuredServices(endpoints),
          instances,
          webUrls,
          trackers
        })
      )

      // What the watches read becomes the domain's events: a snapshot, or why a watch can't be.
      const watcher = yield* watches.make((event) => Queue.offer(events, event))

      yield* Queue.offer(events, { _tag: "Ready", home: yield* home })
      // A service or a tracker set or removed from the console: the domain hears what this home reaches now.
      const told = Effect.flatMap(home, (changed) => Queue.offer(events, { _tag: "Services", home: changed }))
      const changes = yield* settings.changes
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(PubSub.take(changes), told)))
      const trackerChanges = yield* accounts.changes
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(PubSub.take(trackerChanges), told)))
      // Quai Home's own journal lines, for the journal's live view: they're kept here already.
      yield* Effect.forkScoped(
        Effect.forever(Effect.flatMap(journal.noted, (entries) => Queue.offer(events, { _tag: "Journal", entries })))
      )

      const link: HomeLink["Service"] = {
        homeId: key.homeId,
        home: Effect.map(home, Option.some),
        call: (request, options) =>
          Effect.flatMap(calls.run(request, options), (answer) =>
            answer._tag === "Failed"
              ? Effect.fail(new HomeError({ reason: "failed", message: answer.reason }))
              : Effect.succeed({ status: answer.status, body: answer.body })),
        readTracker: (tracker) => accounts.read(tracker),
        files: diskFiles(fs, downloadsDir),
        machine: machineCounters(fs, machineNetDir),
        containers: containers.found,
        restartContainer: containers.restart,
        setWatches: (list, again) => watcher.set(list, again),
        appendJournal: (entries) => journal.append(entries),
        readJournal: (query) => journal.read(query),
        documents: { homeId: key.homeId, ...documents },
        nextEvent: Queue.take(events),
        answerConsole: (handler) => Ref.set(consoleHandler, handler)
      }

      return {
        link,
        webhook: (service, receivedAt, body) =>
          Effect.asVoid(Queue.offer(events, { _tag: "Webhook", service, receivedAt, body })),
        webhookSetup: (service, missing) =>
          Effect.asVoid(
            Queue.offer(events, { _tag: "WebhookSetup", service, ...(missing === undefined ? {} : { missing }) })
          ),
        console: (request) =>
          Effect.flatMap(Ref.get(consoleHandler), (handler) =>
            handler === null
              ? Effect.succeed({
                status: 503,
                body: JSON.stringify({ _tag: "HomeOffline", message: startingMessage })
              })
              : handler(request)),
        pairingHashes: Effect.map(Clock.currentTimeMillis, (now) => openPairingHashes(cached, now)),
        pairingChanged: Queue.take(pairingChanges)
      }
    })
  ).pipe(Layer.provide(NodeFileSystem.layer))
}
