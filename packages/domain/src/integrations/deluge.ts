import { say } from "@quai/api"
import { Option, Schema } from "effect"
import type { Read } from "../home/HomeReads.ts"
import {
  type DownloadClient,
  FinishedTorrent,
  ListedTorrent,
  TorrentFile,
  TorrentProgress,
  Transfer,
  unknownEta
} from "./downloadClient.ts"
import { readAs } from "./Integration.ts"
import { readJson } from "./Integration.ts"

const service = "deluge"

/** Deluge's Web UI: every question is a POST of JSON-RPC to it. */
export const rpcPath = "/json"

/** A JSON-RPC answer. Deluge answers 200 whatever it thinks: an `error` is an answer Quai can't read. */
const answer = <A>(result: Schema.Codec<A, unknown>) => Schema.Struct({ error: Schema.Null, result })

/** The body of a call: `method` with its `params`. */
export const rpcBody = (method: string, params: ReadonlyArray<unknown>) => ({ method, params, id: 1 })

const rpc = <A>(method: string, params: ReadonlyArray<unknown>, schema: Schema.Codec<A, unknown>): Read<A> => ({
  service,
  path: rpcPath,
  body: rpcBody(method, params),
  schema
})

/** `core.get_torrents_status`: the torrents asked for, by hash, each with the `fields` asked. */
const torrentsAs = <Fields extends Schema.Struct.Fields, To>(
  fields: Fields,
  to: Schema.Codec<ReadonlyArray<To>, unknown>,
  read: (torrents: ReadonlyArray<readonly [string, Schema.Struct<Fields>["Type"]]>) => ReadonlyArray<To>
) => ({
  fields: Object.keys(fields),
  schema: readAs(
    answer(
      Schema.Record(Schema.String, Schema.Struct(fields)) as unknown as Schema.Codec<unknown, unknown>
    ) as Schema.Codec<
      { readonly result: Readonly<Record<string, Schema.Struct<Fields>["Type"]>> },
      unknown
    >,
    to,
    (body) => read(Object.entries(body.result))
  )
})

const progress = torrentsAs(
  {
    /** 0 to 100. */
    progress: Schema.Number,
    /** Bytes per second. */
    download_payload_rate: Schema.Number,
    /** Seconds; 0 while it can't tell. */
    eta: Schema.Number
  },
  Schema.Array(TorrentProgress),
  (torrents) =>
    torrents.map(([hash, torrent]) => ({
      hash,
      progress: torrent.progress / 100,
      dlspeed: torrent.download_payload_rate,
      eta: torrent.eta <= 0 ? unknownEta : torrent.eta
    }))
)

const finished = torrentsAs(
  {
    name: Schema.String,
    progress: Schema.Number,
    /** -1 while nothing was downloaded to compare with. */
    ratio: Schema.Number,
    seeding_time: Schema.Number,
    private: Schema.Boolean,
    /** `Seeding`, `Paused`, `Queued`… */
    state: Schema.String,
    is_finished: Schema.Boolean,
    /** Bytes of the files wanted. */
    total_wanted: Schema.Number,
    /** Where its files are now (its completed folder, once moved there). */
    download_location: Schema.String,
    time_added: Schema.Number,
    completed_time: Schema.Number,
    /** The Label plugin's; left out when it isn't enabled. */
    label: Schema.optional(Schema.String),
    trackers: Schema.Array(Schema.Struct({ url: Schema.String })),
    all_time_download: Schema.optional(Schema.Number),
    total_uploaded: Schema.optional(Schema.Number)
  },
  Schema.Array(FinishedTorrent),
  (torrents) =>
    // Deluge filters nothing itself here: every torrent is read, the finished ones kept.
    torrents.filter(([, torrent]) => torrent.is_finished).map(([hash, torrent]) => ({
      hash,
      name: torrent.name,
      category: torrent.label ?? "",
      progress: torrent.progress / 100,
      ratio: Math.max(0, torrent.ratio),
      seeding_time: torrent.seeding_time,
      private: torrent.private,
      state: torrent.state,
      size: torrent.total_wanted,
      save_path: torrent.download_location,
      added_on: torrent.time_added,
      completion_on: torrent.completed_time,
      tracker: torrent.trackers[0]?.url ?? "",
      ...(torrent.all_time_download === undefined ? {} : { downloaded: torrent.all_time_download }),
      ...(torrent.total_uploaded === undefined ? {} : { uploaded: torrent.total_uploaded })
    }))
)

const listed = torrentsAs(
  {
    name: Schema.String,
    /** 0 to 100. */
    progress: Schema.Number,
    /** `Downloading`, `Seeding`, `Paused`, `Queued`, `Checking`, `Error`… */
    state: Schema.String,
    /** Bytes of the files wanted. */
    total_wanted: Schema.Number,
    /** -1 while nothing was downloaded to compare with. */
    ratio: Schema.Number,
    /** Bytes per second. */
    download_payload_rate: Schema.Number,
    upload_payload_rate: Schema.Number,
    /** Seconds; 0 while it can't tell. */
    eta: Schema.Number,
    time_added: Schema.optional(Schema.Number),
    trackers: Schema.optional(Schema.Array(Schema.Struct({ url: Schema.String })))
  },
  Schema.Array(ListedTorrent),
  (torrents) =>
    torrents.map(([hash, torrent]) => ({
      hash,
      name: torrent.name,
      progress: torrent.progress / 100,
      // `Paused` and `Error` as the others say them.
      state: torrent.state.toLowerCase(),
      size: torrent.total_wanted,
      ratio: Math.max(0, torrent.ratio),
      dlspeed: torrent.download_payload_rate,
      upspeed: torrent.upload_payload_rate,
      eta: torrent.eta <= 0 ? unknownEta : torrent.eta,
      ...(torrent.time_added === undefined ? {} : { added_on: torrent.time_added }),
      tracker: torrent.trackers?.[0]?.url ?? ""
    }))
)

