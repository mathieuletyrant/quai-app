import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { DownloadClientService, ServiceInstance } from "./Service.ts"

/** What the download clients take and send now, in bytes per second. */
export const TransferSpeeds = Schema.Struct({
  down: Schema.Finite,
  up: Schema.Finite
}).annotate({ identifier: "TransferSpeeds" })
export type TransferSpeeds = typeof TransferSpeeds.Type

/** How many torrents the download clients have, by what each does now: Transfers' own filters. */
export const TorrentCounts = Schema.Struct({
  downloading: Schema.Finite,
  seeding: Schema.Finite,
  /** Paused, or in error. */
  stopped: Schema.Finite
}).annotate({ identifier: "TorrentCounts" })
export type TorrentCounts = typeof TorrentCounts.Type

/** One hour of the **Transfer readings** (GLOSSARY): what the download clients sent and took in it. */
export const TransferHour = Schema.Struct({
  /** Epoch milliseconds the hour starts. */
  at: Schema.Finite,
  /** Bytes sent to peers. */
  uploadedBytes: Schema.Finite,
  /** Bytes taken from peers. */
  downloadedBytes: Schema.Finite
}).annotate({ identifier: "TransferHour" })
export type TransferHour = typeof TransferHour.Type

/**
 * The Home's Transfers tile (GLOSSARY): the speeds of the home's download clients, read now, and
 * how many torrents they have. With neither speeds nor a client that didn't answer, the home has no
 * download client: no tile.
 */
export const Transfers = Schema.Struct({
  /** Those of every download client that answered, added up. Absent when none did. */
  speeds: Schema.optionalKey(TransferSpeeds),
  /** The torrents of every download client that listed them, counted together. Absent when none did. */
  counts: Schema.optionalKey(TorrentCounts),
  /**
   * GLOSSARY: Transfer readings. The last 24 hours, oldest first, this hour last; an hour nothing
   * was kept for is at zero. Absent while none of them was kept.
   */
  hours: Schema.optionalKey(Schema.Array(TransferHour)),
  /** The download clients Quai Home reaches that didn't answer. */
  notAnswering: Schema.Array(DownloadClientService),
  /** The names of those that didn't answer, when one of them is an instance with its own (GLOSSARY: Instance). */
  notAnsweringNames: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "Transfers" })
export type Transfers = typeof Transfers.Type

/** What a torrent does now, as Transfers says it. Queued, checked or stalled, it is still downloading or seeding. */
export const TorrentState = Schema.Literals(["downloading", "seeding", "paused", "error"]).annotate({
  identifier: "TorrentState"
})
export type TorrentState = typeof TorrentState.Type

/** A Usenet job waiting to download, or the work its client does after downloading. */
export const JobStage = Schema.Literals([
  "queued",
  "waiting",
  "verifying",
  "repairing",
  "unpacking",
  "moving",
  "runningScript",
  "processing"
]).annotate({ identifier: "JobStage" })
export type JobStage = typeof JobStage.Type

/** A torrent of a download client, finished or not, as Transfers lists it. */
export const Torrent = Schema.Struct({
  /** Lowercase: the download id of a **Download**, the hash of a title's torrent. */
  hash: Schema.String,
  /** As the download client names it: the release. */
  name: Schema.String,
  /** The download client that has it. */
  client: DownloadClientService,
  /** Which of the home's instances of that client, a first unnamed too. Absent from a Quai Home older than them. */
  instance: Schema.optionalKey(ServiceInstance),
  state: TorrentState,
  /** 0 to 1. */
  progress: Schema.Finite,
  /** Bytes of the files it holds. */
  sizeBytes: Schema.Finite,
  /** What it takes and sends now, in bytes per second. */
  down: Schema.Finite,
  up: Schema.Finite,
  /** Seconds left to download; absent once it has everything, and while the client can't tell. */
  remainingSeconds: Schema.optionalKey(Schema.Finite),
  ratio: Schema.Finite,
  /** The host of the tracker it announces to ("c411.org"); absent while no tracker works for it. */
  tracker: Schema.optionalKey(Schema.String),
  /** Epoch seconds it was added to the client; absent when the client doesn't say. */
  addedAt: Schema.optionalKey(Schema.Finite),
  /** Its client takes a torrent out with its files (not rTorrent): Remove is offered. */
  removable: Schema.Boolean,
  /** A job waiting to download or being processed. Absent on torrents. */
  jobStage: Schema.optionalKey(JobStage),
  /** Fraction of this stage alone, only when the client reports it. */
  stageProgress: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "Torrent" })
