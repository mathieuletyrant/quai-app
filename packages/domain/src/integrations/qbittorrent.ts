import { Clock, Effect, Schema } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { Activity } from "../flows/Engine.ts"
import type { FlowEvent } from "../flows/Events.ts"
import type { Read } from "../home/HomeReads.ts"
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

// The Home's Services tile: qBittorrent's speeds.

const Transfer = Schema.Struct({
  /** Bytes per second. */
  dl_info_speed: Schema.Number,
  up_info_speed: Schema.Number,
  /** `connected`; `firewalled`: peers can't reach it; `disconnected`: it reaches no one. */
  connection_status: Schema.optional(Schema.String)
})
export type Transfer = typeof Transfer.Type

export const transferRead: Read<Transfer> = {
  service: "qbittorrent",
  path: "/api/v2/transfer/info",
  schema: Transfer
}

/** "12.4 MB/s", "850 KB/s": decimal units, as qBittorrent's own web UI rounds them. */
export const speed = (bytesPerSecond: number) => {
  if (bytesPerSecond >= 1e6) return `${(bytesPerSecond / 1e6).toFixed(1)} MB/s`
  return `${Math.round(bytesPerSecond / 1e3)} KB/s`
}

/** What qBittorrent says of its connection when it isn't connectable, in the app's words. */
const notConnectableWords: Record<string, string> = { firewalled: "Firewalled", disconnected: "Disconnected" }

/** "↓ 12.4 MB/s · ↑ 1.1 MB/s"; "Firewalled · ↓ 12.4 MB/s · ↑ 3 KB/s" while peers can't reach it. */
export const speeds = (transfer: Transfer) => {
  const status = notConnectableWords[transfer.connection_status ?? "connected"]
  const figures = `↓ ${speed(transfer.dl_info_speed)} · ↑ ${speed(transfer.up_info_speed)}`
  return status === undefined ? figures : `${status} · ${figures}`
}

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

// The Not connectable alert: qBittorrent firewalled or disconnected.

export const connectionWatchId = "qbittorrent:connection"

/** What the alert says, by what qBittorrent answered. */
const notConnectableDetail: Record<string, string> = {
  firewalled: "Firewalled: peers can't reach it, so it hardly seeds. Check the port forwarded to it.",
  disconnected: "Disconnected: it reaches no peer, so it neither downloads nor seeds."
}

const notConnectable = (since: number, status: string): AlertState =>
  alertState("notConnectable", "qbittorrent", [{
    what: "notConnectable",
    title: "qBittorrent isn't connectable",
    detail: notConnectableDetail[status] ?? `qBittorrent says it is ${status}.`,
    over: "qBittorrent is connectable again",
    measure: { _tag: "NotConnectableSince", since }
  }])

const connectable = alertState("notConnectable", "qbittorrent", [])

/**
 * Turns qBittorrent's connection status into the condition: not connectable since the first
 * answer of the streak that wasn't `connected` (said at each answer and each tick, so the home's
 * minutes are reached as time passes), connectable again on the first `connected`, and on the
 * first answer at all, which ends one left from before a restart. An answer without a status says
 * nothing.
 */
export const makeConnectionState = () => {
  let streak: { readonly since: number; readonly status: string } | undefined
  return {
    observe: (status: string | undefined, now: number): ReadonlyArray<AlertState> => {
      if (status === undefined) return []
      if (status === "connected") {
        streak = undefined
        return [connectable]
      }
      streak = { since: streak?.since ?? now, status }
      return [notConnectable(streak.since, status)]
    },
    going: (): ReadonlyArray<AlertState> => streak === undefined ? [] : [notConnectable(streak.since, streak.status)]
  }
}

/**
 * qBittorrent's connection, read every minute while the home watches Not connectable: firewalled
 * (the port forwarded to it is closed) or disconnected, it hardly seeds and the trackers' ratios stop
 * growing. A qBittorrent that doesn't answer is Service down's, not this.
 */
export const qbittorrentConnection = Effect.sync((): Integration => {
  const state = makeConnectionState()
  return {
    service: "qbittorrent",
    alertWatcher: {
      watches: (context) =>
        context.alerts.notConnectable.enabled && context.services.includes("qbittorrent")
          ? [{ id: connectionWatchId, service: "qbittorrent", path: transferRead.path, everySeconds: 60 }]
          : [],
      read: ({ status, body }) =>
        Effect.gen(function*() {
          if (status !== 200) return []
          const transfer = readJson(Transfer, body)
          if (transfer._tag === "None") {
            return yield* Effect.as(Effect.logWarning("qBittorrent: could not read its connection"), [])
          }
          return state.observe(transfer.value.connection_status, yield* Clock.currentTimeMillis)
        }),
      tick: () => Effect.sync(state.going)
    },
    actions: {}
  }
})
