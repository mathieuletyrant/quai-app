import { say } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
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
import { xmlRpcAnswer, xmlRpcCall, xmlRpcMulticall, type XmlRpcParam } from "./xmlRpc.ts"

const service = "rtorrent"

/** Where rTorrent's XML-RPC is served, by the web server in front of it, unless its address names another path. */
export const rpcPath = "/RPC2"

const read = <A>(body: string, schema: Schema.Codec<A, unknown>): Read<A> => ({
  service,
  path: rpcPath,
  body,
  parse: xmlRpcAnswer,
  schema
})

const call = <A>(method: string, params: ReadonlyArray<XmlRpcParam>, schema: Schema.Codec<A, unknown>) =>
  read(xmlRpcCall(method, params), schema)

const Scalar = Schema.Union([Schema.String, Schema.Number])
/** A multicall's rows: each a list of what was asked, in order. */
const Rows = Schema.Array(Schema.Array(Scalar))
/** `system.multicall`: each call's one value in a list, or a fault struct for one it refused. */
const Answers = Schema.Array(Schema.Union([Schema.Array(Scalar), Schema.Record(Schema.String, Schema.Unknown)]))

/** The first value of a `system.multicall` answer, as a number; undefined for a fault. */
const numberAt = (answers: typeof Answers.Type, index: number): number | undefined => {
  const answered = answers[index]
  return Array.isArray(answered) && typeof answered[0] === "number" ? answered[0] : undefined
}

/** What is asked of each torrent followed, in order. */
const progressFields = ["d.completed_bytes", "d.size_bytes", "d.down.rate"] as const

/** The torrents asked for, each by its three answers; one rTorrent no longer has (a fault) is left out. */
const progressOf = (hashes: ReadonlyArray<string>) =>
  readAs(Answers, Schema.Array(TorrentProgress), (answers) =>
    hashes.flatMap((hash, index) => {
      const [done, size, rate] = progressFields.map((_, field) =>
        numberAt(answers, index * progressFields.length + field)
      )
      if (done === undefined || size === undefined || rate === undefined) return []
      return [{
        hash,
        progress: size > 0 ? done / size : 0,
        dlspeed: rate,
        // rTorrent tells no ETA: what is left at the speed it goes.
        eta: rate > 0 ? Math.round((size - done) / rate) : unknownEta
      }]
    }))

/** What `d.multicall2` is asked of every torrent, in the order its rows are read. */
const finishedFields = [
  "d.hash=",
  "d.name=",
  "d.custom1=",
  "d.size_bytes=",
  "d.ratio=",
  "d.is_private=",
  "d.directory=",
  "d.complete=",
  "d.is_active=",
  "d.timestamp.finished=",
  "d.load_date=",
  // Its trackers' addresses, each followed by `#`.
  "cat=\"$t.multicall=d.hash=,t.url=,cat=#\"",
  // rTorrent's own clock, which its timestamps are read against.
  "system.time=",
  // Last, so a row read without them (an older answer) keeps every other value where it was.
  "d.down.total=",
  "d.up.total="
]

const Finished = readAs(Rows, Schema.Array(FinishedTorrent), (rows) =>
  rows.flatMap((row) => {
    const [
      hash,
      name,
      label,
      size,
      ratio,
      isPrivate,
      directory,
      complete,
      active,
      finishedAt,
      loadedAt,
      trackers,
      now,
      downloaded,
      uploaded
    ] = row
    if (complete !== 1) return []
    return [{
      hash: String(hash).toLowerCase(),
      name: String(name),
      // Its label (`custom1`), as Radarr, Sonarr and Cleanuparr use it.
      category: String(label),
      progress: 1,
      // Per mille.
      ratio: Number(ratio) / 1000,
      // rTorrent counts no seed time: the time since it finished, its pauses included, as Cleanuparr takes it.
      seeding_time: Math.max(0, Number(now) - Number(finishedAt)),
      private: isPrivate === 1,
      state: active === 1 ? "seeding" : "stopped",
      size: Number(size),
      // A torrent of several files: its own folder, its files' paths under it.
      save_path: String(directory),
      added_on: Number(loadedAt),
      completion_on: Number(finishedAt),
      tracker: String(trackers ?? "").split("#")[0] ?? "",
      ...(downloaded === undefined ? {} : { downloaded: Number(downloaded) }),
      ...(uploaded === undefined ? {} : { uploaded: Number(uploaded) })
    }]
  }))

