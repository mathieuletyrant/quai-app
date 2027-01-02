import {
  type DownloadClientService,
  DownloadClientService as DownloadClientServices,
  type InstanceId,
  instanceIdsOf,
  say,
  type SeedingClientService,
  type ServiceInstance
} from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import { aboutInstance, type AlertState, alertState } from "../alerts/Alerts.ts"
import type { Activity } from "../flows/Engine.ts"
import type { FlowEvent } from "../flows/Events.ts"
import type { HomeDocuments, Watch } from "../home/HomeLink.ts"
import { type HomeInstances, nameIn, toldApart } from "../home/Instances.ts"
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
 * One of the home's instances (GLOSSARY) of a download client: what Quai reads of it and asks of it
 * goes to that one.
 */
export interface ClientInstance extends DownloadClient {
  readonly id: InstanceId
  /** As the app and the journal say it: the user's name for it, else Quai's. */
  readonly name: string
  /** GLOSSARY: Files on another server. */
  readonly filesOnAnotherServer: boolean
  /** Where Quai Home reaches it (`plainAddress`). */
  readonly address: string | undefined
  /** As the app tells it from the others (`toldApart`). */
  readonly instance: ServiceInstance | undefined
  /** " · Seedbox", after what the journal says was done in it; nothing for one its service's name says. */
  readonly journaled: string
  /** The home's only instance of its service. */
  readonly alone: boolean
}

/** A client whose every read and call goes to the instance `id`, the first's own being the client itself. */
const askedOf = <C extends DownloadClient>(client: C, id: InstanceId): C => {
  if (id === client.service) return client
  const to = <A extends { readonly service: InstanceId }>(asked: A): A => ({ ...asked, service: id })
  const { connection, listenPortRead, pausing, priority, progressAfterRead, removal, seeding } = client
  return {
    ...client,
    progressRead: (ids) => to(client.progressRead(ids)),
    ...(progressAfterRead === undefined
      ? {}
      : { progressAfterRead: (ids: ReadonlyArray<string>) => to(progressAfterRead(ids)) }),
    transferRead: to(client.transferRead),
    versionRead: to(client.versionRead),
    torrentsRead: to(client.torrentsRead),
    ...(client.processingRead === undefined ? {} : { processingRead: to(client.processingRead) }),
    ...(seeding === undefined ? {} : {
      seeding: { finishedRead: to(seeding.finishedRead), filesRead: (hash: string) => to(seeding.filesRead(hash)) }
    }),
    ...(connection === undefined ? {} : { connection: { ...connection, read: to(connection.read) } }),
    ...(listenPortRead === undefined ? {} : { listenPortRead: to(listenPortRead) }),
    ...(priority === undefined ? {} : {
      priority: { ...priority, call: (hash, value) => to(priority.call(hash, value)) }
    }),
    pausing: {
      ...pausing,
      pause: (hashes) => pausing.pause(hashes).map(to),
      resume: (hashes) => pausing.resume(hashes).map(to)
    },
    ...(removal === undefined
      ? {}
      : { removal: { ...removal, call: (hashes: ReadonlyArray<string>) => to(removal.call(hashes)) } })
  }
}

/** Every instance a home can have, in the clients' order: made once, a home picks its own. */
const everyInstance = DownloadClientServices.literals.flatMap((service) =>
  instanceIdsOf(service).map((id) => ({ id, client: askedOf(downloadClients[service], id) }))
)

/** The download client an instance is of, asked at that instance; undefined for another service's. */
export const downloadClientOf = (id: InstanceId): DownloadClient | undefined =>
  everyInstance.find((instance) => instance.id === id)?.client

/**
 * The home's download clients: every instance Quai Home reaches, in `DownloadClientService`'s order.
 * Radarr and Sonarr may send a grab to any of them (a client per indexer, by priority, by tag), so
 * Quai reads them all: a download is looked for in each.
 */
export const downloadClientsOf = (home: HomeInstances): ReadonlyArray<ClientInstance> => {
  const reached = everyInstance.filter(({ id }) => home.services.includes(id))
  return reached.map(({ client, id }): ClientInstance => {
    const instance = toldApart(home, id)
    return {
      ...client,
      id,
      name: nameIn(home, id),
      instance,
      journaled: instance === undefined ? "" : ` · ${instance.name}`,
      filesOnAnotherServer: home.instances?.[id]?.filesOnAnotherServer === true,
      address: home.instances?.[id]?.address,
      alone: reached.filter((other) => other.client.service === client.service).length === 1
    }
  })
}

/** A client that seeds the torrents it finished: every one but Usenet's. */
export type SeedingClient = ClientInstance & Required<Pick<DownloadClient, "seeding">> & {
  readonly service: SeedingClientService
}

