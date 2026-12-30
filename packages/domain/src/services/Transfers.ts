import {
  type HomeOffline,
  type InstanceId,
  instanceName,
  isInstanceId,
  say,
  type Torrent,
  type TorrentAction,
  TorrentActionFailed,
  type TorrentCounts,
  type TorrentRef,
  type Torrents,
  type Transfers as TransfersRead
} from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { type CallRequest, HomeLink, linkedHome } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { instanceField } from "../home/Instances.ts"
import {
  type DownloadClient,
  type ListedTorrent,
  torrentStateOf,
  type Transfer,
  unknownEta
} from "../integrations/downloadClient.ts"
import { canRemove, type ClientInstance, downloadClientsOf } from "../integrations/downloadClients.ts"
import { Journal } from "../journal/Journal.ts"
import { trackerHost } from "../storage/SeedingOnly.ts"
import { removeWithFiles } from "../storage/TorrentRemoval.ts"
import { TransferReadings } from "./TransferReadings.ts"

type Said = ReadonlyArray<readonly [ClientInstance, Option.Option<unknown>]>

const silentClients = (said: Said) => said.filter(([, answer]) => Option.isNone(answer)).map(([client]) => client)

/** Temporary (docs/temporary-code.md): the ids of the instances that didn't answer, for an app that knows the first alone. */
interface SilentInstances {
  readonly silent: ReadonlyArray<InstanceId>
}
const silentInstances = (said: Said): SilentInstances => ({ silent: silentClients(said).map((client) => client.id) })

/**
 * The download clients that didn't answer: each service once, and their names when one of them is an
 * instance (GLOSSARY) its service's name doesn't say.
 */
const silentOf = (said: Said) => {
  const silent = silentClients(said)
  return {
    services: [...new Set(silent.map((client) => client.service))],
    names: silent.some((client) => client.instance !== undefined) ? silent.map((client) => client.name) : undefined
  }
}

/**
 * The download clients' speeds as one: those that answered added up, and the ones that didn't by
 * name. No speeds when none answered.
 */
export const transfersOf = (
  said: ReadonlyArray<readonly [ClientInstance, Option.Option<Transfer>]>
): TransfersRead => {
  const answered = said.flatMap(([, transfer]) => Option.toArray(transfer))
  const { names, services } = silentOf(said)
  const silent = { notAnswering: services, ...(names === undefined ? {} : { notAnsweringNames: names }) }
  if (answered.length === 0) return silent
  return {
    speeds: {
      down: answered.reduce((total, transfer) => total + transfer.dl_info_speed, 0),
      up: answered.reduce((total, transfer) => total + transfer.up_info_speed, 0)
    },
    ...silent
  }
}

/**
 * How many torrents the download clients have, by what each does now (stopped: paused, or in
 * error): those of each client that listed them, counted together. None when no client did.
 */
export const countsOf = (
  said: ReadonlyArray<readonly [ClientInstance, Option.Option<ReadonlyArray<ListedTorrent>>]>
): Option.Option<TorrentCounts> => {
  const listed = said.flatMap(([, torrents]) => Option.toArray(torrents))
  if (listed.length === 0) return Option.none()
  const states = listed.flat().map(torrentStateOf)
  const count = (...counted: ReadonlyArray<ReturnType<typeof torrentStateOf>>) =>
    states.filter((state) => counted.includes(state)).length
  return Option.some({
    downloading: count("downloading"),
    seeding: count("seeding"),
    stopped: count("paused", "error")
  })
}

/** A client's torrent as Transfers lists it: its time left only while it downloads and the client can tell. */
export const torrentOf = (client: ClientInstance, torrent: ListedTorrent): Torrent => {
  const state = torrentStateOf(torrent)
  const tracker = trackerHost(torrent.tracker)
  const remains = state === "downloading" && torrent.eta >= 0 && torrent.eta < unknownEta
  return {
    hash: torrent.hash.toLowerCase(),
    name: torrent.name,
    client: client.service,
    ...instanceField(client.instance),
    state,
    progress: Math.min(1, Math.max(0, torrent.progress)),
    sizeBytes: torrent.size,
    down: torrent.dlspeed,
    up: torrent.upspeed,
    ...(remains ? { remainingSeconds: torrent.eta } : {}),
    ratio: torrent.ratio,
    ...(tracker === undefined ? {} : { tracker }),
    ...(torrent.added_on === undefined ? {} : { addedAt: torrent.added_on }),
    removable: canRemove(client)
  }
}

/**
 * The download clients' torrents as one list: those of each that answered, and the ones that didn't
 * by name.
 */
