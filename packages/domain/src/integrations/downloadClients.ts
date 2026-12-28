import {
  type DownloadClientService,
  DownloadClientService as DownloadClientServices,
  journalSourceNames,
  say,
  type SeedingClientService
} from "@quai/api"
import { Clock, Effect, Option } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { Activity } from "../flows/Engine.ts"
import type { FlowEvent } from "../flows/Events.ts"
import { delugeClient } from "./deluge.ts"
import type { DownloadClient, TorrentProgress } from "./downloadClient.ts"
import { progressEvent } from "./downloadClient.ts"
import { type Integration, readSnapshot, runningWhere, type WatchContext, watchOf } from "./Integration.ts"
import { makeLastingState } from "./lasting.ts"
import { nzbgetClient } from "./nzbget.ts"
import { qbittorrentClient } from "./qbittorrent.ts"
import { rtorrentClient } from "./rtorrent.ts"
import { sabnzbdClient } from "./sabnzbd.ts"
import { transmissionClient } from "./transmission.ts"

/** Every download client Quai reads, by its service. */
export const downloadClients: Readonly<Record<DownloadClientService, DownloadClient>> = {
  qbittorrent: qbittorrentClient,
  transmission: transmissionClient,
  deluge: delugeClient,
  rtorrent: rtorrentClient,
  sabnzbd: sabnzbdClient,
  nzbget: nzbgetClient
}

/**
 * The home's download clients: every one Quai Home reaches, in `DownloadClientService`'s order.
 * Radarr and Sonarr may send a grab to any of them (a client per indexer, by priority, by tag), so
 * Quai reads them all: a download is looked for in each.
 */
export const downloadClientsOf = (services: ReadonlyArray<string>): ReadonlyArray<DownloadClient> =>
  DownloadClientServices.literals.filter((candidate) => services.includes(candidate)).map((service) =>
    downloadClients[service]
  )

/** A client that seeds the torrents it finished: every one but Usenet's. */
export type SeedingClient = DownloadClient & Required<Pick<DownloadClient, "seeding">> & {
  readonly service: SeedingClientService
}

export const seeds = (client: DownloadClient): client is SeedingClient => client.seeding !== undefined

/** The clients that seed, by their service. */
export const seedingClients: Readonly<Record<SeedingClientService, SeedingClient>> = {
  qbittorrent: qbittorrentClient,
  transmission: transmissionClient,
  deluge: delugeClient,
  rtorrent: rtorrentClient
}

/**
 * The home's download clients that seed: the ones whose finished torrents are read (seed cleanups,
 * Free up space, a title's torrents, the ratios).
 */
export const seedingClientsOf = (services: ReadonlyArray<string>): ReadonlyArray<SeedingClient> =>
  downloadClientsOf(services).filter(seeds)

/** A client that takes torrents out with their files: what Transfers, Free up space and Delete remove from. */
export type FreeingClient = DownloadClient & Required<Pick<DownloadClient, "removal">>

export const canRemove = (client: DownloadClient): client is FreeingClient => client.removal !== undefined

export const isDownloadClient = (service: string): service is DownloadClientService =>
  DownloadClientServices.literals.some((candidate) => candidate === service)

/**
 * Running activities on a download whose current step shows progress and that a client of
 * `clients` follows: one in a client Quai doesn't read (another Usenet client's job) is no one's.
 */
const downloading = (context: WatchContext, clients: ReadonlyArray<DownloadClient>): ReadonlyArray<Activity> =>
  runningWhere(
    context,
    (activity, flow) =>
      activity.downloadId !== null && clients.some((client) => client.follows(activity.downloadId!)) &&
      flow.steps[activity.stepIndex]?.show.progress === true
  )

export const torrentsWatchId = (service: DownloadClientService) => `${service}:torrents`

/** The watch of where a client has a download once it took all of it (`progressAfterRead`). */
export const finishedWatchId = (service: DownloadClientService) => `${service}:finished`

/**
 * How long after a download left a client's first list the second is sure to have been read since:
 * three of Quai Home's reads, a download moved from one to the other being in neither answer meanwhile.
 */
export const movedWithinMs = 15_000

/** What a client is asked about the downloads followed: one read, or two for one that moves them once taken. */
const progressReads = (client: DownloadClient, ids: ReadonlyArray<string>) => [
  { id: torrentsWatchId(client.service), read: client.progressRead(ids) },
  ...(client.progressAfterRead === undefined
    ? []
    : [{ id: finishedWatchId(client.service), read: client.progressAfterRead(ids) }])
]

/** What a download gone from the client says on its Live Activity. */
export const removedDetail = say("downloadClients.removed")

/**
 * What each download client last said of the downloads followed, by the watch that asked
 * (`progressReads`): which it was asked about, which it has. A download is in one of the clients
 * that follow its id, and Quai doesn't know which: it is gone once every one of them reached was
 * asked about it, everywhere it may have it, and none has it. A client that didn't answer says
 * nothing, so nothing is gone meanwhile.
 */
