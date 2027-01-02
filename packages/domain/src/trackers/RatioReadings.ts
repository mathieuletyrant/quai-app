import {
  HomeOffline,
  type IndexerState,
  type JournalNote,
  type RatioReading,
  say,
  type StoragePeriod,
  type TrackerId,
  type TrackerRatio,
  type Trackers
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Semaphore } from "effect"
import { thresholdOf } from "../fixes/ratio.ts"
import { readFixSettings } from "../fixes/settings.ts"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, HomeLink, offlineMessage, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { seedingClientsOf } from "../integrations/downloadClients.ts"
import { indexerState } from "../integrations/indexerAlert.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { type Plain, sendPlain } from "../push/PlainNotification.ts"
import { hourMs, monthOf, periodStart, resolution } from "../storage/DiskReadings.ts"
import { TorrentReader } from "../storage/TorrentReader.ts"
import { inPriorityOrder, trackerAdapters } from "./All.ts"
import {
  keyRefused,
  type TrackerAccount,
  type TrackerAdapter,
  type TrackerRead,
  trackerRead
} from "./TrackerAdapter.ts"
import { downloadsOf, siteOfUrl, withRatioEffects } from "./TrackerDownloads.ts"
import {
  disabledByQuai,
  indexerOf,
  otherIndexers,
  prowlarrIndexersAndStatuses,
  sitesOfIndexer
} from "./TrackerIndexers.ts"

// Documents: `trackers/status/<id>` (the last read and what it gave), `trackers/readings/<id>/<yyyy-mm>`
// (a month of hourly ratios, with the bonus points when the tracker gives them). A month is a few KB.

const statusKey = (id: TrackerId) => `trackers/status/${id}`
const readingsPrefix = (id: TrackerId) => `trackers/readings/${id}/`
const readingsKey = (id: TrackerId, at: number) => `${readingsPrefix(id)}${monthOf(at)}`

const NotRead = Schema.Struct({ reason: Schema.String, since: Schema.Finite })

/** What Quai knows of a tracker's account: when it last tried, its last reading, and a read failing. */
const TrackerStatus = Schema.Struct({
  triedAt: Schema.Finite,
  readAt: Schema.optionalKey(Schema.Finite),
  ratio: Schema.optionalKey(Schema.Finite),
  uploadedBytes: Schema.optionalKey(Schema.Finite),
  downloadedBytes: Schema.optionalKey(Schema.Finite),
  freeleech: Schema.optionalKey(Schema.Boolean),
  warning: Schema.optionalKey(Schema.Finite),
  bonusPoints: Schema.optionalKey(Schema.Finite),
  bonusPointsPerHour: Schema.optionalKey(Schema.Finite),
  seeding: Schema.optionalKey(Schema.Finite),
  notRead: Schema.optionalKey(NotRead)
})
export type TrackerStatus = typeof TrackerStatus.Type

/**
 * `[epoch milliseconds, ratio]`, or `[…, bonus points]` when the tracker gives them: a tuple, so a
 * year of readings stays small. Months kept before bonus points were read are pairs.
 */
const StoredReading = Schema.Union([
  Schema.Tuple([Schema.Finite, Schema.Finite]),
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
])
const Month = Schema.Struct({ readings: Schema.Array(StoredReading) })
type Month = typeof Month.Type

/** What one hour's reading keeps of the account. */
type Kept = Pick<TrackerAccount, "ratio" | "bonusPoints">

const storedReading = (at: number, kept: Kept): typeof StoredReading.Type =>
  kept.bonusPoints === undefined ? [at, kept.ratio] : [at, kept.ratio, kept.bonusPoints]

const ratioReading = (stored: typeof StoredReading.Type): RatioReading =>
  stored.length === 3
    ? { at: stored[0], ratio: stored[1], bonusPoints: stored[2] }
    : { at: stored[0], ratio: stored[1] }

const decodeStatus = Schema.decodeUnknownOption(TrackerStatus)
const decodeMonth = Schema.decodeUnknownOption(Month)

/** What Quai knows of a tracker's account, from the home's documents. */
export const trackerStatus = (store: HomeDocuments["Service"], id: TrackerId) =>
  Effect.map(store.get(statusKey(id)), (value) => Option.getOrUndefined(Option.flatMap(value, decodeStatus)))

/**
 * How long after a try a pull reads a tracker again: a screen pulled over and over asks its site
 * once, not each time.
 */
export const pulledAgainAfterMs = 5 * 60_000

/** A tracker is read once an hour: never read, or tried an hour ago or more (`everyMs`: a pull's, shorter). */
export const isDue = (status: TrackerStatus | undefined, now: number, everyMs: number = hourMs) =>
  status === undefined || now - status.triedAt >= everyMs