/** What `d.multicall2` is asked of every torrent Transfers lists, in the order its rows are read. */
const listedFields = [
  "d.hash=",
  "d.name=",
  "d.size_bytes=",
  "d.completed_bytes=",
  "d.ratio=",
  "d.is_active=",
  "d.down.rate=",
  "d.up.rate=",
  "d.load_date=",
  "cat=\"$t.multicall=d.hash=,t.url=,cat=#\""
]

const Listed = readAs(Rows, Schema.Array(ListedTorrent), (rows) =>
  rows.map((row) => {
    const [hash, name, size, done, ratio, active, down, up, loadedAt, trackers] = row
    const left = Number(size) - Number(done)
    return {
      hash: String(hash).toLowerCase(),
      name: String(name),
      progress: Number(size) > 0 ? Number(done) / Number(size) : 0,
      state: active === 1 ? "started" : "stopped",
      size: Number(size),
      // Per mille.
      ratio: Number(ratio) / 1000,
      dlspeed: Number(down),
      upspeed: Number(up),
      // rTorrent tells no ETA: what is left at the speed it goes.
      eta: Number(down) > 0 && left > 0 ? Math.round(left / Number(down)) : unknownEta,
      added_on: Number(loadedAt),
      tracker: String(trackers ?? "").split("#")[0] ?? ""
    }
  }))

const Files = readAs(
  Rows,
  Schema.Array(TorrentFile),
  (rows) => rows.map(([path, size]) => ({ name: String(path), size: Number(size) }))
)

const TransferOfThrottle = readAs(Answers, Transfer, (answers) => ({
  dl_info_speed: numberAt(answers, 0) ?? 0,
  up_info_speed: numberAt(answers, 1) ?? 0,
  ...(numberAt(answers, 2) === undefined ? {} : { dl_info_data: numberAt(answers, 2) }),
  ...(numberAt(answers, 3) === undefined ? {} : { up_info_data: numberAt(answers, 3) })
}))

/** One call for each of these torrents, in one multicall, their hashes in rTorrent's capitals. */
const each = (method: string, hashes: ReadonlyArray<string>): CallRequest => ({
  service,
  method: "POST",
  path: rpcPath,
  body: xmlRpcMulticall(hashes.map((hash) => ({ method, params: [hash.toUpperCase()] })))
})

/**
 * rTorrent, through its XML-RPC at `/RPC2` (as the web server in front of it serves it): a POST of
 * XML per question, a fault for one it refuses. A torrent's category is its label (`custom1`); it
 * has no tag, no seed time of its own (the time since it finished is taken) and doesn't say whether
 * peers reach it: no Not connectable alert. It can't delete a torrent's files itself: no Free up
 * space. Hashes are uppercase, and told apart whatever their case.
 */
export const rtorrentClient = {
  service,
  progressRead: (hashes) =>
    read(
      xmlRpcMulticall(
        hashes.flatMap((hash) => progressFields.map((method) => ({ method, params: [hash.toUpperCase()] })))
      ),
      progressOf(hashes)
    ),
  transferRead: {
    ...read(
      xmlRpcMulticall([
        { method: "throttle.global_down.rate", params: [] },
        { method: "throttle.global_up.rate", params: [] },
        { method: "throttle.global_down.total", params: [] },
        { method: "throttle.global_up.total", params: [] }
      ]),
      TransferOfThrottle
    ),
    keptMs: movingAnswerKeptMs
  },
  versionRead: { ...call("system.client_version", [], Schema.String), tolerated: true },
  torrentsRead: { ...call("d.multicall2", ["", "main", ...listedFields], Listed), keptMs: movingAnswerKeptMs },
  seeding: {
    finishedRead: call("d.multicall2", ["", "main", ...finishedFields], Finished),
    filesRead: (hash) => call("f.multicall", [hash.toUpperCase(), "", "f.path=", "f.size_bytes="], Files)
  },
  pausing: {
    pause: (hashes) => [each("d.stop", hashes)],
    resume: (hashes) => [each("d.start", hashes)],
    // A hash it doesn't have, or a call it doesn't know: a fault in its answer.
    refusal: (body) => body.includes("faultCode") ? say("rtorrent.refused") : undefined
  },
  notConnectable: {}
} satisfies DownloadClient