export type Torrent = typeof Torrent.Type

/** Transfers' list (GLOSSARY): every torrent of the home's download clients, read now. */
export const Torrents = Schema.Struct({
  /** In each client's own order, the clients one after the other: the app sorts them. */
  torrents: Schema.Array(Torrent),
  /** The download clients that didn't answer: their torrents are missing. */
  unavailable: Schema.Array(DownloadClientService),
  /** The names of those that didn't answer, when one of them is an instance with its own (GLOSSARY: Instance). */
  unavailableNames: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Clients whose queue answered but whose processing jobs could not be read. */
  processingUnavailable: Schema.optionalKey(Schema.Array(ServiceInstance))
}).annotate({ identifier: "Torrents" })
export type Torrents = typeof Torrents.Type

/** A finished Usenet job. The app gets a failure category without the client's log. */
export const PastJob = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sizeBytes: Schema.optionalKey(Schema.Finite),
  /** Epoch seconds, when the client recorded them. */
  finishedAt: Schema.optionalKey(Schema.Finite),
  failure: Schema.optionalKey(Schema.Literals(["repair", "unpack", "move", "script", "space", "download", "unknown"]))
}).annotate({ identifier: "PastJob" })
export type PastJob = typeof PastJob.Type

/** Job history by instance. An empty list and a silent client are different answers. */
export const JobHistory = Schema.Struct({
  clients: Schema.Array(Schema.Struct({
    instance: ServiceInstance,
    jobs: Schema.optionalKey(Schema.Array(PastJob))
  }))
}).annotate({ identifier: "JobHistory" })
export type JobHistory = typeof JobHistory.Type

/** One torrent, in the download client that has it: what Pause, Resume and Remove are asked of. */
export const TorrentRef = Schema.Struct({
  client: DownloadClientService,
  /** The id of the instance that has it (`Torrent.instance`); absent, the client's first. */
  instance: Schema.optionalKey(Schema.String),
  hash: Schema.String
}).annotate({ identifier: "TorrentRef" })
export type TorrentRef = typeof TorrentRef.Type

/** What Transfers asks of a torrent: pause it, resume it, or remove it from its client with its files. */
export const TorrentAction = Schema.Literals(["pause", "resume", "remove"]).annotate({ identifier: "TorrentAction" })
export type TorrentAction = typeof TorrentAction.Type

/** The download client didn't do what was asked of a torrent, or wasn't reached: the message says why. */
export class TorrentActionFailed extends Schema.TaggedError<TorrentActionFailed>()("TorrentActionFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/**
 * The app's Transfers tile and the screen it opens, both followed: asked every few seconds while
 * the one or the other is shown.
 */
export class TransfersGroup extends HttpApiGroup.make("transfers")
  .add(
    HttpApiEndpoint.get("transfers", "/transfers", { success: Transfers })
      .annotate(OpenApi.Identifier, "getTransfers")
  )
  .add(
    HttpApiEndpoint.get("torrents", "/transfers/torrents", { success: Torrents })
      .annotate(OpenApi.Identifier, "listTorrents")
  )
  .add(
    HttpApiEndpoint.get("jobHistory", "/transfers/history", { success: JobHistory })
      .annotate(OpenApi.Identifier, "getJobHistory")
  )
  .add(
    HttpApiEndpoint.post("act", "/transfers/torrents/:action", {
      params: { action: TorrentAction },
      payload: TorrentRef,
      // Not found: a torrent its client no longer has.
      error: [TorrentActionFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "actOnTorrent")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