/** A month with this reading: none twice in the same hour, the first of the hour kept. */
export const withReading = (month: Month, at: number, kept: Kept): Month | null => {
  const last = month.readings.at(-1)
  if (last !== undefined && Math.floor(last[0] / hourMs) >= Math.floor(at / hourMs)) return null
  return { readings: [...month.readings, storedReading(at, kept)] }
}

/** The status after a read: the new reading, or the failure kept since its first time, the last reading kept. */
export const statusAfter = (before: TrackerStatus | undefined, read: TrackerRead, at: number): TrackerStatus => {
  if (read._tag === "Read") {
    const { account } = read
    return {
      triedAt: at,
      readAt: at,
      ratio: account.ratio,
      ...(account.uploadedBytes === undefined ? {} : { uploadedBytes: account.uploadedBytes }),
      ...(account.downloadedBytes === undefined ? {} : { downloadedBytes: account.downloadedBytes }),
      ...(account.freeleech === undefined ? {} : { freeleech: account.freeleech }),
      ...(account.warning === undefined ? {} : { warning: account.warning }),
      ...(account.bonusPoints === undefined ? {} : { bonusPoints: account.bonusPoints }),
      ...(account.bonusPointsPerHour === undefined ? {} : { bonusPointsPerHour: account.bonusPointsPerHour }),
      ...(account.seeding === undefined ? {} : { seeding: account.seeding })
    }
  }
  const { notRead: _notRead, ...lastReading } = before ?? { triedAt: at }
  return { ...lastReading, triedAt: at, notRead: { reason: read.reason, since: before?.notRead?.since ?? at } }
}

/** A key refused keeps its English reason for the app (`trackerRead`): the journal's line says it in every language. */
const reasonInEveryLanguage = (read: Extract<TrackerRead, { readonly _tag: "NotRead" }>) =>
  read.refused ? keyRefused(read.status) : read.reason

/** The journal's line when a read starts failing, or reads again: nothing while it stays as it was. */
export const readNote = (
  adapter: TrackerAdapter,
  before: TrackerStatus | undefined,
  read: TrackerRead
): JournalNote | undefined => {
  if (read._tag === "NotRead") {
    return before?.notRead === undefined
      ? {
        level: "warn",
        source: "home",
        kind: "tracker.unread",
        text: say("ratioReadings.unread", { name: adapter.name, reason: reasonInEveryLanguage(read) })
      }
      : undefined
  }
  return before?.notRead === undefined
    ? undefined
    : {
      level: "info",
      source: "home",
      kind: "tracker.read",
      text: say("ratioReadings.readAgain", { name: adapter.name })
    }
}

/**
 * A tracker's freeleech starting, as its notification says it: "V3X is in freeleech". Only from a reading that said it
 * wasn't: not for a tracker just followed, nor after one that doesn't say; a read that failed in between keeps the last.
 */
export const freeleechStarting = (
  adapter: TrackerAdapter,
  before: TrackerStatus | undefined,
  read: TrackerRead
): Plain | undefined =>
  read._tag === "Read" && read.account.freeleech === true && before?.freeleech === false
    ? { title: say("ratioReadings.freeleech", { name: adapter.name }), thread: "trackers.freeleech", open: "trackers" }
    : undefined

/** What Prowlarr and the home say of a tracker: its threshold, its indexer's state, disabled by Quai since when. */
export interface TrackerControl {
  readonly threshold?: number
  readonly disabledAt?: number
  readonly indexerId?: number
  readonly indexerState?: IndexerState
}

/** A followed tracker as the app shows it over the period. */
export const trackerRatio = (
  adapter: TrackerAdapter,
  status: TrackerStatus | undefined,
  readings: ReadonlyArray<RatioReading>,
  control: TrackerControl = {}
): TrackerRatio => ({
  tracker: adapter.id,
  name: adapter.name,
  ...(status?.ratio === undefined ? {} : { ratio: status.ratio }),
  ...(status?.uploadedBytes === undefined ? {} : { uploadedBytes: status.uploadedBytes }),
  ...(status?.downloadedBytes === undefined ? {} : { downloadedBytes: status.downloadedBytes }),
  ...(status?.readAt === undefined ? {} : { readAt: status.readAt }),
  ...(status?.freeleech === undefined ? {} : { freeleech: status.freeleech }),
  ...(status?.bonusPoints === undefined ? {} : { bonusPoints: status.bonusPoints }),
  ...(status?.bonusPointsPerHour === undefined ? {} : { bonusPointsPerHour: status.bonusPointsPerHour }),
  ...(status?.seeding === undefined ? {} : { seeding: status.seeding }),
  ...(status?.notRead === undefined ? {} : { notRead: status.notRead }),
  ...(control.threshold === undefined ? {} : { threshold: control.threshold }),
  ...(control.indexerState?.state === "disabled"
    ? { disabled: true, ...(control.disabledAt === undefined ? {} : { disabledAt: control.disabledAt }) }
    : {}),
  ...(control.indexerId === undefined ? {} : { indexerId: control.indexerId }),
  ...(control.indexerState === undefined ? {} : { indexerState: control.indexerState }),
  readings
})