/** `core.get_torrent_status`; a torrent Deluge no longer has is an empty answer: no file. */
const Files = readAs(
  answer(
    Schema.Struct({ files: Schema.optional(Schema.Array(Schema.Struct({ path: Schema.String, size: Schema.Number }))) })
  ),
  Schema.Array(TorrentFile),
  (body) => (body.result.files ?? []).map((file) => ({ name: file.path, size: file.size }))
)

/** No peer came in since it started: what libtorrent says of its listening port. */
export const noIncoming = "noIncoming"

const sessionFields = [
  "payload_download_rate",
  "payload_upload_rate",
  "has_incoming_connections",
  "total_payload_download",
  "total_payload_upload"
]

const TransferOfSession = readAs(
  answer(Schema.Struct({
    payload_download_rate: Schema.Number,
    payload_upload_rate: Schema.Number,
    /** 1 once a peer came in; left out by an older daemon. */
    has_incoming_connections: Schema.optional(Schema.Number),
    /** Bytes of the torrents' data since the daemon started; left out by one that doesn't count them. */
    total_payload_download: Schema.optional(Schema.Number),
    total_payload_upload: Schema.optional(Schema.Number)
  })),
  Transfer,
  ({ result }) => ({
    dl_info_speed: result.payload_download_rate,
    up_info_speed: result.payload_upload_rate,
    ...(result.total_payload_download === undefined ? {} : { dl_info_data: result.total_payload_download }),
    ...(result.total_payload_upload === undefined ? {} : { up_info_data: result.total_payload_upload }),
    ...(result.has_incoming_connections === undefined
      ? {}
      : { connection_status: result.has_incoming_connections === 0 ? noIncoming : "connected" })
  })
)

const ConnectionOfSession = readAs(TransferOfSession, Schema.Struct({ status: Schema.optional(Schema.String) }), (
  transfer
) => ({ status: transfer.connection_status }))

/** `core.remove_torrents`: the torrents it couldn't take out, each with why. */
const Removed = answer(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))

/** Any answer, read for its `error` alone: what Deluge says of a call it didn't take. */
const Refused = Schema.Struct({
  error: Schema.NullOr(Schema.Struct({ message: Schema.optional(Schema.String) }))
})

const unreadable = say({ en: "Deluge's answer can't be read", fr: "La réponse de Deluge est illisible" })

const refused = say({ en: "refused", fr: "refusé" })

/** "Deluge: Torrent ID does not exist.": why it refused, in its own words after its name. */
const saidByDeluge = (why: string) => say({ en: `Deluge: ${why}`, fr: `Deluge\u00a0: ${why}` })

const sessionRead = rpc("core.get_session_status", [sessionFields], TransferOfSession)

/**
 * Deluge (2.x), through its Web UI's JSON-RPC: a POST per question, answered 200 with a `result` or
 * an `error`. Quai Home logs in to the Web UI with its password, and has it connect to its daemon.
 * A torrent's category is its label (the Label plugin, as Radarr, Sonarr and Cleanuparr use it);
 * it has no tag. Hashes are lowercase.
 */
export const delugeClient = {
  service,
  progressRead: (hashes) => rpc("core.get_torrents_status", [{ id: hashes }, progress.fields], progress.schema),
  transferRead: sessionRead,
  versionRead: {
    ...rpc("daemon.get_version", [], readAs(answer(Schema.String), Schema.String, (body) => body.result)),
    tolerated: true
  },
  torrentsRead: rpc("core.get_torrents_status", [{}, listed.fields], listed.schema),
  seeding: {
    finishedRead: rpc("core.get_torrents_status", [{}, finished.fields], finished.schema),
    filesRead: (hash) => rpc("core.get_torrent_status", [hash, ["files"]], Files)
  },
  // Its session says it with its speeds, from what it sees itself: every minute costs nothing.
  connection: { read: rpc("core.get_session_status", [sessionFields], ConnectionOfSession), everySeconds: 60 },
  notConnectable: {
    [noIncoming]: {
      detail: say({
        en: "No peer reaches it, so it hardly seeds. Check the port forwarded to it.",
        fr: "Aucun pair ne l'atteint, il est donc à peine en seed. Vérifiez le port qui lui est redirigé."
      })
    }
  },
  pausing: {
    pause: (hashes) => [{ service, method: "POST", path: rpcPath, body: rpcBody("core.pause_torrents", [hashes]) }],
    resume: (hashes) => [{ service, method: "POST", path: rpcPath, body: rpcBody("core.resume_torrents", [hashes]) }],
    refusal: (body) =>
      Option.match(readJson(Refused, body), {
        onNone: () => unreadable,
        onSome: ({ error }) => error === null ? undefined : saidByDeluge(error.message ?? refused)
      })
  },
  removal: {
    call: (hashes) => ({
      service,
      method: "POST",
      path: rpcPath,
      body: rpcBody("core.remove_torrents", [hashes, true])
    }),
    refusal: (body) =>
      Option.match(readJson(Removed, body), {
        onNone: () => unreadable,
        onSome: ({ result }) => result.length === 0 ? undefined : saidByDeluge(result[0]![1])
      })
  }
} satisfies DownloadClient
