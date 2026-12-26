import { say } from "@quai/api"
import { Option, Schema, SchemaGetter } from "effect"
import type { Read } from "../home/HomeReads.ts"
import {
  Connection,
  type DownloadClient,
  FinishedTorrent,
  ListedTorrent,
  pausedByHand,
  TorrentFile,
  TorrentProgress,
  Transfer,
  unknownEta
} from "./downloadClient.ts"
import { readAs, readJson } from "./Integration.ts"

const service = "transmission"

/** Transmission's one route: every question is a POST to it, its method and arguments in the body. */
export const rpcPath = "/transmission/rpc"

/**
 * An RPC answer's arguments. Transmission answers 200 whatever it thinks of the question: one it
 * refused (`result` says why, in its words) is an answer Quai can't read, as a non-2xx is elsewhere.
 */
const answer = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ result: Schema.Literal("success"), arguments: Schema.Struct(fields) })

const Result = Schema.Struct({ result: Schema.String })

/** A read of the RPC: `method`, with its `arguments`. */
const rpc = <A>(method: string, args: unknown, schema: Schema.Codec<A, unknown>): Read<A> => ({
  service,
  path: rpcPath,
  body: args === undefined ? { method } : { method, arguments: args },
  schema
})

/** Never written back to Transmission: Quai only reads these. */
const readOnly = SchemaGetter.forbidden<never, unknown>(() => "Transmission's answers are only read")

/** `torrent-get` asked for `fields`, each torrent read as `to`. */
const torrentsAs = <Fields extends Schema.Struct.Fields, To>(
  fields: Fields,
  to: Schema.Codec<ReadonlyArray<To>, unknown>,
  read: (torrents: ReadonlyArray<Schema.Struct<Fields>["Type"]>) => ReadonlyArray<To>
) => ({
  fields: Object.keys(fields),
  schema: answer({ torrents: Schema.Array(Schema.Struct(fields)) }).pipe(
    Schema.decodeTo(to as Schema.Codec<ReadonlyArray<To>, ReadonlyArray<To>>, {
      decode: SchemaGetter.transform((
        body: { readonly arguments: { readonly torrents: ReadonlyArray<Schema.Struct<Fields>["Type"]> } }
      ) => read(body.arguments.torrents)),
      encode: readOnly
    })
  ) as unknown as Schema.Codec<ReadonlyArray<To>, unknown>
})

const progress = torrentsAs(
  {
    hashString: Schema.String,
    /** 0 to 1. */
    percentDone: Schema.Number,
    /** Bytes per second. */
    rateDownload: Schema.Number,
    /** Seconds; -1: not available, -2: unknown. */
    eta: Schema.Number
  },
  Schema.Array(TorrentProgress),
  (torrents) =>
    torrents.map((torrent) => ({
      hash: torrent.hashString,
      progress: torrent.percentDone,
      dlspeed: torrent.rateDownload,
      eta: torrent.eta < 0 ? unknownEta : torrent.eta
    }))
)

/** What a finished torrent's status means, in the words the others are read with (`paused…`, `stopped…`: it doesn't seed). */
const stateOf = (torrent: { readonly status: number; readonly isFinished: boolean }) =>
  torrent.status !== 0 ? "seeding" : torrent.isFinished ? "stoppedFinished" : pausedByHand

/** "/downloads/radarr/" → "radarr": Transmission has no category, Radarr and Sonarr give each a folder. */
export const categoryOf = (downloadDir: string) => downloadDir.replace(/\/+$/, "").split("/").pop() ?? ""

