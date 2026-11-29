import { Clock, Effect, Schema } from "effect"
import type { Activity } from "../flows/Engine.ts"
import type { FlowEvent } from "../flows/Events.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import { type Integration, readJson, runningWhere, type WatchContext } from "./Integration.ts"

const Torrent = Schema.Struct({
  hash: Schema.String,
  progress: Schema.Number,
  dlspeed: Schema.Number,
  eta: Schema.Number,
  state: Schema.String
})
export const Torrents = Schema.Array(Torrent)
export type Torrent = typeof Torrent.Type

/** A finished torrent, as Upcoming reads it: what Cleanuparr's download cleaner looks at, and its size. */
const FinishedTorrent = Schema.Struct({
  hash: Schema.String,
  name: Schema.String,
  category: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.String),
  progress: Schema.Number,
  ratio: Schema.Number,
  seeding_time: Schema.Number,
  private: Schema.optional(Schema.NullOr(Schema.Boolean)),
  state: Schema.String,
  /** Bytes of the files it holds (those selected). */
  size: Schema.Number,
  /** Epoch seconds it was added. */
  added_on: Schema.optional(Schema.Number)
})
export type FinishedTorrent = typeof FinishedTorrent.Type

/** Every finished torrent. */
export const finishedTorrentsRead: Read<ReadonlyArray<FinishedTorrent>> = {
  service: "qbittorrent",
  path: "/api/v2/torrents/info?filter=completed",
  schema: Schema.Array(FinishedTorrent)
}

// The Services screen: qBittorrent's speeds, its downloads, and "Pause every download".

const Transfer = Schema.Struct({
  /** Bytes per second. */
  dl_info_speed: Schema.Number,
  up_info_speed: Schema.Number
})
export type Transfer = typeof Transfer.Type

export const transferRead: Read<Transfer> = {
  service: "qbittorrent",
  path: "/api/v2/transfer/info",
  schema: Transfer
}

export const torrentsPath = "/api/v2/torrents/info"

/** Every torrent: which downloads are left, and which of them are paused. */
export const torrentsRead: Read<ReadonlyArray<Torrent>> = {
  service: "qbittorrent",
  path: torrentsPath,
  schema: Torrents
}

/** A download stopped by hand: `stoppedDL` since qBittorrent 5, `pausedDL` before. */
const isHeld = (torrent: Torrent) => torrent.state === "stoppedDL" || torrent.state === "pausedDL"

/** Torrents not finished: what "Pause every download" holds. Seeding ones go on. */
const unfinished = (torrents: ReadonlyArray<Torrent>) => torrents.filter((torrent) => torrent.progress < 1)

/** Every download left is held: the switch is on. With none left, it is off. */
export const downloadsPaused = (torrents: ReadonlyArray<Torrent>) => {
  const left = unfinished(torrents)
  return left.length > 0 && left.every(isHeld)
}

/** "12.4 MB/s", "850 KB/s": decimal units, as qBittorrent's own web UI rounds them. */
export const speed = (bytesPerSecond: number) => {
  if (bytesPerSecond >= 1e6) return `${(bytesPerSecond / 1e6).toFixed(1)} MB/s`
  return `${Math.round(bytesPerSecond / 1e3)} KB/s`
}

const downloads = (count: number) => `${count} ${count === 1 ? "download" : "downloads"}`

/**
 * The Services screen's figures: the speeds and what downloads, or, while every download is
 * paused, that they wait (drawn to be seen: someone left it on).
 */
export const qbittorrentSummary = (transfer: Transfer, torrents: ReadonlyArray<Torrent>) => {
  const left = unfinished(torrents)
  if (downloadsPaused(torrents)) return { text: `Paused · ${downloads(left.length)} waiting`, attention: true }
  const active = left.filter((torrent) => !isHeld(torrent)).length
  return {
    text: `↓ ${speed(transfer.dl_info_speed)} · ↑ ${speed(transfer.up_info_speed)} · ${active} downloading`,
    attention: false
  }
}

/** The torrents a pause (or its end) changes: the downloads left that aren't, or are, held. */
export const torrentsToSwitch = (torrents: ReadonlyArray<Torrent>, pause: boolean) =>
  unfinished(torrents).filter((torrent) => isHeld(torrent) !== pause).map((torrent) => torrent.hash)