export const makePresence = () => {
  const answers = new Map<string, {
    readonly asked: ReadonlySet<string>
    readonly has: ReadonlySet<string>
    /** Since when each download asked about is missing from this answer, epoch milliseconds. */
    readonly missingSince: ReadonlyMap<string, number>
    /** When this answer came, epoch milliseconds. */
    readonly at: number
  }>()
  /**
   * Missing from this watch's last answer about it, since when; undefined while it has it or didn't
   * say. An answer that lists `every` download says of one it wasn't asked about too: missing since
   * that answer was last heard.
   */
  const missingSince = (watchId: string, downloadId: string, every: boolean) => {
    const answer = answers.get(watchId)
    if (answer === undefined || answer.has.has(downloadId)) return undefined
    return answer.missingSince.get(downloadId) ?? (every ? answer.at : undefined)
  }
  return {
    answered: (
      watchId: string,
      asked: ReadonlyArray<string>,
      torrents: ReadonlyArray<Pick<TorrentProgress, "hash">>,
      now: number
    ) => {
      const has = new Set(torrents.map((torrent) => torrent.hash.toLowerCase()))
      const before = answers.get(watchId)?.missingSince
      answers.set(watchId, {
        asked: new Set(asked),
        has,
        missingSince: new Map(asked.filter((id) => !has.has(id)).map((id) => [id, before?.get(id) ?? now])),
        at: now
      })
    },
    silent: (watchId: string) => {
      answers.delete(watchId)
    },
    /**
     * No client among `reached` that follows it has it, each having answered about it. A client that
     * moves a download once taken is read in two places, a few seconds apart: it has left the first
     * for `movedWithinMs` before it is missing from both.
     */
    inNone: (downloadId: string, reached: ReadonlyArray<DownloadClient>, now: number) => {
      const following = reached.filter((client) => client.follows(downloadId))
      return following.length > 0 && following.every((client) => {
        const every = client.listsEveryDownload === true
        const left = missingSince(torrentsWatchId(client.service), downloadId, every)
        if (left === undefined) return false
        return client.progressAfterRead === undefined ||
          (now - left >= movedWithinMs &&
            missingSince(finishedWatchId(client.service), downloadId, every) !== undefined)
      })
    }
  }
}
export type Presence = ReturnType<typeof makePresence>

/**
 * A grab no client has any more: replaced by another release, failed, or removed by hand or by
 * Cleanuparr. Only after a minute on the step, the time a client takes to add what was grabbed.
 */
export const removedDownloads = (
  activities: ReadonlyArray<Activity>,
  inNone: (downloadId: string) => boolean,
  now: number
): ReadonlyArray<FlowEvent> => {
  const gone = new Set(
    activities
      .filter((activity) =>
        activity.downloadId !== null && now - activity.enteredAt >= 60_000 && inNone(activity.downloadId)
      )
      .map((activity) => activity.downloadId!)
  )
  return [...gone].map((downloadId) => ({ type: "download.removed", downloadId, values: { detail: removedDetail } }))
}

/**
 * A download client doesn't push: Quai Home reads the progress of the torrents every 5 s (its
 * fastest pace), only while a running activity's current step shows it, of every download client
 * it reaches: the one that has a download says its progress. `presence` is shared by the home's
 * clients: it says when none has a download any more.
 */
export const downloadProgress = (client: DownloadClient, presence: Presence = makePresence()): Integration => {
  /** The downloads this client is asked about: those it follows. */
  const hashesOf = (context: WatchContext) =>
    [...new Set(downloading(context, [client]).map((activity) => activity.downloadId!))].sort()
  const removedNow = (context: WatchContext) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const reached = downloadClientsOf(context.services)
      return removedDownloads(downloading(context, reached), (id) => presence.inNone(id, reached, now), now)
    })
  return {
    service: client.service,
    watcher: {
      watches: (context) => {
        const hashes = hashesOf(context)
        return hashes.length === 0 || !context.services.includes(client.service)
          ? []
          : progressReads(client, hashes).map(({ id, read }) => watchOf(id, read, 5))
      },
      read: (snapshot, context) =>
        Effect.gen(function*() {
          const hashes = hashesOf(context)
          const asked = progressReads(client, hashes).find(({ id }) => id === snapshot.watch.id)
          if (asked === undefined) return []
          const torrents = yield* readSnapshot(asked.read, snapshot)
          if (Option.isNone(torrents)) {
            presence.silent(asked.id)
            return []
          }
          presence.answered(asked.id, hashes, torrents.value, yield* Clock.currentTimeMillis)
          return [...torrents.value.map(progressEvent), ...(yield* removedNow(context))]
        }),
      // An answer that stays the same isn't sent again: one gone within its first minute is only seen as time passes.
      // `presence` is every client's: the first one reached speaks for all.
      tick: (context) =>
        downloadClientsOf(context.services)[0]?.service === client.service ? removedNow(context) : Effect.succeed([]),
      failed: (watch) =>
        Effect.sync(() => {
          presence.silent(watch.id)
          return []
        })
    },
    actions: {}
  }
}

