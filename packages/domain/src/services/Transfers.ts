import { HomeOffline, type Torrent, type Torrents, type Transfers as TransfersRead } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { answerKeptMs, AnswersKeptFor, HomeReads, type Read } from "../home/HomeReads.ts"
import {
  type DownloadClient,
  type ListedTorrent,
  torrentStateOf,
  type Transfer,
  unknownEta
} from "../integrations/downloadClient.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"
import { trackerHost } from "../storage/SeedingOnly.ts"

/**
 * The download clients' speeds as one: those that answered added up, and the ones that didn't by
 * name. No speeds when none answered.
 */
export const transfersOf = (
  said: ReadonlyArray<readonly [DownloadClient, Option.Option<Transfer>]>
): TransfersRead => {
  const answered = said.flatMap(([, transfer]) => Option.toArray(transfer))
  const notAnswering = said.filter(([, transfer]) => Option.isNone(transfer)).map(([client]) => client.service)
  if (answered.length === 0) return { notAnswering }
  return {
    speeds: {
      down: answered.reduce((total, transfer) => total + transfer.dl_info_speed, 0),
      up: answered.reduce((total, transfer) => total + transfer.up_info_speed, 0)
    },
    notAnswering
  }
}

/** A client's torrent as Transfers lists it: its time left only while it downloads and the client can tell. */
export const torrentOf = (client: DownloadClient, torrent: ListedTorrent): Torrent => {
  const state = torrentStateOf(torrent)
  const tracker = trackerHost(torrent.tracker)
  const remains = state === "downloading" && torrent.eta >= 0 && torrent.eta < unknownEta
  return {
    hash: torrent.hash.toLowerCase(),
    name: torrent.name,
    client: client.service,
    state,
    progress: Math.min(1, Math.max(0, torrent.progress)),
    sizeBytes: torrent.size,
    down: torrent.dlspeed,
    up: torrent.upspeed,
    ...(remains ? { remainingSeconds: torrent.eta } : {}),
    ratio: torrent.ratio,
    ...(tracker === undefined ? {} : { tracker }),
    ...(torrent.added_on === undefined ? {} : { addedAt: torrent.added_on })
  }
}

/**
 * The download clients' torrents as one list: those of each that answered, and the ones that didn't
 * by name.
 */
export const torrentsOf = (
  said: ReadonlyArray<readonly [DownloadClient, Option.Option<ReadonlyArray<ListedTorrent>>]>
): Torrents => ({
  torrents: said.flatMap(([client, torrents]) =>
    Option.getOrElse(torrents, () => []).map((torrent) => torrentOf(client, torrent))
  ),
  unavailable: said.filter(([, torrents]) => Option.isNone(torrents)).map(([client]) => client.service)
})

/**
 * Transfers (GLOSSARY): what the home's download clients take and send now, for the Home's tile,
 * and every torrent they have, for the screen it opens.
 */
export class Transfers extends Context.Service<Transfers, {
  readonly read: Effect.Effect<TransfersRead, HomeOffline>
  readonly torrents: Effect.Effect<Torrents, HomeOffline>
}>()("quai/Transfers") {
  static readonly layer = Layer.effect(
    Transfers,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink

      /** What each of the home's download clients says to `read`, asked together; none for one that didn't answer. */
      const ask = <A>(read: (client: DownloadClient) => Read<A>) =>
        Effect.gen(function*() {
          const home = yield* link.home
          if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
          return yield* Effect.forEach(
            downloadClientsOf(home.value.services),
            (client) => Effect.map(reads.read(read(client)), (answer) => [client, answer] as const),
            { concurrency: "unbounded" }
          )
          // The app follows both: a speed of a minute ago, as a screen may be shown, would stand still.
        }).pipe(Effect.provideService(AnswersKeptFor, answerKeptMs))

      return {
        read: Effect.map(ask((client) => client.transferRead), transfersOf),
        torrents: Effect.map(ask((client) => client.torrentsRead), torrentsOf)
      }
    })
  )
}