/**
 * Pauses every download left, or starts them again; finished torrents seed on. qBittorrent 5 calls
 * it stop and start, 4 pause and resume: the second is tried when the first is refused. Its
 * parameters go in the query, which qBittorrent reads for a POST as for a GET. Gives how many
 * torrents it changed.
 */
export const setDownloadsPaused = <E>(
  reads: HomeReads["Service"],
  pause: boolean,
  refused: (message: string) => E
) =>
  Effect.gen(function*() {
    // Read again, not from a kept answer: the switch acts on what is there now.
    const body = yield* reads.write({ service: "qbittorrent", method: "GET", path: torrentsPath }, refused)
    const torrents = readJson(Torrents, body)
    if (torrents._tag === "None") return yield* Effect.fail(refused("qBittorrent's torrents can't be read"))
    const hashes = torrentsToSwitch(torrents.value, pause)
    if (hashes.length === 0) return 0
    const query = `?hashes=${encodeURIComponent(hashes.join("|"))}`
    const call = (verb: string) =>
      reads.write({ service: "qbittorrent", method: "POST", path: `/api/v2/torrents/${verb}${query}` }, refused)
    yield* call(pause ? "stop" : "start").pipe(
      Effect.catch((error) => Effect.mapError(call(pause ? "pause" : "resume"), () => error))
    )
    return hashes.length
  })

/** qBittorrent's "unknown" ETA (100 days). */
const infiniteEta = 8_640_000

export const progressEvent = (torrent: Torrent): FlowEvent => ({
  type: "download.progress",
  downloadId: torrent.hash.toLowerCase(),
  values: {
    progress: torrent.progress,
    bytesPerSecond: torrent.dlspeed,
    ...(torrent.eta >= infiniteEta || torrent.eta < 0 ? {} : { remainingSeconds: torrent.eta })
  }
})

/** Running activities on a torrent whose current step shows progress. */
const downloading = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(
    context,
    (activity, flow) => activity.downloadId !== null && flow.steps[activity.stepIndex]?.show.progress === true
  )

export const torrentsWatchId = "qbittorrent:torrents"

/** What a download gone from the client says on its Live Activity. */
export const removedDetail = "Removed from the download client"

/**
 * A grab qBittorrent no longer has: replaced by another release, failed, or removed by hand or by
 * Cleanuparr. Only after a minute on the step, the time qBittorrent takes to add what was grabbed.
 */
export const removedDownloads = (
  activities: ReadonlyArray<Activity>,
  torrents: ReadonlyArray<Torrent>,
  now: number
): ReadonlyArray<FlowEvent> => {
  const present = new Set(torrents.map((torrent) => torrent.hash.toLowerCase()))
  const gone = new Set(
    activities
      .filter((activity) =>
        activity.downloadId !== null && !present.has(activity.downloadId) && now - activity.enteredAt >= 60_000
      )
      .map((activity) => activity.downloadId!)
  )
  return [...gone].map((downloadId) => ({ type: "download.removed", downloadId, values: { detail: removedDetail } }))
}

/**
 * qBittorrent doesn't push: Quai Home reads the progress of the torrents every 5 s (the Home protocol's minimum), only while a
 * running activity's current step shows it. (Quai Home logs in to qBittorrent itself.)
 */
export const qbittorrent: Integration = {
  service: "qbittorrent",
  watcher: {
    watches: (context) => {
      const hashes = [...new Set(downloading(context).map((activity) => activity.downloadId!))].sort()
      return hashes.length === 0 ? [] : [{
        id: torrentsWatchId,
        service: "qbittorrent",
        path: `/api/v2/torrents/info?hashes=${encodeURIComponent(hashes.join("|"))}`,
        everySeconds: 5
      }]
    },
    read: ({ status, body }, context) =>
      Effect.gen(function*() {
        if (status !== 200) return yield* Effect.as(Effect.logWarning(`qBittorrent answered HTTP ${status}`), [])
        const torrents = readJson(Torrents, body)
        if (torrents._tag === "None") {
          return yield* Effect.as(Effect.logWarning("qBittorrent: could not read the torrents"), [])
        }
        const now = yield* Clock.currentTimeMillis
        return [...torrents.value.map(progressEvent), ...removedDownloads(downloading(context), torrents.value, now)]
      })
  },
  actions: {}
}