// The Not connectable alert: the download client out of reach of the other peers.

export const connectionWatchId = (service: DownloadClientService) => `${service}:connection`

/** What a client's connection said: its status and, when Quai could tell, why peers can't reach it. */
export interface ConnectionSaid {
  readonly status: string
  /** Added to the alert's text: what the VPN's forwarded port says (`forwardedPortNote`). */
  readonly why?: string | undefined
}

/**
 * Turns a client's connection status into the condition (`makeLastingState`): not connectable since
 * the first answer of the streak that wasn't `connected`, connectable again on the first `connected`.
 * An answer without a status says nothing; the client no longer answering ends the streak without a
 * notification: Service down tells it, not both.
 */
export const makeConnectionState = (client: Pick<DownloadClient, "service" | "notConnectable">) => {
  const title = journalSourceNames[client.service]
  /** `silenced`: ending next without a notification, the client no longer answering (Service down's). */
  const notConnectable = (since: number, { status, why }: ConnectionSaid, silenced: boolean): AlertState => {
    const detail = client.notConnectable[status]?.detail ??
      say("downloadClients.saysItIs", { title, status })
    return alertState("notConnectable", client.service, [{
      what: "notConnectable",
      title: say("downloadClients.notConnectable", { title }),
      detail: why === undefined ? detail : `${detail} ${why}`,
      over: silenced
        ? say("downloadClients.noLongerAnswers", { title })
        : say("downloadClients.connectableAgain", { title }),
      measure: { _tag: "NotConnectableSince", since },
      ...(silenced ? { silentOver: true } : {})
    }])
  }
  const state = makeLastingState<ConnectionSaid>({
    fine: (said) => said.status === "connected",
    going: notConnectable,
    over: alertState("notConnectable", client.service, [])
  })
  return {
    ...state,
    observe: (status: string | undefined, now: number, why?: string): ReadonlyArray<AlertState> =>
      state.observe(status === undefined ? undefined : { status, why }, now)
  }
}

/** Why peers can't reach a client, asked while they don't: what the VPN's forwarded port says. */
export type NotConnectableWhy = (
  client: DownloadClient,
  reached: WatchContext["services"]
) => Effect.Effect<string | undefined>

const noWhy: NotConnectableWhy = () => Effect.succeed(undefined)

/**
 * A client's connection, read at its own pace while the home watches Not connectable (each client
 * reached its own alert): out of reach
 * of the other peers, it hardly seeds and the trackers' ratios stop growing. A 5xx or a failed read
 * is the client not answering, Service down's: the alert ends without a word. Another refusal (a 403
 * while Quai Home logs in again) says nothing, nor an answer Quai can't read.
 */
export const downloadClientConnection = (
  client: DownloadClient & Required<Pick<DownloadClient, "connection">>,
  why: NotConnectableWhy = noWhy
) =>
  Effect.sync((): Integration => {
    const state = makeConnectionState(client)
    const { everySeconds, read: connectionRead } = client.connection
    return {
      service: client.service,
      alertWatcher: {
        watches: (context) =>
          context.alerts.notConnectable.enabled && context.services.includes(client.service)
            ? [watchOf(connectionWatchId(client.service), connectionRead, everySeconds)]
            : [],
        read: (snapshot, context) =>
          Effect.gen(function*() {
            if (snapshot.status >= 500) return state.notAnswering()
            if (snapshot.status !== 200) return []
            const connection = yield* readSnapshot(connectionRead, snapshot)
            const status = Option.getOrUndefined(connection)?.status
            const said = status === undefined || status === "connected"
              ? undefined
              : yield* why(client, context.services)
            return state.observe(status, yield* Clock.currentTimeMillis, said)
          }),
        failed: () => Effect.sync(state.notAnswering),
        tick: () => Effect.sync(state.going)
      },
      actions: {}
    }
  })

/**
 * Each download client's integrations: its torrents' progress, and its connection when it says it,
 * with `why` peers can't reach it when something can tell (the VPN).
 */
export const downloadClientIntegrations = (
  why: NotConnectableWhy = noWhy
): Effect.Effect<ReadonlyArray<Integration>> =>
  Effect.gen(function*() {
    const presence = makePresence()
    const connections = yield* Effect.all(
      Object.values(downloadClients).flatMap((client) =>
        client.connection === undefined
          ? []
          : [downloadClientConnection({ ...client, connection: client.connection }, why)]
      )
    )
    return [...Object.values(downloadClients).map((client) => downloadProgress(client, presence)), ...connections]
  })
