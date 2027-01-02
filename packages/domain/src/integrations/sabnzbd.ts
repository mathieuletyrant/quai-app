import { type JobStage, say } from "@quai/api"
import { Option, Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import {
  type DownloadClient,
  finishedJob,
  listedJob,
  ListedTorrent,
  progressOfSizes,
  TorrentProgress,
  Transfer,
  unknownEta
} from "./downloadClient.ts"
import { readAs, readJson } from "./Integration.ts"

const service = "sabnzbd"

/** Its API: one path, the question in `mode`. Quai Home adds the key. */
const api = (query: string) => `/api?${query}&output=json`

/** A job waiting or downloading. Its numbers come as text. */
const Slot = Schema.Struct({
  nzo_id: Schema.String,
  filename: Schema.String,
  priority: Schema.optional(Schema.Unknown),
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
    /** The whole queue paused: no job downloads, whatever each says of itself. */
    paused: Schema.optional(Schema.Boolean),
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

/** Paused itself, or with the whole queue: a job resumed alone stays paused while the queue is. */
const pausedIn = (queue: Queue["queue"]) => (slot: Slot) => queue.paused === true || slot.status === "Paused"

/**
 * The job that takes the queue's speed: SABnzbd downloads one at a time, the first that isn't
 * paused. Of the jobs in an answer, the first not paused that leads the queue or has started.
 */
const takingSpeed = (queue: Queue["queue"]): Slot | undefined =>
  queue.slots.find((slot) =>
    slot.status !== "Queued" && !pausedIn(queue)(slot) && (slot.index === 0 || Number(slot.mbleft) < Number(slot.mb))
  )

const speedOf = (queue: Queue["queue"]) => Math.round(Number(queue.kbpersec) * 1024) || 0

/** Each job of an answer: how far it is, what it takes in bytes per second, the time it has left. */
const going = (queue: Queue["queue"]) => {
  const active = takingSpeed(queue)
  const paused = pausedIn(queue)
  return (slot: Slot) => ({
    hash: slot.nzo_id,
    progress: progressOfSizes(Number(slot.mb), Number(slot.mbleft)),
    dlspeed: slot === active ? speedOf(queue) : 0,
    eta: paused(slot) ? unknownEta : secondsLeft(slot.timeleft),
    paused: paused(slot)
  })
}

const ProgressOfQueue = readAs(
  Queue,
  Schema.Array(TorrentProgress),
  ({ queue }) => queue.slots.map(going(queue)).map(({ paused: _paused, ...progress }) => progress)
)

// Force bypasses a paused queue. Repair belongs to SABnzbd.
const levels = [
  { name: "high", value: 1 },
  { name: "normal", value: 0 },
  { name: "low", value: -1 }
] as const

const ListedOfQueue = readAs(Queue, Schema.Array(ListedTorrent), ({ queue }) => {
  const progress = going(queue)
  const active = takingSpeed(queue)
  return queue.slots.map((slot) => {
    const job = progress(slot)
    const priority = typeof slot.priority === "string" ? slot.priority.toLowerCase() : undefined
    // SABnzbd also calls jobs waiting behind the first one "Downloading".
    const queued = !job.paused && (slot.status === "Queued" || (slot !== active && active !== undefined))
    return listedJob({
      ...job,
      // Changing a paused job's priority can resume it. A comma would name more than one job.
      jobPriority: !job.paused && (slot.status === "Downloading" || slot.status === "Queued") &&
          /^SABnzbd_nzo_\w+$/.test(slot.nzo_id)
        ? levels.find((level) => level.name === priority)?.name
        : undefined,
      ...(queued ? { jobStage: "queued" as const } : {}),
      name: slot.filename,
      size: Math.round(Number(slot.mb) * megabyte) || 0,
      ...(slot.time_added === undefined ? {} : { added_on: slot.time_added })
    })
  })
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

// "Queued" in history waits for processing. In the queue it waits to download.
const processingStages: Readonly<Record<string, JobStage>> = {
  Queued: "waiting",
  QuickCheck: "verifying",
  Verifying: "verifying",
  Repairing: "repairing",
  Fetching: "repairing",
  Extracting: "unpacking",
  Moving: "moving",
  Running: "runningScript"
}

const Processing = Schema.Struct({
  history: Schema.Struct({
    slots: Schema.Array(Schema.Struct({
      nzo_id: Schema.String,
      status: Schema.String,
      name: Schema.optional(Schema.String),
      bytes: Schema.optional(Schema.Number)
    }))
  })
})

const ProcessingOfHistory = readAs(
  Processing,
  Schema.Array(ListedTorrent),
  ({ history }) =>
    history.slots.flatMap((slot) => {
      if (!Object.hasOwn(processingStages, slot.status) || !slot.name) return []
      return [listedJob({
        hash: slot.nzo_id,
        name: slot.name,
        size: slot.bytes ?? 0,
        jobStage: processingStages[slot.status],
        paused: false,
        progress: 1,
        dlspeed: 0,
        eta: unknownEta
      })]
    })
)

/** The jobs it finished taking; one that failed is left out, as one it no longer has: Radarr and Sonarr grab another. */
const ProgressOfHistory = readAs(
  History,
  Schema.Array(TorrentProgress),
  ({ history }) => history.slots.filter((slot) => slot.status !== "Failed").map((slot) => finishedJob(slot.nzo_id))
)

/** A job's id in SABnzbd's own case, which it tells them apart by: Radarr's and Sonarr's come to Quai in lowercase. */
export const jobId = (downloadId: string) => downloadId.replace(/^sabnzbd_nzo_/i, "SABnzbd_nzo_")

const jobs = (ids: ReadonlyArray<string>) => encodeURIComponent(ids.map(jobId).join(","))

/** The whole queue: its jobs, its speed and its version, in one answer every read of them shares. */
const queuePath = api("mode=queue")

// One answer for the three reads, kept as long as the one that moves most.
const read = <A>(schema: Schema.Codec<A, unknown>): Read<A> => ({
  service,
  path: queuePath,
  schema,
  keptMs: movingAnswerKeptMs
})

const queueCall = (name: string, ids: ReadonlyArray<string>, more = ""): CallRequest => ({
  service,
  method: "POST",
  path: api(`mode=queue&name=${name}&value=${jobs(ids)}${more}`)
})

/** What it didn't do, it answers 200 to all the same: `"status": false`. */
const refusal = (body: string) => /"status"\s*:\s*false/.test(body) ? say("sabnzbd.refused") : undefined

/**
 * SABnzbd, through its API (`/api`, the question in `mode`, its key added by Quai Home): a download
 * client on Usenet, as NZBGet is. A download is a job (`SABnzbd_nzo_…`), in its queue until it has all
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
  processingRead: {
    service,
    path: api(`mode=history&status=${Object.keys(processingStages).join(",")}&limit=100`),
    schema: ProcessingOfHistory,
    // Home can read the queue before Transfers opens. Its next answer must not meet older history.
    keptMs: 0
  },
  notConnectable: {},
  priority: {
    levels,
    call: (hash, value) => queueCall("priority", [hash], `&value2=${value}`),
    // Position 0 is the front of the queue. A missing job returns -1, even on HTTP 200.
    accepted: (body) =>
      Option.exists(readJson(Schema.Struct({ position: Schema.Int }), body), ({ position }) => position >= 0)
  },
  pausing: {
    pause: (ids) => [queueCall("pause", ids)],
    resume: (ids) => [queueCall("resume", ids)],
    refusal
  },
  removal: { call: (ids) => queueCall("delete", ids, "&del_files=1"), refusal }
} satisfies DownloadClient
