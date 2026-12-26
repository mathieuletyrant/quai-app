import {
  InvalidTracker,
  say,
  type TrackerCheck,
  type TrackerId,
  type TrackerSetup,
  type TrackerSetups
} from "@quai/api"
import { HomeError } from "@quai/domain/home/HomeLink.ts"
import { trackerAdapter, trackerAdapters, trackerOfDefinition } from "@quai/domain/trackers/All.ts"
import { shownRatio, type TrackerAdapter, trackerRead } from "@quai/domain/trackers/TrackerAdapter.ts"
import { Context, Effect, FileSystem, Layer, Option, PubSub, Ref, Schema, type Scope, Semaphore } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { join } from "node:path"
import { boundedBody, Calls } from "./Calls.ts"
import { configuredServices, HomeConfig } from "./Config.ts"
import type { StoreError } from "./Errors.ts"
import { ServiceSettings, writePrivateFile } from "./ServiceSettings.ts"

/** What `trackers.json` holds: each followed tracker's account key, in clear (the file is 0600). */
const Saved = Schema.Record(Schema.String, Schema.Struct({ secret: Schema.String }))
type Saved = typeof Saved.Type
const SavedJson = Schema.fromJsonString(Saved)

/** Quai Home waits this long for a tracker: a site on the internet, slower than the LAN. */
export const trackerTimeoutMs = 15_000

/** An indexer of Prowlarr, the fields the Trackers page reads (`GET /api/v1/indexer`). */
const ProwlarrIndexer = Schema.Struct({
  name: Schema.String,
  definitionName: Schema.optionalKey(Schema.NullOr(Schema.String)),
  enable: Schema.Boolean,
  privacy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** 1 first: the indexer Prowlarr searches first. */
  priority: Schema.optionalKey(Schema.NullOr(Schema.Number))
})
export type ProwlarrIndexer = typeof ProwlarrIndexer.Type
const decodeIndexers = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(ProwlarrIndexer)))

const setupOf = (adapter: TrackerAdapter | undefined, followed: ReadonlyArray<TrackerId>) =>
  adapter === undefined
    ? { followed: false }
    : { tracker: adapter.id, followed: followed.includes(adapter.id), keyHint: adapter.keyHint }

/**
 * The Trackers page's list: Prowlarr's private indexers (enabled or not) in its priority order, each the tracker it is
 * when Quai reads it, then the trackers followed whose indexer isn't in Prowlarr (any more).
 */
export const trackerSetups = (
  indexers: ReadonlyArray<ProwlarrIndexer>,
  followed: ReadonlyArray<TrackerId>
): ReadonlyArray<TrackerSetup> => {
  // In Prowlarr's priority order, as the app lists the trackers; the sort is stable.
  const rank = (indexer: ProwlarrIndexer) => indexer.priority ?? Number.MAX_SAFE_INTEGER
  const privates = indexers.filter((indexer) => indexer.privacy === "private").sort((left, right) =>
    rank(left) - rank(right)
  )
  const listed = privates.map((indexer): TrackerSetup => ({
    name: indexer.name,
    enabled: indexer.enable,
    ...setupOf(
      indexer.definitionName === undefined || indexer.definitionName === null
        ? undefined
        : trackerOfDefinition(indexer.definitionName),
      followed
    )
  }))
  const seen = new Set(listed.flatMap((setup) => setup.tracker === undefined ? [] : [setup.tracker]))
  const left = trackerAdapters.filter((adapter) => followed.includes(adapter.id) && !seen.has(adapter.id))
    .map((adapter): TrackerSetup => ({ name: adapter.name, ...setupOf(adapter, followed) }))
  return [...listed, ...left]
}

/** What reading the account gave, as the Trackers page shows it. */
export const trackerCheck = (adapter: TrackerAdapter, status: number, body: string): TrackerCheck => {
  const read = trackerRead(adapter, status, body)
  if (read._tag === "Read") {
    // "Ratio" and "Freeleech" are the same word in French: only the number is written in each language.
    const freeleech = read.account.freeleech === true ? " · Freeleech" : ""
    return { outcome: "ok", message: `Ratio ${shownRatio(read.account.ratio)}${freeleech}`, ratio: read.account.ratio }
  }
  // A key refused is in English alone for the app (`trackerRead`): the console reads it in its own language.
  if (read.refused) return { outcome: "refused", message: say({ en: read.reason, fr: `Clé refusée (HTTP ${status})` }) }
  return { outcome: "failed", message: read.reason }
}

const unknownTracker = (id: TrackerId) =>
  new InvalidTracker({ message: say({ en: `Quai doesn't read ${id}`, fr: `Quai ne lit pas ${id}` }) })

/**
 * The trackers whose ratio Quai reads (GLOSSARY: Tracker), with the account's key on each, saved
 * from the console's Trackers page in `/data/trackers.json`. A key is sent to its tracker's own
 * address only (its adapter's `origin`), never to the Cloud. A change is published to `changes`.
 */