/** The trackers followed, as adapters, in `trackerAdapters`' order: one without an adapter any more is left out. */
export const followedAdapters = (followed: ReadonlyArray<TrackerId>): ReadonlyArray<TrackerAdapter> =>
  trackerAdapters.filter((adapter) => followed.includes(adapter.id))

/**
 * The ratio readings (GLOSSARY), with the bonus points: each followed tracker's account read every hour through Quai Home,
 * kept for good as home documents, for the app's Trackers tile and screen. A read that fails is
 * kept as such (the screen says why) and journaled once; reading never fails. A freeleech that starts
 * is notified to the iPhones that want it.
 */
export class RatioReadings extends Context.Service<RatioReadings, {
  /** Reads each followed tracker due (an hour since it was tried). Never fails: offline, next time. */
  readonly check: Effect.Effect<void>
  /**
   * `now` (a pull): Prowlarr's indexers and the download clients' torrents read anew, not the
   * answers kept, and each tracker's ratio again unless it was tried in the last 5 minutes.
   */
  readonly read: (period: StoragePeriod, asked?: { readonly now: boolean }) => Effect.Effect<Trackers, HomeOffline>
}>()("quai/RatioReadings") {
  static readonly make = Effect.gen(function*() {
    const link = yield* HomeLink
    const reads = yield* HomeReads
    const store = yield* HomeDocuments
    const journal = yield* Journal
    const devices = yield* Devices
    const apns = yield* Apns
    const time = yield* HomeTime
    const torrentReader = yield* TorrentReader
    const lock = yield* Semaphore.make(1)

    const followed = Effect.map(
      link.home,
      (home) => Option.match(home, { onNone: () => undefined, onSome: (linked) => linked.trackers ?? [] })
    )
    const statusOf = (id: TrackerId) => trackerStatus(store, id)

    /** Quai Home's answer, or why it couldn't get one; offline stays a failure, to try next time. */
    const readAccount = (adapter: TrackerAdapter) =>
      link.readTracker(adapter.id).pipe(
        Effect.map(({ body, status }) => trackerRead(adapter, status, body)),
        Effect.catchIf(
          (error) => error.reason !== "offline",
          (error): Effect.Effect<TrackerRead> =>
            Effect.succeed({
              _tag: "NotRead",
              reason: say("ratioReadings.unreachable", { message: error.message }),
              refused: false
            })
        )
      )

    const keep = (adapter: TrackerAdapter, read: TrackerRead, at: number) =>
      Effect.gen(function*() {
        if (read._tag !== "Read") return
        const key = readingsKey(adapter.id, at)
        const month = Option.getOrElse(Option.flatMap(yield* store.get(key), decodeMonth), () => ({ readings: [] }))
        const next = withReading(month, at, read.account)
        if (next !== null) yield* store.put(key, next)
      })

    const readOne = (adapter: TrackerAdapter, now: number, everyMs: number = hourMs) =>
      Effect.gen(function*() {
        const before = yield* statusOf(adapter.id)
        if (!isDue(before, now, everyMs)) return
        const read = yield* readAccount(adapter)
        yield* keep(adapter, read, now)
        // Uninterruptible: an iPhone that leaves during its pull doesn't stop what every iPhone is notified of.
        yield* Effect.uninterruptible(Effect.gen(function*() {
          // Kept before it's sent: Quai Home stopped in between, a freeleech is missed rather than notified twice.
          yield* store.put(statusKey(adapter.id), statusAfter(before, read, now))
          const note = readNote(adapter, before, read)
          if (note !== undefined) yield* journal.log(note)
          const freeleech = freeleechStarting(adapter, before, read)
          if (freeleech === undefined) return
          yield* journal.log({ level: "info", source: "home", kind: "tracker.freeleech", text: freeleech.title })
          yield* sendPlain({ apns, devices, journal }, yield* devices.freeleechRecipients, freeleech)
        }))
      })

    const checkEvery = (everyMs: number) =>
      Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
        const ids = yield* followed
        if (ids === undefined) return
        const now = yield* Clock.currentTimeMillis
        yield* Effect.forEach(followedAdapters(ids), (adapter) => readOne(adapter, now, everyMs), { discard: true })
      })).pipe(
        Effect.catch((error) => Effect.logDebug(`ratios not read: ${error.message}`))
      )
    const check = checkEvery(hourMs)

    /** A pull reads the services anew (`ReadSince`: an indexer deleted in Prowlarr since is gone), and each ratio again. */
    const pulled = checkEvery(pulledAgainAfterMs)

    const readingsOf = (id: TrackerId, from: number) =>
      Effect.map(
        store.list(readingsPrefix(id)),
        (documents) =>
          documents.flatMap((document) => Option.toArray(decodeMonth(document.value)))
            .flatMap((month) => month.readings)
            .filter(([at]) => at >= from)
            .map(ratioReading)
      )

    /** Every download client's finished torrents; None without a client, or while one didn't answer. */
    const finishedTorrents = Effect.gen(function*() {
      const clients = seedingClientsOf(yield* reads.home)
      if (clients.length === 0) return Option.none()
      return (yield* torrentReader.finishedTorrents(clients)).all
    })

    const read = (period: StoragePeriod, asked?: { readonly now: boolean }) =>
      Effect.gen(function*() {
        const ids = yield* followed
        if (ids === undefined) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
        if (asked?.now === true) yield* pulled
        // Prowlarr not reached or not answering: no order, no state said.
        const [{ indexers: listed, statuses }, torrents] = yield* Effect.all(
          [prowlarrIndexersAndStatuses(reads), finishedTorrents],
          { concurrency: "unbounded" }
        )
        const indexers = listed ?? []
        const ordered = inPriorityOrder(followedAdapters(ids), indexers)
        const { ratioThresholds } = yield* readFixSettings(store)
        const disabled = yield* disabledByQuai(store)
        const now = yield* Clock.currentTimeMillis
        const from = periodStart(period, now)
        const timeZone = yield* time.zone
        // The sites each tracker's torrents announce to: its own, and its indexer's addresses.
        const claimed = new Set<string>()
        const shown = yield* Effect.forEach(ordered, (adapter) =>
          Effect.gen(function*() {
            const readings = yield* readingsOf(adapter.id, from)
            const status = yield* statusOf(adapter.id)
            const disabledAt = disabled.get(adapter.id)
            const indexer = indexerOf(adapter.id, indexers)
            const state = indexer === undefined ? undefined : indexerState(indexer, statuses, now)
            const sites = new Set(
              [siteOfUrl(adapter.origin) ?? "", ...sitesOfIndexer(indexer)].filter((site) => site !== "")
            )
            for (const site of sites) claimed.add(site)
            const tracker = trackerRatio(adapter, status, resolution(readings, period, timeZone), {
              threshold: thresholdOf(adapter.id, status, ratioThresholds),
              ...(disabledAt === undefined ? {} : { disabledAt }),
              ...(indexer === undefined ? {} : { indexerId: indexer.id }),
              ...(state === undefined ? {} : { indexerState: state })
            })
            if (Option.isNone(torrents)) return tracker
            const downloads = withRatioEffects(downloadsOf(torrents.value, sites, from), {
              ratio: status?.ratio,
              downloadedBytes: status?.downloadedBytes,
              readings
            })
            return { ...tracker, downloads }
          }))
        if (listed === undefined) return { period, trackers: shown }
        return {
          period,
          trackers: shown,
          otherIndexers: otherIndexers(listed, statuses, {
            shown: shown.flatMap((tracker) => tracker.indexerId === undefined ? [] : [tracker.indexerId]),
            followed: ids,
            now,
            ...(Option.isNone(torrents) ? {} : {
              // A followed tracker's second indexer: its downloads are already the tracker's.
              downloadsOf: (indexer) =>
                downloadsOf(
                  torrents.value,
                  new Set(sitesOfIndexer(indexer).filter((site) => !claimed.has(site))),
                  from
                )
            })
          })
        }
      }).pipe(Effect.catchTag("HomeError", (error) => Effect.fail(toOffline(error))))

    return { check, read }
  })

  /** Without its own loop: tests call `check` themselves. */
  static readonly layerWithoutLoop = Layer.effect(RatioReadings, RatioReadings.make)

  /** Checked every 5 minutes; each tracker is read once an hour, and soon after it is followed. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(RatioReadings), (readings) =>
      readings.check.pipe(
        Effect.catchCause((cause) => Effect.logError("ratios not read", cause)),
        Effect.repeat(Schedule.spaced("5 minutes")),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(RatioReadings.layerWithoutLoop))
}
