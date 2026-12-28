import { say } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import { type DownloadClient, ListedTorrent, TorrentProgress, Transfer, unknownEta } from "./downloadClient.ts"
import { readAs } from "./Integration.ts"

const service = "sabnzbd"

/** Its API: one path, the question in `mode`. Quai Home adds the key. */
const api = (query: string) => `/api?${query}&output=json`

/** A job waiting or downloading. Its numbers come as text. */
const Slot = Schema.Struct({
  nzo_id: Schema.String,
  filename: Schema.String,
  /** `Paused`; otherwise it downloads or waits its turn (`Downloading`, `Queued`, `Fetching`…). */
  status: Schema.String,
  /** Megabytes, all of it and what is left. */
  mb: Schema.String,
  mbleft: Schema.String,
  /** When it ends at the speed it goes, the jobs before it counted: `0:12:34`, `1:02:03:04` past a day. */
  timeleft: Schema.optional(Schema.String),
  /** Its place in the whole queue, from 0, whichever jobs were asked for. */
  index: Schema.optional(Schema.Number),
  /** Epoch seconds. */
  time_added: Schema.optional(Schema.Number)
})
type Slot = typeof Slot.Type

const Queue = Schema.Struct({
  queue: Schema.Struct({
    version: Schema.String,
    /** Kilobytes per second, every job's: SABnzbd takes them one at a time. */
    kbpersec: Schema.String,
    slots: Schema.Array(Slot)
  })
})
type Queue = typeof Queue.Type

const megabyte = 1024 * 1024

/** `0:12:34`, or `1:02:03:04` past a day, in seconds; `unknownEta` for one SABnzbd can't tell (nothing comes down). */
export const secondsLeft = (timeleft: string | undefined): number => {
  const parts = (timeleft ?? "").split(":").map(Number)
  if (parts.length < 3 || parts.length > 4 || parts.some((part) => !Number.isFinite(part))) return unknownEta
  const seconds = parts.reduceRight(
    (total, part, index) => total + part * [86_400, 3600, 60, 1].slice(-parts.length)[index]!,
    0
  )
  return seconds > 0 ? seconds : unknownEta
}

const paused = (slot: Slot) => slot.status === "Paused"

/** How far a job is; never done while it is in the queue, which it leaves once it has all of it. */
const progressOf = (slot: Slot) => {
  const size = Number(slot.mb)
  return size > 0 ? Math.min(0.999, Math.max(0, (size - Number(slot.mbleft)) / size)) : 0
}

/**
 * The job that takes the queue's speed: SABnzbd downloads one at a time, the first that isn't
 * paused. Of the jobs in an answer, the first not paused that leads the queue or has started.
 */
const takingSpeed = (slots: ReadonlyArray<Slot>): Slot | undefined =>
  slots.find((slot) => !paused(slot) && (slot.index === 0 || Number(slot.mbleft) < Number(slot.mb)))

const speedOf = (queue: Queue["queue"]) => Math.round(Number(queue.kbpersec) * 1024) || 0

/** What each job in an answer takes, in bytes per second, and the time it has left. */
const going = (queue: Queue["queue"]) => {
  const active = takingSpeed(queue.slots)
  return (slot: Slot) => ({
    dlspeed: slot === active ? speedOf(queue) : 0,
    eta: paused(slot) ? unknownEta : secondsLeft(slot.timeleft)
  })
}

const ProgressOfQueue = readAs(Queue, Schema.Array(TorrentProgress), ({ queue }) => {
  const now = going(queue)
  return queue.slots.map((slot) => ({ hash: slot.nzo_id, progress: progressOf(slot), ...now(slot) }))
})

const ListedOfQueue = readAs(Queue, Schema.Array(ListedTorrent), ({ queue }) => {
  const now = going(queue)
  return queue.slots.map((slot) => ({
    hash: slot.nzo_id,
    name: slot.filename,
    progress: progressOf(slot),
    state: paused(slot) ? "paused" : "downloading",
    size: Math.round(Number(slot.mb) * megabyte) || 0,
    // Usenet sends nothing back.
    ratio: 0,
    upspeed: 0,
    ...now(slot),
    ...(slot.time_added === undefined ? {} : { added_on: slot.time_added })
  }))
})

const TransferOfQueue = readAs(Queue, Transfer, ({ queue }) => ({
  dl_info_speed: speedOf(queue),
  up_info_speed: 0
}))

const VersionOfQueue = readAs(Queue, Schema.String, ({ queue }) => queue.version)

/** A job SABnzbd has all of: repaired, unpacked, then kept in its history. `Failed`: it couldn't. */
const History = Schema.Struct({
  history: Schema.Struct({ slots: Schema.Array(Schema.Struct({ nzo_id: Schema.String, status: Schema.String })) })
})

/** The jobs it finished taking; one that failed is left out, as one it no longer has: Radarr and Sonarr grab another. */
const ProgressOfHistory = readAs(
  History,
  Schema.Array(TorrentProgress),
  ({ history }) =>
    history.slots.filter((slot) => slot.status !== "Failed").map((slot) => ({
      hash: slot.nzo_id,
      progress: 1,
      dlspeed: 0,
      eta: unknownEta
    }))
)

/** A job's id in SABnzbd's own case, which it tells them apart by: Radarr's and Sonarr's come to Quai in lowercase. */
export const jobId = (downloadId: string) => downloadId.replace(/^sabnzbd_nzo_/i, "SABnzbd_nzo_")

const jobs = (ids: ReadonlyArray<string>) => encodeURIComponent(ids.map(jobId).join(","))

/** The whole queue: its jobs, its speed and its version, in one answer every read of them shares. */
const queuePath = api("mode=queue")

const read = <A>(schema: Schema.Codec<A, unknown>): Read<A> => ({ service, path: queuePath, schema })

const queueCall = (name: string, ids: ReadonlyArray<string>, more = ""): CallRequest => ({
  service,
  method: "POST",
  path: api(`mode=queue&name=${name}&value=${jobs(ids)}${more}`)
})

/** What it didn't do, it answers 200 to all the same: `"status": false`. */
const refusal = (body: string) => /"status"\s*:\s*false/.test(body) ? say("sabnzbd.refused") : undefined

/**
 * SABnzbd, through its API (`/api`, the question in `mode`, its key added by Quai Home): the one
 * download client on Usenet. A download is a job (`SABnzbd_nzo_…`), in its queue until it has all
 * of it, then in its history. It takes its jobs one at a time, so the queue's speed is one job's. It
 * seeds nothing and sends nothing: no finished torrents (no seed cleanup, no Free up space), no
 * ratio, no Not connectable alert, nothing sent in the Transfer readings, which it doesn't count for.
 */
export const sabnzbdClient = {
  service,
  follows: (downloadId) => /^sabnzbd_nzo_\w+$/i.test(downloadId),
  progressRead: (ids) => ({ service, path: api(`mode=queue&nzo_ids=${jobs(ids)}`), schema: ProgressOfQueue }),
  progressAfterRead: (ids) => ({
    service,
    path: api(`mode=history&nzo_ids=${jobs(ids)}`),
    schema: ProgressOfHistory
  }),
  transferRead: read(TransferOfQueue),
  versionRead: read(VersionOfQueue),
  torrentsRead: read(ListedOfQueue),
  notConnectable: {},
  pausing: {
    pause: (ids) => [queueCall("pause", ids)],
    resume: (ids) => [queueCall("resume", ids)],
    refusal
  },
  removal: { call: (ids) => queueCall("delete", ids, "&del_files=1"), refusal }
} satisfies DownloadClient