export class TrackerAccounts extends Context.Service<TrackerAccounts, {
  /** The trackers with a key, in `trackerAdapters`' order. */
  readonly followed: Effect.Effect<ReadonlyArray<TrackerId>>
  readonly save: (tracker: TrackerId, secret: string) => Effect.Effect<void, InvalidTracker | StoreError>
  readonly remove: (tracker: TrackerId) => Effect.Effect<void, InvalidTracker | StoreError>
  /** The account, read with its key: what the tracker answered, or why it didn't. */
  readonly read: (tracker: TrackerId) => Effect.Effect<{ readonly status: number; readonly body: string }, HomeError>
  /** Reads it now, as the Trackers page shows it. Never fails. */
  readonly check: (tracker: TrackerId) => Effect.Effect<TrackerCheck, InvalidTracker>
  /** The Trackers page's list, from Prowlarr's private indexers. */
  readonly setups: Effect.Effect<TrackerSetups>
  /** Fires on each change from now on. */
  readonly changes: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>
}>()("quai-home/TrackerAccounts") {
  static readonly make = (path: string) =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const client = yield* HttpClient.HttpClient
      const calls = yield* Calls
      const settings = yield* ServiceSettings

      const exists = yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false))
      const initial: Saved = exists
        ? yield* fs.readFileString(path).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SavedJson)),
          Effect.catch((cause) => Effect.as(Effect.logWarning(`${path} can't be read: no tracker followed`, cause), {}))
        )
        : {}
      const saved = yield* Ref.make<Saved>(initial)
      const pubsub = yield* PubSub.unbounded<void>()
      // One change at a time: two saves from the console never write over each other's key.
      const lock = yield* Semaphore.make(1)

      const adapterOf = (id: TrackerId) => {
        const adapter = trackerAdapter(id)
        return adapter === undefined ? Effect.fail(unknownTracker(id)) : Effect.succeed(adapter)
      }

      const update = (change: (all: Saved) => Saved) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const next = change(yield* Ref.get(saved))
          const text = yield* Effect.orDie(Schema.encodeEffect(SavedJson)(next))
          yield* writePrivateFile(fs, path, text)
          yield* Ref.set(saved, next)
          yield* PubSub.publish(pubsub, undefined)
        }))

      const failed = (message: string) => new HomeError({ reason: "failed", message })

      const read = (id: TrackerId) =>
        Effect.gen(function*() {
          const adapter = trackerAdapter(id)
          const secret = (yield* Ref.get(saved))[id]?.secret
          if (adapter === undefined || secret === undefined) {
            return yield* Effect.fail(failed(say({ en: `${id} isn't followed`, fr: `${id} n'est pas suivi` })))
          }
          const request = HttpClientRequest.get(`${adapter.origin}${adapter.path}`).pipe(
            HttpClientRequest.bearerToken(secret),
            HttpClientRequest.acceptJson
          )
          const response = yield* client.execute(request)
          const body = yield* boundedBody(response)
          if (Option.isNone(body)) return yield* Effect.fail(failed(say({ en: "too large", fr: "trop volumineux" })))
          return { status: response.status, body: body.value }
        }).pipe(
          Effect.timeout(trackerTimeoutMs),
          Effect.catchTags({
            HttpClientError: () => Effect.fail(failed(say({ en: "unreachable", fr: "injoignable" }))),
            TimeoutError: () => Effect.fail(failed(say({ en: "timed out", fr: "délai dépassé" })))
          })
        )

      /** Prowlarr's indexers, or why they couldn't be read, in words. */
      const prowlarrIndexers = Effect.map(
        calls.run({ service: "prowlarr", method: "GET", path: "/api/v1/indexer" }),
        (answer): ReadonlyArray<ProwlarrIndexer> | string => {
          if (answer._tag === "Failed") {
            return say({ en: `Prowlarr: ${answer.reason}`, fr: `Prowlarr\u00a0: ${answer.reason}` })
          }
          if (answer.status < 200 || answer.status >= 300) {
            return say({
              en: `Prowlarr answered HTTP ${answer.status}`,
              fr: `Prowlarr a répondu HTTP ${answer.status}`
            })
          }
          return Option.getOrElse(decodeIndexers(answer.body), () =>
            say({
              en: "Prowlarr answered what Quai can't read",
              fr: "Prowlarr a répondu quelque chose que Quai ne sait pas lire"
            }))
        }
      )

      const followed = Effect.map(
        Ref.get(saved),
        (all) => trackerAdapters.filter((adapter) => all[adapter.id] !== undefined).map((adapter) => adapter.id)
      )

      return {
        followed,
        save: (id, secret) =>
          Effect.gen(function*() {
            yield* adapterOf(id)
            const key = secret.trim()
            if (key === "") {
              return yield* Effect.fail(
                new InvalidTracker({ message: say({ en: "The key is missing", fr: "Il manque la clé" }) })
              )
            }
            yield* update((all) => ({ ...all, [id]: { secret: key } }))
          }),
        remove: (id) =>
          Effect.gen(function*() {
            yield* adapterOf(id)
            if ((yield* Ref.get(saved))[id] === undefined) return
            yield* update((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))
          }),
        read,
        check: (id) =>
          Effect.flatMap(adapterOf(id), (adapter) =>
            read(id).pipe(
              Effect.map(({ body, status }) => trackerCheck(adapter, status, body)),
              Effect.catch((error) =>
                Effect.succeed<TrackerCheck>({
                  outcome: "unreachable",
                  message: say({
                    en: `${adapter.name}: ${error.message}`,
                    fr: `${adapter.name}\u00a0: ${error.message}`
                  })
                })
              )
            )),
        setups: Effect.gen(function*() {
          const ids = yield* followed
          if (!configuredServices(yield* settings.current).includes("prowlarr")) {
            return { prowlarr: false, trackers: trackerSetups([], ids) }
          }
          const indexers = yield* prowlarrIndexers
          return typeof indexers === "string"
            ? { prowlarr: true, unread: indexers, trackers: trackerSetups([], ids) }
            : { prowlarr: true, trackers: trackerSetups(indexers, ids) }
        }),
        changes: PubSub.subscribe(pubsub)
      } satisfies TrackerAccounts["Service"]
    })

  static readonly layer = Layer.effect(
    TrackerAccounts,
    Effect.gen(function*() {
      const { dataDir } = yield* HomeConfig
      return yield* TrackerAccounts.make(join(dataDir, "trackers.json"))
    })
  )
}
