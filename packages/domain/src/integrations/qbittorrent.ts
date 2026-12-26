import { say } from "@quai/api"
import { Option, Schema, SchemaGetter } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import {
  Connection,
  type DownloadClient,
  FinishedTorrent,
  ListedTorrent,
  ListenPort,
  TorrentFile,
  TorrentProgress,
  Transfer
} from "./downloadClient.ts"

const service = "qbittorrent"

export const Torrents = Schema.Array(TorrentProgress)

/** Every finished torrent. */
export const finishedTorrentsRead: Read<ReadonlyArray<FinishedTorrent>> = {
  service,
  path: "/api/v2/torrents/info?filter=completed",
  schema: Schema.Array(FinishedTorrent)
}

const TorrentFiles = Schema.Array(TorrentFile)

/** A torrent's files: what tells a cross-seed holding part of another's files. */
export const torrentFilesRead = (hash: string): Read<ReadonlyArray<TorrentFile>> => ({
  service,
  path: `/api/v2/torrents/files?hash=${encodeURIComponent(hash)}`,
  schema: TorrentFiles
})

/** Its speeds and, with them, `connected`; `firewalled`: peers can't reach it; `disconnected`: it reaches no one. */
export const transferRead: Read<Transfer> = { service, path: "/api/v2/transfer/info", schema: Transfer }

/** The same answer, read for its connection alone. */
const ConnectionOfTransfer = Schema.Struct({ connection_status: Schema.optional(Schema.String) }).pipe(
  Schema.decodeTo(Connection, {
    decode: SchemaGetter.transform((transfer) => ({ status: transfer.connection_status })),
    encode: SchemaGetter.transform((connection) => ({ connection_status: connection.status }))
  })
)

/** Its preferences, read for the port it listens on alone. */
const ListenPortOfPreferences = Schema.Struct({ listen_port: Schema.Number }).pipe(
  Schema.decodeTo(ListenPort, {
    decode: SchemaGetter.transform((preferences) => ({ port: preferences.listen_port })),
    encode: SchemaGetter.transform((listens) => ({ listen_port: listens.port }))
  })
)

export const listenPortRead: Read<ListenPort> = {
  service,
  path: "/api/v2/app/preferences",
  schema: ListenPortOfPreferences
}

/** A POST on these torrents. qBittorrent 5 stops and starts what the ones before paused and resumed: a route it doesn't have is a 404. */
const torrentsCall = (route: string, hashes: ReadonlyArray<string>): CallRequest => ({
  service,
  method: "POST",
  path: `/api/v2/torrents/${route}`,
  body: { hashes: hashes.join("|") }
})

/**
 * qBittorrent, through its Web API (v2). It doesn't push: Quai Home reads it, and logs in to it
 * itself. A POST's parameters go as a form, which Quai Home makes of the body.
 */
export const qbittorrentClient = {
  service,
  progressRead: (hashes) => ({
    service,
    path: `/api/v2/torrents/info?hashes=${encodeURIComponent(hashes.join("|"))}`,
    schema: Torrents
  }),
  transferRead,
  // Its version as text, not JSON: "v5.1.2".
  versionRead: {
    service,
    path: "/api/v2/app/version",
    parse: (body) => Option.some(body.trim()),
    schema: Schema.String,
    tolerated: true
  },
  torrentsRead: { service, path: "/api/v2/torrents/info", schema: Schema.Array(ListedTorrent) },
  seeding: { finishedRead: finishedTorrentsRead, filesRead: torrentFilesRead },
  // Its transfer info says it, from what it sees itself: every minute costs nothing.
  connection: { read: { service, path: transferRead.path, schema: ConnectionOfTransfer }, everySeconds: 60 },
  listenPortRead,
  notConnectable: {
    firewalled: {
      detail: say({
        en: "Firewalled: peers can't reach it, so it hardly seeds. Check the port forwarded to it.",
        fr: "Derrière un pare-feu\u00a0: les pairs ne peuvent pas le joindre, donc il ne fait presque pas de seed. " +
          "Vérifiez le port redirigé vers lui."
      })
    },
    disconnected: {
      detail: say({
        en: "Disconnected: it reaches no peer, so it neither downloads nor seeds.",
        fr: "Déconnecté\u00a0: il ne joint aucun pair, donc il ne télécharge rien et ne fait pas de seed."
      })
    }
  },
  pausing: {
    pause: (hashes) => ["stop", "pause"].map((route) => torrentsCall(route, hashes)),
    resume: (hashes) => ["start", "resume"].map((route) => torrentsCall(route, hashes)),
    refusal: () => undefined
  },
  removal: {
    call: (hashes) => ({
      service,
      method: "POST",
      path: "/api/v2/torrents/delete",
      body: { hashes: hashes.join("|"), deleteFiles: "true" }
    }),
    // What qBittorrent refuses, it doesn't answer 2xx.
    refusal: () => undefined
  }
} satisfies DownloadClient