export const seeds = <C extends DownloadClient>(client: C): client is C & Required<Pick<DownloadClient, "seeding">> & {
  readonly service: SeedingClientService
} => client.seeding !== undefined

/** The home's download clients that seed: the ones whose finished torrents are read (the ratios). */
export const seedingClientsOf = (home: HomeInstances): ReadonlyArray<SeedingClient> =>
  downloadClientsOf(home).filter(seeds)

/**
 * Those of them whose files are on the home's own disks: what every count of space, and what gives
 * some back, is told by (seed cleanups, Free up space, a title's torrents). Never one whose files
 * are on another server (GLOSSARY): nothing it holds is room here.
 */
export const spaceClientsOf = (home: HomeInstances): ReadonlyArray<SeedingClient> =>
  seedingClientsOf(home).filter((client) => !client.filesOnAnotherServer)

/** A client that takes torrents out with their files: what Transfers, Free up space and Delete remove from. */
export type FreeingClient = ClientInstance & Required<Pick<DownloadClient, "removal">>

export const canRemove = <C extends DownloadClient>(
  client: C
): client is C & Required<Pick<DownloadClient, "removal">> => client.removal !== undefined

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

export const torrentsWatchId = (id: InstanceId) => `${id}:torrents`

/** The watch of where a client has a download once it took all of it (`progressAfterRead`). */
export const finishedWatchId = (id: InstanceId) => `${id}:finished`

/**
 * How long after a download left a client's first list the second is sure to have been read since:
 * three of Quai Home's reads, a download moved from one to the other being in neither answer meanwhile.
 */
export const movedWithinMs = 15_000

/** What a client is asked about the downloads followed: one read, or two for one that moves them once taken. */
const progressReads = (client: ClientInstance, ids: ReadonlyArray<string>) => [
  { id: torrentsWatchId(client.id), read: client.progressRead(ids) },
  ...(client.progressAfterRead === undefined
    ? []
    : [{ id: finishedWatchId(client.id), read: client.progressAfterRead(ids) }])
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
  }>()
  /** When a client last had each download, epoch milliseconds: kept though it stops answering. */
  const lastSeenAt = new Map<string, number>()
  /** Missing from this watch's last answer about it, since when; undefined while it has it or didn't say. */
  const missingSince = (watchId: string, downloadId: string) => {
    const answer = answers.get(watchId)
    return answer?.asked.has(downloadId) === true && !answer.has.has(downloadId)
      ? answer.missingSince.get(downloadId)
      : undefined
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
      for (const id of has) lastSeenAt.set(id, now)
      answers.set(watchId, {
        asked: new Set(asked),
        has,
        missingSince: new Map(asked.filter((id) => !has.has(id)).map((id) => [id, before?.get(id) ?? now]))
      })
    },
    silent: (watchId: string) => {
      answers.delete(watchId)
    },
    /** Whether a client had it after that moment. */
    seenSince: (downloadId: string, since: number) => (lastSeenAt.get(downloadId) ?? Number.NEGATIVE_INFINITY) > since,
    /**
     * No client among `reached` that follows it has it, each having answered about it. A client that
     * moves a download once taken is read in two places, a few seconds apart: it has left the first
     * for `movedWithinMs` before it is missing from both.
     */
    inNone: (downloadId: string, reached: ReadonlyArray<ClientInstance>, now: number) => {
      const following = reached.filter((client) => client.follows(downloadId))
      return following.length > 0 && following.every((client) => {
        const left = missingSince(torrentsWatchId(client.id), downloadId)
        if (left === undefined) return false
        return client.progressAfterRead === undefined ||
          (now - left >= movedWithinMs && missingSince(finishedWatchId(client.id), downloadId) !== undefined)
      })
    }
  }
}
export type Presence = ReturnType<typeof makePresence>

/**
 * A grab no client has any more: replaced by another release, failed, or removed by hand or by
 * Cleanuparr. Only after a minute on the step, the time a client takes to add what was grabbed; and
 * never one that `mayBeElsewhere`: in a client taken out of Quai, which Quai no longer asks.
 */
export const removedDownloads = (
  activities: ReadonlyArray<Activity>,
  inNone: (downloadId: string) => boolean,
  now: number,
  mayBeElsewhere: (activity: Activity, downloadId: string) => boolean = () => false
): ReadonlyArray<FlowEvent> => {
  const gone = new Set(
    activities
      .filter((activity) =>
        activity.downloadId !== null && now - activity.enteredAt >= 60_000 &&
        !mayBeElsewhere(activity, activity.downloadId) && inNone(activity.downloadId)
      )
      .map((activity) => activity.downloadId!)
  )
  return [...gone].map((downloadId) => ({ type: "download.removed", downloadId, values: { detail: removedDetail } }))
}

