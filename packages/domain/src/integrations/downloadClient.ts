import { type DownloadClientService, JobStage, type PastJob, type TorrentState } from "@quai/api"
import { Schema } from "effect"
import type { FlowEvent } from "../flows/Events.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"

/** Maximum finished jobs per client in Transfers. */
export const jobHistoryLimit = 250

/** A job for History. A failed fetch can have a URL for a name, with the indexer's key in it. */
export const pastJob = ({ id, name, sizeBytes, finishedAt, failure }: {
  readonly id: string
  readonly name: string | null | undefined
  readonly sizeBytes: number | null | undefined
  readonly finishedAt: number | null | undefined
  readonly failure: PastJob["failure"]
}): ReadonlyArray<PastJob> => {
  if (!name?.trim() || /https?:\/\//i.test(name)) return []
  return [{
    id,
    name,
    ...(sizeBytes != null && Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 ? { sizeBytes } : {}),
    ...(finishedAt != null && finishedAt > 0 && Number.isSafeInteger(finishedAt * 1000) ? { finishedAt } : {}),
    ...(failure === undefined ? {} : { failure })
  }]
}

/** A download's progress, as the Download flow shows it. */
export const TorrentProgress = Schema.Struct({
  /** Its download id (GLOSSARY: download): a torrent's hash, a Usenet job's id. */
  hash: Schema.String,
  /** 0 to 1. */
  progress: Schema.Number,
  /** Bytes per second. */
  dlspeed: Schema.Number,
  /** Seconds left; `unknownEta` or more, or negative, when the client can't tell. */
  eta: Schema.Number
})
export type TorrentProgress = typeof TorrentProgress.Type

/** A finished torrent's `state` when it was paused by hand before its seed limits: Cleanuparr's download cleaner leaves it alone. */
export const pausedByHand = "pausedByHand"

/** A torrent's info hash: the download id of what a torrent client takes. */
export const isTorrentHash = (downloadId: string) => /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(downloadId)

/** An ETA the client can't tell: qBittorrent's own "unknown" (100 days), which every client's is read as. */
export const unknownEta = 8_640_000

/** The time left for `left` bytes at `speed` bytes per second; `unknownEta` when nothing comes down, or nothing is left. */
export const etaAt = (left: number, speed: number) => speed > 0 && left > 0 ? Math.round(left / speed) : unknownEta

/** How far a download of `size` is with `left` still to take, 0 to 1; 0 while its size isn't known. */
export const progressOfSizes = (size: number, left: number) =>
  size > 0 ? Math.min(1, Math.max(0, (size - left) / size)) : 0

/**
 * A finished torrent, as Upcoming and Free up space read it: what Cleanuparr's download cleaner
 * looks at, and its size. Named as qBittorrent names them; another client's are read into them.
 */
export const FinishedTorrent = Schema.Struct({
  hash: Schema.String,
  name: Schema.String,
  /** Transmission has none: the last folder of where it downloads to, as Radarr, Sonarr and Cleanuparr take it. */
  category: Schema.optional(Schema.String),
  /** Separated by commas (Transmission's labels). */
  tags: Schema.optional(Schema.String),
  progress: Schema.Number,
  ratio: Schema.Number,
  /** Its seed time (GLOSSARY): seconds, its pauses left out. */
  seeding_time: Schema.Number,
  /** From a private tracker; qBittorrent says it since 5. */
  private: Schema.optional(Schema.NullOr(Schema.Boolean)),
  /** As the client says it; `paused…` or `stopped…` when it doesn't seed. */
  state: Schema.String,
  /** Bytes of the files it holds (those selected). */
  size: Schema.Number,
  /** The folder its files are under, as the client sees the disk: each file's name is relative to it. */
  save_path: Schema.optional(Schema.String),
  /** Epoch seconds it was added. */
  added_on: Schema.optional(Schema.Number),
  /** Epoch seconds it finished downloading; 0 or less while it hasn't. */
  completion_on: Schema.optional(Schema.Number),
  /** The first tracker that works for it (its announce URL); empty when none does. */
  tracker: Schema.optional(Schema.String),
  /**
   * Bytes it downloaded from peers, as its tracker counts them against the ratio: next to none for
   * a cross-seed, whose files were on the disk already. Absent when the client doesn't say.
   */
  downloaded: Schema.optional(Schema.Number),
  /** Bytes it sent to peers, every session counted. Absent when the client doesn't say. */
  uploaded: Schema.optional(Schema.Number)
})
export type FinishedTorrent = typeof FinishedTorrent.Type

/**
 * A torrent as Transfers lists it, finished or not: what it does now. Named as qBittorrent names
 * them; another client's are read into them.
 */
export const ListedTorrent = Schema.Struct({
  hash: Schema.String,
  name: Schema.String,
  /** 0 to 1. */
  progress: Schema.Number,
  /**
   * As the client says it; `paused…` or `stopped…` when it neither downloads nor seeds, `error` or
   * `missingFiles` when it can't (`torrentStateOf`).
   */
  state: Schema.String,
  /** Bytes of the files it holds (those selected). */
  size: Schema.Number,
  ratio: Schema.Number,
  /** Bytes per second. */
  dlspeed: Schema.Number,
  upspeed: Schema.Number,
  /** Seconds left; `unknownEta` or more, or negative, when the client can't tell. */
  eta: Schema.Number,
  /** Epoch seconds it was added. */
  added_on: Schema.optional(Schema.Number),
  /** The first tracker that works for it (its announce URL); empty when none does. */
  tracker: Schema.optional(Schema.String),
  jobStage: Schema.optional(JobStage),
  stageProgress: Schema.optional(Schema.Finite)
})
export type ListedTorrent = typeof ListedTorrent.Type

/**
 * What a torrent does now, from the state its client says and how far it is: stopped by hand or by
 * its limits, unable to go on, else seeding once it has all its files and downloading until then
 * (queued, checked or stalled, it is still one or the other).
 */
export const torrentStateOf = (torrent: Pick<ListedTorrent, "state" | "progress">): TorrentState =>
  /^(error|missingFiles)$/.test(torrent.state)
    ? "error"
    : /^(paused|stopped)/i.test(torrent.state)
    ? "paused"
    : torrent.progress >= 1
    ? "seeding"
    : "downloading"

/**
 * A Usenet client's job as Transfers lists it: downloading or paused. Never seeding, even all taken
 * (the client still repairs or unpacks it); Usenet sends nothing back, so no ratio and no upload.
 */
export const listedJob = (
  job: Pick<ListedTorrent, "hash" | "name" | "progress" | "size" | "dlspeed" | "eta" | "added_on"> & {
    readonly paused: boolean
    readonly jobStage?: JobStage | undefined
    readonly stageProgress?: number | undefined
  }
): ListedTorrent => {
  const { paused, ...listed } = job
  return {
    ...listed,
    progress: Math.min(0.999, job.progress),
    state: paused ? "paused" : "downloading",
    ratio: 0,
    upspeed: 0
  }
}

/** A Usenet client's job it is done with, in its history: all of it taken. */
export const finishedJob = (hash: string): TorrentProgress => ({ hash, progress: 1, dlspeed: 0, eta: unknownEta })

export const TorrentFile = Schema.Struct({
  /** Its path under the torrent's folder. */
  name: Schema.String,
  /** Bytes. */
  size: Schema.Number
})
export type TorrentFile = typeof TorrentFile.Type

/** The client's speeds now, for the Home's Transfers tile. */
export const Transfer = Schema.Struct({
  /** Bytes per second. */
  dl_info_speed: Schema.Number,
  up_info_speed: Schema.Number,
  /**
   * Bytes it took and sent since it counts them: since it started (qBittorrent, Deluge, rTorrent) or
   * ever (Transmission). Only what was added between two reads is used (GLOSSARY: Transfer
   * readings). Absent when its answer doesn't say.
   */
  dl_info_data: Schema.optional(Schema.Number),
  up_info_data: Schema.optional(Schema.Number),
  /** With the speeds when the client says it in the same answer (qBittorrent): `connected`, or why not. */
  connection_status: Schema.optional(Schema.String)
})
export type Transfer = typeof Transfer.Type

/**
 * Whether the other peers reach the client (GLOSSARY: not connectable): `connected`, the client's
 * own word for why not, or nothing when its answer doesn't say.
 */
export const Connection = Schema.Struct({ status: Schema.optional(Schema.String) })
export type Connection = typeof Connection.Type

/** The port a client listens on for the other peers. */
export const ListenPort = Schema.Struct({ port: Schema.Number })
export type ListenPort = typeof ListenPort.Type

/** A way a client isn't connectable, in the app's words. */
export interface NotConnectableWords {
  /** The alert's text. */
  readonly detail: string
}

/**
 * A download client (GLOSSARY): everything Quai reads of one and asks of it, each in the client's
 * own API, answered in the same words. Adding a client is writing this for it and listing it in
 * `downloadClients.ts`; the flows, the alerts, Upcoming and Free up space follow. What a client
 * can't say or do is left out, and what needs it does without: rTorrent deletes no file (no Free up
 * space) and doesn't tell whether peers reach it (no Not connectable); SABnzbd and NZBGet, on Usenet,
 * seed nothing (no seed cleanup, no Free up space, no Not connectable).
 */
export interface DownloadClient {
  readonly service: DownloadClientService
  /**
   * Whether a download of this id (lowercase, as Radarr and Sonarr gave it) can be one of its own: a
   * torrent's hash for a torrent client, a job's id for SABnzbd or NZBGet. A client is only asked about those.
   */
  readonly follows: (downloadId: string) => boolean
  /**
   * The progress of the downloads of these ids (lowercase, as Radarr and Sonarr gave them); one the
   * client no longer has is left out.
   */
  readonly progressRead: (ids: ReadonlyArray<string>) => Read<ReadonlyArray<TorrentProgress>>
  /**
   * For a client that takes a download off the list `progressRead` asks once it has all of it
   * (SABnzbd's queue, NZBGet's, then their history): where it is then,
   * asked along with it. A download is gone from such a client once neither has it.
   */
  readonly progressAfterRead?: (ids: ReadonlyArray<string>) => Read<ReadonlyArray<TorrentProgress>>
  readonly transferRead: Read<Transfer>
  /** Its version, as it says it: "v5.1.2", "4.0.6 (38c164933e)". */
  readonly versionRead: Read<string>
  /** Every torrent it has, finished or not, with its speeds: what Transfers lists. */
  readonly torrentsRead: Read<ReadonlyArray<ListedTorrent>>
  /** For a client that moves jobs out of its queue to process them. */
  readonly processingRead?: Read<ReadonlyArray<ListedTorrent>>
  /** Read anew on opening History: a job may have left the queue since the last read. */
  readonly historyRead?: Read<ReadonlyArray<PastJob>>
  /** What it says of the torrents it finished, which it seeds; without it (Usenet), none is read of it. */
  readonly seeding?: {
    /** Every finished torrent. */
    readonly finishedRead: Read<ReadonlyArray<FinishedTorrent>>
    /** A torrent's files: what tells a cross-seed holding part of another's files. */
    readonly filesRead: (hash: string) => Read<ReadonlyArray<TorrentFile>>
  }
  /** Whether peers reach it, for a client that says it; without it, no Not connectable alert. */
  readonly connection?: {
    readonly read: Read<Connection>
    /** How often to ask: a client that tests its port from outside is asked less. */
    readonly everySeconds: number
  }
  /**
   * The port it listens on, for a client that says it: compared with the one the VPN forwards, it
   * says why peers can't reach it (`forwardedPortNote`).
   */
  readonly listenPortRead?: Read<ListenPort>
  /** The statuses that aren't `connected`, in words; another one is said as the client says it. */
  readonly notConnectable: Readonly<Record<string, NotConnectableWords>>
  /** Pausing torrents and resuming them, from Transfers; their hashes as the client listed them. */
  readonly pausing: {
    /** The calls that pause, tried in order until the client takes one: a client may have renamed its route. */
    readonly pause: (hashes: ReadonlyArray<string>) => ReadonlyArray<CallRequest>
    readonly resume: (hashes: ReadonlyArray<string>) => ReadonlyArray<CallRequest>
    /** Why the client refused a call it answered 2xx, in its words. */
    readonly refusal: (body: string) => string | undefined
  }
  /** Taking torrents out with their files, for a client that can; without it, no Free up space, no Remove in Transfers. */
  readonly removal?: {
    readonly call: (hashes: ReadonlyArray<string>) => CallRequest
    /** Why the client refused a call it answered 2xx, in its words (Transmission answers 200 to everything). */
    readonly refusal: (body: string) => string | undefined
  }
}

export const progressEvent = (torrent: TorrentProgress): FlowEvent => ({
  type: "download.progress",
  downloadId: torrent.hash.toLowerCase(),
  values: {
    progress: torrent.progress,
    bytesPerSecond: torrent.dlspeed,
    ...(torrent.eta >= unknownEta || torrent.eta < 0 ? {} : { remainingSeconds: torrent.eta })
  }
})