const finished = torrentsAs(
  {
    hashString: Schema.String,
    name: Schema.String,
    percentDone: Schema.Number,
    /** -1 while nothing was downloaded to compare with. */
    uploadRatio: Schema.Number,
    secondsSeeding: Schema.Number,
    isPrivate: Schema.Boolean,
    /** 0: stopped; 5, 6: waiting to seed, seeding. */
    status: Schema.Number,
    /** Stopped by its own seed limits, not by hand. */
    isFinished: Schema.Boolean,
    /** Bytes of the files wanted. */
    sizeWhenDone: Schema.Number,
    downloadDir: Schema.String,
    addedDate: Schema.Number,
    doneDate: Schema.Number,
    labels: Schema.optional(Schema.Array(Schema.String)),
    trackers: Schema.Array(Schema.Struct({ announce: Schema.String })),
    downloadedEver: Schema.optional(Schema.Number),
    uploadedEver: Schema.optional(Schema.Number)
  },
  Schema.Array(FinishedTorrent),
  (torrents) =>
    // Transmission filters nothing itself: every torrent is read, the finished ones kept.
    torrents.filter((torrent) => torrent.percentDone >= 1).map((torrent) => ({
      hash: torrent.hashString,
      name: torrent.name,
      category: categoryOf(torrent.downloadDir),
      tags: (torrent.labels ?? []).join(","),
      progress: torrent.percentDone,
      ratio: Math.max(0, torrent.uploadRatio),
      seeding_time: torrent.secondsSeeding,
      private: torrent.isPrivate,
      state: stateOf(torrent),
      size: torrent.sizeWhenDone,
      save_path: torrent.downloadDir,
      added_on: torrent.addedDate,
      completion_on: torrent.doneDate,
      tracker: torrent.trackers[0]?.announce ?? "",
      ...(torrent.downloadedEver === undefined ? {} : { downloaded: torrent.downloadedEver }),
      ...(torrent.uploadedEver === undefined ? {} : { uploaded: torrent.uploadedEver })
    }))
)

const listed = torrentsAs(
  {
    hashString: Schema.String,
    name: Schema.String,
    percentDone: Schema.Number,
    /** 0: stopped; 1 to 4: checking, downloading or waiting to; 5, 6: waiting to seed, seeding. */
    status: Schema.Number,
    /** 3: it can't go on (its files are missing, the disk is full); 1, 2: its tracker's own trouble. */
    error: Schema.optional(Schema.Number),
    sizeWhenDone: Schema.Number,
    /** -1 while nothing was downloaded to compare with. */
    uploadRatio: Schema.Number,
    /** Bytes per second. */
    rateDownload: Schema.Number,
    rateUpload: Schema.Number,
    /** Seconds; -1: not available, -2: unknown. */
    eta: Schema.Number,
    addedDate: Schema.optional(Schema.Number),
    trackers: Schema.optional(Schema.Array(Schema.Struct({ announce: Schema.String })))
  },
  Schema.Array(ListedTorrent),
  (torrents) =>
    torrents.map((torrent) => ({
      hash: torrent.hashString,
      name: torrent.name,
      progress: torrent.percentDone,
      state: torrent.error === 3 ? "error" : torrent.status === 0 ? "stopped" : "started",
      size: torrent.sizeWhenDone,
      ratio: Math.max(0, torrent.uploadRatio),
      dlspeed: torrent.rateDownload,
      upspeed: torrent.rateUpload,
      eta: torrent.eta < 0 ? unknownEta : torrent.eta,
      ...(torrent.addedDate === undefined ? {} : { added_on: torrent.addedDate }),
      tracker: torrent.trackers?.[0]?.announce ?? ""
    }))
)

const files = torrentsAs(
  { files: Schema.Array(Schema.Struct({ name: Schema.String, length: Schema.Number })) },
  Schema.Array(TorrentFile),
  // A torrent Transmission no longer has is an empty answer: no file, as qBittorrent's 404 gives none.
  (torrents) => (torrents[0]?.files ?? []).map((file) => ({ name: file.name, size: file.length }))
)