/** The document of the download clients last reached, and when one of them last left. */
export const reachedClientsKey = "downloads/clients"
const ReachedClients = Schema.Struct({
  reached: Schema.Array(Schema.String),
  /** Epoch milliseconds. */
  takenOutAt: Schema.optionalKey(Schema.Finite)
})
type ReachedClients = typeof ReachedClients.Type
const decodeReached = Schema.decodeUnknownOption(ReachedClients)

/**
 * When a download client was last taken out of Quai, from those reached now: undefined when none
 * ever was. One reached at another address is another client: it may not have what the one before had. Kept as a home document: one taken out of Quai Home's variables is gone at its restart.
 */
export const makeTakenOut = (documents: Pick<HomeDocuments["Service"], "get" | "put">) => {
  let known: ReachedClients | undefined
  return (clients: ReadonlyArray<Pick<ClientInstance, "address" | "id">>): Effect.Effect<number | undefined> =>
    Effect.gen(function*() {
      const reached = clients.map(({ address, id }) => address === undefined ? id : `${id} ${address}`)
      known ??= Option.getOrUndefined(Option.flatMap(yield* documents.get(reachedClientsKey), decodeReached)) ??
        { reached: [] }
      const left = known.reached.some((id) => !reached.some((still) => still === id))
      if (left || reached.length !== known.reached.length) {
        const next = {
          ...known,
          reached: [...reached],
          ...(left ? { takenOutAt: yield* Clock.currentTimeMillis } : {})
        }
        yield* documents.put(reachedClientsKey, next)
        known = next
      }
      return known.takenOutAt
    }).pipe(Effect.orElseSucceed(() => known?.takenOutAt))
}
export type TakenOut = ReturnType<typeof makeTakenOut>

/**
 * A download client doesn't push: Quai Home reads the progress of the torrents every 5 s (its
 * fastest pace), only while a running activity's current step shows it, of every instance of every
 * download client it reaches: the one that has a download says its progress. `presence` is shared by
 * the home's clients: it says when none has a download any more.
 */
