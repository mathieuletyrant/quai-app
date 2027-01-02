import { type JobStage, say } from "@quai/api"
import { Option, Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import {
  type DownloadClient,
  etaAt,
  finishedJob,
  listedJob,
  ListedTorrent,
  progressOfSizes,
  TorrentProgress,
  Transfer
} from "./downloadClient.ts"
import { readAs, readJson } from "./Integration.ts"
import { jsonRpcBody, jsonRpcRead } from "./jsonRpc.ts"

const service = "nzbget"

/** Where NZBGet's JSON-RPC is served: one path, the question in the body. */
export const rpcPath = "/jsonrpc"

/** Its answer: the `result`, in an envelope. */
const answer = <A, I>(result: Schema.Codec<A, I>) => Schema.Struct({ result })

const read = jsonRpcRead(service, rpcPath)

/**
 * A question about the jobs followed. NZBGet lists every job whichever are asked for, so the question
 * and its answer would stay the same when another download is followed, and Quai Home sends an
 * answer only when it changes: the jobs followed go as the question's `id`, which NZBGet gives back.
 */
const readFor = <A>(
  ids: ReadonlyArray<string>,
  method: string,
  params: ReadonlyArray<unknown>,
  schema: Schema.Codec<A, unknown>
): Read<A> => ({ service, path: rpcPath, body: jsonRpcBody(method, params, ids.join(",")), schema })

/** What Radarr and Sonarr add to a job they send: its download id is the `*drone` one, not NZBGet's own. */
const Parameters = Schema.Array(Schema.Struct({ Name: Schema.String, Value: Schema.String }))

/** A size past 4 GB, in two halves of 32 bits. */
const bytes = (low: number, high: number) => high * 2 ** 32 + low

/** A job waiting, downloading, or being repaired and unpacked: NZBGet's "group". */
const Group = Schema.Struct({
  /** NZBGet's own id: what it pauses and deletes by. */
  NZBID: Schema.Number,
  NZBName: Schema.String,
  /** `PAUSED`, `QUEUED`, `DOWNLOADING`; then `PP_QUEUED`, `UNPACKING`… once it has all of it. */
  Status: Schema.String,
  MaxPriority: Schema.optional(Schema.Unknown),
  MinPriority: Schema.optional(Schema.Unknown),
  /** Per thousand, only meaningful during post-processing. */
  PostStageProgress: Schema.optional(Schema.Unknown),
  FileSizeLo: Schema.Number,
  FileSizeHi: Schema.Number,
  RemainingSizeLo: Schema.Number,
  RemainingSizeHi: Schema.Number,
  DownloadedSizeLo: Schema.Number,
  DownloadedSizeHi: Schema.Number,
  /** Seconds it has spent downloading. */
  DownloadTimeSec: Schema.Number,
  Parameters
})
type Group = typeof Group.Type

const Groups = answer(Schema.Array(Group))

/** The id Radarr or Sonarr gave a job, in lowercase; none for one added by hand. */
const droneOf = (job: { readonly Parameters: typeof Parameters.Type }) =>
  job.Parameters.find((parameter) => parameter.Name === "*drone")?.Value.toLowerCase()

/**
 * How far a job is, what it takes and the time it has left. NZBGet tells the speed of all its jobs
 * together, in another answer: a job's is what it took over the time it spent downloading, while
 * it downloads.
 */
const going = (job: Group) => {
  const size = bytes(job.FileSizeLo, job.FileSizeHi)
  const left = bytes(job.RemainingSizeLo, job.RemainingSizeHi)
  const speed = job.Status === "DOWNLOADING" && job.DownloadTimeSec > 0
    ? Math.round(bytes(job.DownloadedSizeLo, job.DownloadedSizeHi) / job.DownloadTimeSec)
    : 0
  return { size, progress: progressOfSizes(size, left), dlspeed: speed, eta: etaAt(left, speed) }
}

/** The jobs followed among the queue's, by the id Radarr or Sonarr gave each: NZBGet lists them all. */
const progressOf = (ids: ReadonlyArray<string>) =>
  readAs(Groups, Schema.Array(TorrentProgress), ({ result }) =>
    result.flatMap((job) => {
      const hash = droneOf(job)
      if (hash === undefined || !ids.includes(hash)) return []
      const { dlspeed, eta, progress } = going(job)
      return [{ hash, progress, dlspeed, eta }]
    }))

const stages: Readonly<Record<string, JobStage>> = {
  QUEUED: "queued",
  PP_QUEUED: "waiting",
  LOADING_PARS: "verifying",
  VERIFYING_SOURCES: "verifying",
  VERIFYING_REPAIRED: "verifying",
  REPAIRING: "repairing",
  RENAMING: "processing",
  POST_UNPACK_RENAMING: "processing",
  POST_DOWNLOAD_RENAMING: "processing",
  QS_QUEUED: "waiting",
  QS_EXECUTING: "runningScript",
  UNPACKING: "unpacking",
  MOVING: "moving",
  EXECUTING_SCRIPT: "runningScript"
}

// NZBGet accepts arbitrary numbers. Offer only the regular presets from its own queue menu.
const levels = [
  { name: "veryHigh", value: 100 },
  { name: "high", value: 50 },
  { name: "normal", value: 0 },
  { name: "low", value: -50 },
  { name: "veryLow", value: -100 }
] as const

const listedGroup = (job: Group) => {
  const jobStage = Object.hasOwn(stages, job.Status) ? stages[job.Status] : undefined
  const progress = job.PostStageProgress
  const measured = jobStage !== undefined && jobStage !== "queued" && jobStage !== "waiting"
    && typeof progress === "number" && progress > 0 && progress <= 1000
  return listedJob({
    hash: String(job.NZBID),
    jobPriority: ["DOWNLOADING", "QUEUED", "PAUSED"].includes(job.Status) &&
        Number.isSafeInteger(job.NZBID) && job.NZBID > 0 && job.MinPriority === job.MaxPriority
      ? levels.find((level) => level.value === job.MaxPriority)?.name
      : undefined,
    name: job.NZBName,
    paused: job.Status === "PAUSED",
    ...going(job),
    ...(jobStage === undefined ? {} : { jobStage }),
    ...(measured ? { stageProgress: progress / 1000 } : {})
  })
}

const ListedOfGroups = readAs(
  Groups,
  Schema.Array(ListedTorrent),
  ({ result }) => result.filter((job) => job.Status !== "PP_FINISHED").map(listedGroup)
)

/** A job NZBGet is done with: `SUCCESS/…`, `WARNING/…`, or `FAILURE/…` and `DELETED/…` for one it doesn't have. */
const History = answer(Schema.Array(Schema.Struct({ Status: Schema.String, Parameters })))

/** The jobs followed that it finished; one that failed or was deleted is left out: Radarr and Sonarr grab another. */
const finishedOf = (ids: ReadonlyArray<string>) =>
  readAs(History, Schema.Array(TorrentProgress), ({ result }) =>
    result.flatMap((job) => {
      const hash = droneOf(job)
      return hash === undefined || !ids.includes(hash) || /^(FAILURE|DELETED)/.test(job.Status)
        ? []
        : [finishedJob(hash)]
    }))

const Status = answer(Schema.Struct({
  /** Bytes per second, every job's. */
  DownloadRate: Schema.Number,
  /** Bytes taken since NZBGet started. */
  DownloadedSizeLo: Schema.Number,
  DownloadedSizeHi: Schema.Number
}))

const TransferOfStatus = readAs(Status, Transfer, ({ result }) => ({
  dl_info_speed: result.DownloadRate,
  up_info_speed: 0,
  dl_info_data: bytes(result.DownloadedSizeLo, result.DownloadedSizeHi),
  up_info_data: 0
}))

const VersionOfAnswer = readAs(answer(Schema.String), Schema.String, ({ result }) => result)

/** A command on these jobs of the queue, by NZBGet's own ids. */
const queueCall = (command: string, ids: ReadonlyArray<string>, parameter = ""): CallRequest => ({
  service,
  method: "POST",
  path: rpcPath,
  body: jsonRpcBody("editqueue", [command, parameter, ids.map(Number)])
})

/** What it didn't do, it answers 200 to all the same: a `result` of false, or an `error`. */
const refusal = (body: string) => /"(result"\s*:\s*false|error"\s*:)/.test(body) ? say("nzbget.refused") : undefined

/**
 * NZBGet, through its JSON-RPC (`/jsonrpc`, by POST, with its control login), a download client on
 * Usenet as SABnzbd is. A download is a job: in its queue while it downloads and while it repairs
 * and unpacks, then in its history. Radarr and Sonarr know it by an id of their own (`*drone`, among
 * the job's parameters), NZBGet by a number: a download is followed by the first, a job paused or
 * removed by the second. It lists every job whichever is asked for, so the ones followed are picked
 * in its answer. It seeds nothing and sends nothing: no finished torrents (no seed cleanup, no Free
 * up space), no ratio, no Not connectable alert.
 */
export const nzbgetClient = {
  service,
  follows: (downloadId) => /^[0-9a-f]{32}$/i.test(downloadId),
  progressRead: (ids) => readFor(ids, "listgroups", [0], progressOf(ids)),
  progressAfterRead: (ids) => readFor(ids, "history", [false], finishedOf(ids)),
  transferRead: { ...read("status", [], TransferOfStatus), keptMs: movingAnswerKeptMs },
  versionRead: read("version", [], VersionOfAnswer),
  torrentsRead: { ...read("listgroups", [0], ListedOfGroups), keptMs: movingAnswerKeptMs },
  notConnectable: {},
  priority: {
    levels,
    call: (hash, value) => queueCall("GroupSetPriority", [hash], String(value)),
    accepted: (body) => Option.isSome(readJson(answer(Schema.Literal(true)), body))
  },
  pausing: {
    pause: (ids) => [queueCall("GroupPause", ids)],
    resume: (ids) => [queueCall("GroupResume", ids)],
    refusal
  },
  // With what it downloaded of it, and without keeping it in its history.
  removal: { call: (ids) => queueCall("GroupFinalDelete", ids), refusal }
} satisfies DownloadClient