export const torrentsOf = (
  said: ReadonlyArray<readonly [ClientInstance, Option.Option<ReadonlyArray<ListedTorrent>>]>
): Torrents => {
  const { names, services } = silentOf(said)
  return {
    torrents: said.flatMap(([client, torrents]) =>
      Option.getOrElse(torrents, () => []).map((torrent) => torrentOf(client, torrent))
    ),
    unavailable: services,
    ...(names === undefined ? {} : { unavailableNames: names })
  }
}

/**
 * Transfers (GLOSSARY): what the home's download clients take and send now and how many torrents
 * they have, for the Home's tile, and every torrent, for the screen it opens.
 */
export class Transfers extends Context.Service<Transfers, {
  readonly read: Effect.Effect<TransfersRead & SilentInstances, HomeOffline>
  readonly torrents: Effect.Effect<Torrents & SilentInstances, HomeOffline>
  /**
   * Pauses a torrent, resumes it, or removes it from its client with its files. Not found: a
   * torrent its client no longer has; failed: a client that isn't reached, that refused, or that
   * can't remove with the files.
   */
  readonly act: (
    action: TorrentAction,
    torrent: TorrentRef
  ) => Effect.Effect<void, HomeOffline | TorrentActionFailed | HttpApiError.NotFound>
}>()("quai/Transfers") {
  static readonly layer = Layer.effect(
    Transfers,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const journal = yield* Journal
      const readings = yield* TransferReadings

      /** What each of the home's download clients says to `read`, asked together; none for one that didn't answer. */
      const ask = <A>(read: (client: ClientInstance) => Read<A>) =>
        Effect.gen(function*() {
          const home = yield* linkedHome(link)
          return yield* Effect.forEach(
            downloadClientsOf(home),
            (client) => Effect.map(reads.read(read(client)), (answer) => [client, answer] as const),
            { concurrency: "unbounded" }
          )
        })

      const failed = (message: string) => new TorrentActionFailed({ message })

      /** The first of these calls the client takes; refused by all, the last one's refusal. */
      const firstTaken = (
        client: DownloadClient,
        calls: ReadonlyArray<CallRequest>
      ): Effect.Effect<void, HomeOffline | TorrentActionFailed> => {
        const [call, ...others] = calls
        if (call === undefined) return Effect.fail(failed(say("transfers.nothingToAsk")))
        const asked = Effect.flatMap(reads.write(call, failed), (answer) => {
          const refusal = client.pausing.refusal(answer)
          return refusal === undefined ? Effect.void : Effect.fail(failed(refusal))
        })
        return others.length === 0
          ? asked
          : Effect.catchTag(asked, "TorrentActionFailed", () => firstTaken(client, others))
      }

      const act = (action: TorrentAction, ref: TorrentRef) =>
        Effect.gen(function*() {
          const id = ref.instance ?? ref.client
          const said = (yield* ask((client) => client.torrentsRead)).find(([client]) =>
            client.id === id && client.service === ref.client
          )
          const name = said?.[0].name ?? instanceName(isInstanceId(ref.instance) ? ref.instance : ref.client)
          if (said === undefined) {
            return yield* Effect.fail(failed(say("transfers.notReached", { name })))
          }
          const [client, listed] = said
          if (Option.isNone(listed)) {
            return yield* Effect.fail(failed(say("transfers.didNotAnswer", { name })))
          }
          const hash = ref.hash.toLowerCase()
          const torrent = listed.value.find((candidate) => candidate.hash.toLowerCase() === hash)
          if (torrent === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
          if (action === "remove") {
            if (!canRemove(client)) {
              return yield* Effect.fail(failed(say("transfers.cannotRemoveWithFiles", { name })))
            }
            yield* journal.outcome(
              {
                level: "info",
                source: client.service,
                kind: "transfers.remove",
                text: say("transfers.removedWithFiles", { name: torrent.name })
              },
              removeWithFiles(reads, client, [torrent.hash], failed)
            )
          } else {
            yield* firstTaken(client, client.pausing[action]([torrent.hash]))
          }
          // What it does now is read anew: the list the app asks next says it.
          yield* reads.forget(client.id)
        })

      return {
        // The speeds and the torrents, asked together, and the hours kept: the tile says them all.
        read: Effect.map(
          Effect.all([ask((client) => client.transferRead), ask((client) => client.torrentsRead), readings.lastDay], {
            concurrency: "unbounded"
          }),
          ([speeds, listed, lastDay]) => ({
            ...transfersOf(speeds),
            ...silentInstances(speeds),
            ...Option.match(countsOf(listed), { onNone: () => ({}), onSome: (counts) => ({ counts }) }),
            ...Option.match(lastDay, { onNone: () => ({}), onSome: (hours) => ({ hours }) })
          })
        ),
        torrents: Effect.map(
          ask((client) => client.torrentsRead),
          (said) => ({ ...torrentsOf(said), ...silentInstances(said) })
        ),
        act
      }
    })
  )
}