export const downloadProgress = (
  service: DownloadClientService,
  presence: Presence = makePresence(),
  takenOut: TakenOut = () => Effect.succeed(undefined)
): Integration => {
  /** The downloads a client is asked about: those it follows. */
  const hashesOf = (context: WatchContext, client: ClientInstance) =>
    [...new Set(downloading(context, [client]).map((activity) => activity.downloadId!))].sort()
  /** What each instance of this client is asked now, with the downloads it is asked about. */
  const askedNow = (context: WatchContext) =>
    downloadClientsOf(context).filter((client) => client.service === service).flatMap((client) => {
      const hashes = hashesOf(context, client)
      return hashes.length === 0 ? [] : progressReads(client, hashes).map((asked) => ({ ...asked, hashes }))
    })
  const removedNow = (context: WatchContext) =>
    Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const reached = downloadClientsOf(context)
      const takenOutAt = yield* takenOut(reached)
      return removedDownloads(
        downloading(context, reached),
        (id) => presence.inNone(id, reached, now),
        now,
        // On its step before a client left, and in none of those left since: the one that left may have it.
        (activity, downloadId) =>
          takenOutAt !== undefined && activity.enteredAt <= takenOutAt && !presence.seenSince(downloadId, takenOutAt)
      )
    })
  return {
    service,
    watcher: {
      watches: (context) => askedNow(context).map(({ id, read }) => watchOf(id, read, 5)),
      read: (snapshot, context) =>
        Effect.gen(function*() {
          const asked = askedNow(context).find(({ id }) => id === snapshot.watch.id)
          if (asked === undefined) return []
          const torrents = yield* readSnapshot(asked.read, snapshot)
          if (Option.isNone(torrents)) {
            presence.silent(asked.id)
            return []
          }
          presence.answered(asked.id, asked.hashes, torrents.value, yield* Clock.currentTimeMillis)
          return [...torrents.value.map(progressEvent), ...(yield* removedNow(context))]
        }),
      // An answer that stays the same isn't sent again: one gone within its first minute is only seen as time passes.
      // `presence` is every client's: the first one reached speaks for all.
      tick: (context) => downloadClientsOf(context)[0]?.service === service ? removedNow(context) : Effect.succeed([]),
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

export const connectionWatchId = (id: InstanceId) => `${id}:connection`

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
export const makeConnectionState = (client: Pick<ClientInstance, "id" | "name" | "notConnectable" | "instance">) => {
  /** `silenced`: ending next without a notification, the client no longer answering (Service down's). */
  const notConnectable = (since: number, { status, why }: ConnectionSaid, silenced: boolean): AlertState => {
    const title = client.name
    const detail = client.notConnectable[status]?.detail ??
      say("downloadClients.saysItIs", { title, status })
    return alertState("notConnectable", client.id, [{
      what: "notConnectable",
      title: say("downloadClients.notConnectable", { title }),
      detail: why === undefined ? detail : `${detail} ${why}`,
      over: silenced
        ? say("downloadClients.noLongerAnswers", { title })
        : say("downloadClients.connectableAgain", { title }),
      ...aboutInstance(client.id, client.instance),
      measure: { _tag: "NotConnectableSince", since },
      ...(silenced ? { silentOver: true } : {})
    }])
  }
  const state = makeLastingState<ConnectionSaid>({
    fine: (said) => said.status === "connected",
    going: notConnectable,
    over: alertState("notConnectable", client.id, [])
  })
  return {
    ...state,
    observe: (status: string | undefined, now: number, why?: string): ReadonlyArray<AlertState> =>
      state.observe(status === undefined ? undefined : { status, why }, now)
  }
}

/** Why peers can't reach a client, asked while they don't: what the VPN's forwarded port says. */
export type NotConnectableWhy = (
  client: ClientInstance,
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
export const downloadClientConnection = (service: DownloadClientService, why: NotConnectableWhy = noWhy) =>
  Effect.sync((): Integration => {
    /** Each instance's own, made as it is first read, with the client as last read: one renamed says its new name. */
    const states = new Map<
      InstanceId,
      { readonly client: ClientInstance; readonly state: ReturnType<typeof makeConnectionState> }
    >()
    const stateOf = (client: ClientInstance) => {
      const kept = states.get(client.id)
      if (kept !== undefined) {
        Object.assign(kept.client, client)
        return kept.state
      }
      const own = { ...client }
      const state = makeConnectionState(own)
      states.set(client.id, { client: own, state })
      return state
    }
    /** The instances of this client Quai Home reaches, with how each says its connection. */
    const watched = (context: WatchContext) =>
      downloadClientsOf(context).flatMap((client) =>
        client.service === service && client.connection !== undefined ? [{ client, connection: client.connection }] : []
      )
    const watchedBy = (watch: Watch, context: WatchContext) =>
      watched(context).find(({ client }) => connectionWatchId(client.id) === watch.id)
    return {
      service,
      alertWatcher: {
        watches: (context) =>
          context.alerts.notConnectable.enabled
            ? watched(context).map(({ client, connection }) =>
              watchOf(connectionWatchId(client.id), connection.read, connection.everySeconds)
            )
            : [],
        read: (snapshot, context) =>
          Effect.gen(function*() {
            const read = watchedBy(snapshot.watch, context)
            if (read === undefined) return []
            const state = stateOf(read.client)
            if (snapshot.status >= 500) return state.notAnswering()
            if (snapshot.status !== 200) return []
            const connection = yield* readSnapshot(read.connection.read, snapshot)
            const status = Option.getOrUndefined(connection)?.status
            const said = status === undefined || status === "connected"
              ? undefined
              : yield* why(read.client, context.services)
            return state.observe(status, yield* Clock.currentTimeMillis, said)
          }),
        failed: (watch, _reason, context) =>
          Effect.sync(() => {
            const read = watchedBy(watch, context)
            return read === undefined ? [] : stateOf(read.client).notAnswering()
          }),
        tick: (context) =>
          Effect.sync(() => {
            const reached = watched(context)
            // One taken out leaves nothing to the next under its number.
            for (const id of states.keys()) if (!reached.some(({ client }) => client.id === id)) states.delete(id)
            return reached.flatMap(({ client }) => stateOf(client).going())
          })
      },
      actions: {}
    }
  })

/**
 * Each download client's integrations, for all its instances: its torrents' progress, and its
 * connection when it says it, with `why` peers can't reach it when something can tell (the VPN).
 */
export const downloadClientIntegrations = (
  { takenOut, why = noWhy }: { readonly why?: NotConnectableWhy; readonly takenOut?: TakenOut } = {}
): Effect.Effect<ReadonlyArray<Integration>> =>
  Effect.gen(function*() {
    const presence = makePresence()
    const clients = Object.values(downloadClients)
    const connections = yield* Effect.all(
      clients.flatMap((client) =>
        client.connection === undefined ? [] : [downloadClientConnection(client.service, why)]
      )
    )
    return [...clients.map((client) => downloadProgress(client.service, presence, takenOut)), ...connections]
  })