const TransferOfStats = answer({
  downloadSpeed: Schema.Number,
  uploadSpeed: Schema.Number,
  /** What it took and sent over every session: it goes on counting after a restart. */
  "cumulative-stats": Schema.optional(Schema.Struct({ downloadedBytes: Schema.Number, uploadedBytes: Schema.Number }))
}).pipe(
  Schema.decodeTo(Transfer, {
    decode: SchemaGetter.transform((body) => {
      const counted = body.arguments["cumulative-stats"]
      return {
        dl_info_speed: body.arguments.downloadSpeed,
        up_info_speed: body.arguments.uploadSpeed,
        ...(counted === undefined ? {} : { dl_info_data: counted.downloadedBytes, up_info_data: counted.uploadedBytes })
      }
    }),
    encode: readOnly
  })
)

/** The port closed: what `port-test` says when no peer can come in. */
export const portClosed = "portClosed"

/** `port-is-open` is missing when its checker didn't answer Transmission: that says nothing. */
const ConnectionOfPortTest = answer({ "port-is-open": Schema.optional(Schema.Boolean) }).pipe(
  Schema.decodeTo(Connection, {
    decode: SchemaGetter.transform((body) => {
      const open = body.arguments["port-is-open"]
      return open === undefined ? {} : { status: open ? "connected" : portClosed }
    }),
    encode: readOnly
  })
)

/** Why Transmission refused what it answered 200 to, in its words. */
const refusal = (body: string) =>
  Option.match(readJson(Result, body), {
    onNone: () => say({ en: "Transmission's answer can't be read", fr: "La réponse de Transmission est illisible" }),
    // `result` is Transmission's own word for why not.
    onSome: ({ result }) =>
      result === "success" ? undefined : say({ en: `Transmission: ${result}`, fr: `Transmission\u00a0: ${result}` })
  })

/**
 * Transmission, through its RPC (the one of 3 and 4): a POST per question, answered 200 with
 * `result: "success"` or why not. Quai Home holds its session id and login. It has no category: a
 * torrent's is the last folder it downloads to, as Radarr, Sonarr and Cleanuparr take it; its labels
 * are its tags. Hashes are told apart whatever their case.
 */
export const transmissionClient = {
  service,
  progressRead: (hashes) => rpc("torrent-get", { ids: hashes, fields: progress.fields }, progress.schema),
  transferRead: rpc("session-stats", undefined, TransferOfStats),
  versionRead: {
    ...rpc(
      "session-get",
      { fields: ["version"] },
      readAs(answer({ version: Schema.String }), Schema.String, (body) => body.arguments.version)
    ),
    tolerated: true
  },
  torrentsRead: rpc("torrent-get", { fields: listed.fields }, listed.schema),
  seeding: {
    finishedRead: rpc("torrent-get", { fields: finished.fields }, finished.schema),
    filesRead: (hash) => rpc("torrent-get", { ids: [hash], fields: files.fields }, files.schema)
  },
  // Transmission has its port tested from outside (its own checker's site): asked every 5 minutes, not every one.
  connection: { read: rpc("port-test", undefined, ConnectionOfPortTest), everySeconds: 300 },
  notConnectable: {
    [portClosed]: {
      detail: say({
        en: "Its port is closed: peers can't reach it, so it hardly seeds. Check the port forwarded to it.",
        fr: "Son port est fermé\u00a0: les pairs ne peuvent pas le joindre, donc il ne fait presque pas de seed. " +
          "Vérifiez le port redirigé vers lui."
      })
    }
  },
  pausing: {
    pause: (hashes) => [{
      service,
      method: "POST",
      path: rpcPath,
      body: { method: "torrent-stop", arguments: { ids: hashes } }
    }],
    resume: (hashes) => [{
      service,
      method: "POST",
      path: rpcPath,
      body: { method: "torrent-start", arguments: { ids: hashes } }
    }],
    refusal
  },
  removal: {
    call: (hashes) => ({
      service,
      method: "POST",
      path: rpcPath,
      body: { method: "torrent-remove", arguments: { ids: hashes, "delete-local-data": true } }
    }),
    refusal
  }
} satisfies DownloadClient
