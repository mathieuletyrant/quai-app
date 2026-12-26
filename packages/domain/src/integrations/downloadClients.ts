import {
  type DownloadClientService,
  DownloadClientService as DownloadClientServices,
  journalSourceNames,
  say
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
import { qbittorrentClient } from "./qbittorrent.ts"
import { rtorrentClient } from "./rtorrent.ts"
import { transmissionClient } from "./transmission.ts"

/** Every download client Quai reads, by its service. */
export const downloadClients: Readonly<Record<DownloadClientService, DownloadClient>> = {
  qbittorrent: qbittorrentClient,
  transmission: transmissionClient,
  deluge: delugeClient,
  rtorrent: rtorrentClient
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

/** A client that takes torrents out with their files: what Free up space removes from. */
export type FreeingClient = DownloadClient & Required<Pick<DownloadClient, "removal">>

export const canRemove = (client: DownloadClient): client is FreeingClient => client.removal !== undefined

export const isDownloadClient = (service: string): service is DownloadClientService =>
  DownloadClientServices.literals.some((candidate) => candidate === service)

/** A torrent's info hash. A grab sent to a Usenet client has a job id instead: no client Quai reads can have it. */
const isTorrentHash = (downloadId: string | null) =>
  downloadId !== null && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(downloadId)

/** Running activities on a torrent whose current step shows progress. */
const downloading = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(
    context,
    (activity, flow) => isTorrentHash(activity.downloadId) && flow.steps[activity.stepIndex]?.show.progress === true
  )

export const torrentsWatchId = (service: DownloadClientService) => `${service}:torrents`

/** What a download gone from the client says on its Live Activity. */
export const removedDetail = say({
  en: "Removed from the download client",
  fr: "Retiré du client de téléchargement"
})

/**
 * What each download client last said of the downloads followed: which it was asked about, which it
 * has. A download is in one client, and Quai doesn't know which: it is gone once every client
 * reached was asked about it and none has it. A client that didn't answer says nothing, so nothing
 * is gone meanwhile.
 */
export const makePresence = () => {
  const answers = new Map<
    DownloadClientService,
    { readonly asked: ReadonlySet<string>; readonly has: ReadonlySet<string> }
  >()
  return {
    answered: (
      service: DownloadClientService,
      asked: ReadonlyArray<string>,
      torrents: ReadonlyArray<Pick<TorrentProgress, "hash">>
    ) => {
      answers.set(service, {
        asked: new Set(asked),
        has: new Set(torrents.map((torrent) => torrent.hash.toLowerCase()))
      })
    },
    silent: (service: DownloadClientService) => {
      answers.delete(service)
    },
    /** No client among `reached` has it, each having answered about it. */
    inNone: (downloadId: string, reached: ReadonlyArray<DownloadClient>) =>
      reached.every((client) => {
        const answer = answers.get(client.service)
        return answer !== undefined && answer.asked.has(downloadId) && !answer.has.has(downloadId)
      })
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
  const hashesOf = (context: WatchContext) =>
    [...new Set(downloading(context).map((activity) => activity.downloadId!))].sort()
  const removedNow = (context: WatchContext) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const reached = downloadClientsOf(context.services)
      return removedDownloads(downloading(context), (id) => presence.inNone(id, reached), now)
    })
  return {
    service: client.service,
    watcher: {
      watches: (context) => {
        const hashes = hashesOf(context)
        return hashes.length === 0 || !context.services.includes(client.service)
          ? []
          : [watchOf(torrentsWatchId(client.service), client.progressRead(hashes), 5)]
      },
      read: (snapshot, context) =>
        Effect.gen(function*() {
          const hashes = hashesOf(context)
          const torrents = yield* readSnapshot(client.progressRead(hashes), snapshot)
          if (Option.isNone(torrents)) {
            presence.silent(client.service)
            return []
          }
          presence.answered(client.service, hashes, torrents.value)
          return [...torrents.value.map(progressEvent), ...(yield* removedNow(context))]
        }),
      // An answer that stays the same isn't sent again: one gone within its first minute is only seen as time passes.
      // `presence` is every client's: the first one reached speaks for all.
      tick: (context) =>
        downloadClientsOf(context.services)[0]?.service === client.service ? removedNow(context) : Effect.succeed([]),
      failed: () =>
        Effect.sync(() => {
          presence.silent(client.service)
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
      say({ en: `${title} says it is ${status}.`, fr: `${title} dit être «\u00a0${status}\u00a0».` })
    return alertState("notConnectable", client.service, [{
      what: "notConnectable",
      title: say({ en: `${title} isn't connectable`, fr: `${title} n'est pas connectable` }),
      detail: why === undefined ? detail : `${detail} ${why}`,
      over: silenced
        ? say({
          en: `${title} no longer answers: its connection isn't read`,
          fr: `${title} ne répond plus\u00a0: sa connexion n'est pas lue`
        })
        : say({ en: `${title} is connectable again`, fr: `${title} est de nouveau connectable` }),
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
