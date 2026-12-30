import {
  type ActiveAlerts,
  type AlertKind,
  type AlertSettings,
  appReads,
  type Flow,
  type HomeAlertSettings,
  isDownloadedEvent,
  isInstanceId,
  isLaterDownloadClient,
  isLaterInstance,
  isLaterMediaServer,
  isMaintainerrService,
  isNoWebhookAlertKind,
  isSiloService,
  isSpottingService,
  isSubtitlesService,
  isUsenetClient,
  isVpnAlertKind,
  isVpnService,
  type Machine,
  type MediaFile,
  type ServiceInstance,
  type TitleDetail
} from "@quai/api"
import { Context } from "effect"
import { instanceField } from "../home/Instances.ts"

/** What the app asking can read (`appReadsHeader`). Outside a request of the app, everything. */
export interface AppReads {
  /** The download clients added after qBittorrent. */
  readonly downloadClients: boolean
  /** The media servers added after Jellyfin. */
  readonly mediaServers: boolean
  /** The VPN: Gluetun, the VPN down alert and its button. */
  readonly vpn: boolean
  /** The subtitles: Bazarr. */
  readonly subtitles: boolean
  /** Silo, a media server added after Plex. */
  readonly silo: boolean
  /** The No webhook alert. */
  readonly noWebhook: boolean
  /** Maintainerr, its planned deletions with it. */
  readonly maintainerr: boolean
  /** Downloaded, a flow's event. */
  readonly downloaded: boolean
  /** The players and the viewers a playback flow follows, in its filter. */
  readonly flowFollows: boolean
  /** Spotarr, among the services. */
  readonly spotarr: boolean
  /** The Usenet download clients, SABnzbd and NZBGet, added after rTorrent. */
  readonly usenetClients: boolean
  /** The machine's temperature, now and in its hours. */
  readonly machineTemperature: boolean
  /** A service's container, on its state: Restart. */
  readonly restart: boolean
  /** The files of a title's page: their names, and that an interactive search can replace them. */
  readonly titleFiles: boolean
  /** The collection a movie is part of, on its page and in its title info. */
  readonly collections: boolean
  /** A service's instances after its first, and their names. */
  readonly instances: boolean
}

export const AppReads = Context.Reference<AppReads>("quai/AppReads", {
  defaultValue: () => ({
    downloadClients: true,
    mediaServers: true,
    vpn: true,
    subtitles: true,
    silo: true,
    noWebhook: true,
    maintainerr: true,
    downloaded: true,
    flowFollows: true,
    spotarr: true,
    usenetClients: true,
    machineTemperature: true,
    restart: true,
    titleFiles: true,
    collections: true,
    instances: true
  })
})

/** What a request's header says the app reads; an app from before sends none. */
export const appReadsOf = (header: string | undefined): AppReads => {
  const named = (header ?? "").split(",").map((name) => name.trim())
  return {
    downloadClients: named.includes(appReads.downloadClients),
    mediaServers: named.includes(appReads.mediaServers),
    vpn: named.includes(appReads.vpn),
    subtitles: named.includes(appReads.subtitles),
    silo: named.includes(appReads.silo),
    noWebhook: named.includes(appReads.noWebhook),
    maintainerr: named.includes(appReads.maintainerr),
    downloaded: named.includes(appReads.downloaded),
    flowFollows: named.includes(appReads.flowFollows),
    spotarr: named.includes(appReads.spotarr),
    usenetClients: named.includes(appReads.usenetClients),
    machineTemperature: named.includes(appReads.machineTemperature),
    restart: named.includes(appReads.restart),
    titleFiles: named.includes(appReads.titleFiles),
    collections: named.includes(appReads.collections),
    instances: named.includes(appReads.instances)
  }
}

/** Whether the app can read this service among a list's values. */
export const readable = (reads: AppReads) => (service: string): boolean =>
  (reads.downloadClients || !isLaterDownloadClient(service)) &&
  (reads.mediaServers || !isLaterMediaServer(service)) &&
  (reads.vpn || !isVpnService(service)) &&
  (reads.subtitles || !isSubtitlesService(service)) &&
  (reads.silo || !isSiloService(service)) &&
  (reads.maintainerr || !isMaintainerrService(service)) &&
  (reads.spotarr || !isSpottingService(service)) &&
  (reads.usenetClients || !isUsenetClient(service))

/** Whether the app can read this kind of alert among a list's values. */
export const readableKind = (reads: AppReads) => (kind: AlertKind): boolean =>
  (reads.vpn || !isVpnAlertKind(kind)) && (reads.noWebhook || !isNoWebhookAlertKind(kind))

/** The entries whose service the app can read: one it can't would fail its whole answer. */
export const readableOnly = <A extends { readonly service: string }>(
  reads: AppReads,
  entries: ReadonlyArray<A>
): ReadonlyArray<A> => entries.filter((entry) => readable(reads)(entry.service))

/**
 * Temporary (docs/temporary-code.md): the entries as the app can read them. An app from before several
 * instances of a service knows the first alone, by its service, and refuses the whole answer for a field
 * it doesn't know.
 */
export const readableInstances = <A extends { readonly instance?: ServiceInstance }>(
  reads: AppReads,
  entries: ReadonlyArray<A>
): ReadonlyArray<A | Omit<A, "instance">> =>
  reads.instances
    ? entries
    : entries.flatMap(({ instance, ...entry }) => instance !== undefined && isLater(instance) ? [] : [entry])

/**
 * The services of `silent`, the instances that didn't answer, as the app can read them. Temporary
 * (docs/temporary-code.md): an app from before several instances hears of the first alone.
 */
export const readableSilent = <S extends string>(
  reads: AppReads,
  services: ReadonlyArray<S>,
  silent: ReadonlyArray<string>
): ReadonlyArray<S> =>
  services.filter((service) => readable(reads)(service) && (reads.instances || silent.includes(service)))

/**
 * What didn't answer, without the names an app from before several instances can't read. Temporary
 * (docs/temporary-code.md).
 */
export const readableNames = <A extends { readonly unavailableNames?: unknown }>(reads: AppReads, list: A): A => {
  if (reads.instances) return list
  const { unavailableNames: _, ...rest } = list
  return rest as A
}

const isLater = ({ id }: ServiceInstance) => isInstanceId(id) && isLaterInstance(id)

/**
 * The alerts as the app can read them: an alert about a service it can't read stays, without its
 * source (its title says it); so does one about an instance it can't tell from the first (Restart on it
 * would restart the first); the services reached, without those it can't read. An alert of a kind it can't read
 * (VPN down, No webhook) is left out, and that kind from the ones the home watches.
 */
export const readableAlerts = (reads: AppReads, alerts: ActiveAlerts): ActiveAlerts => ({
  ...alerts,
  items: alerts.items.filter((alert) => readableKind(reads)(alert.kind)).map(
    ({ instance, source, ...alert }) => {
      if (source === undefined || !readable(reads)(source)) return alert
      if (reads.instances) return { ...alert, source, ...instanceField(instance) }
      return instance !== undefined && isLater(instance) ? alert : { ...alert, source }
    }
  ),
  enabled: alerts.enabled.filter(readableKind(reads)),
  ...(alerts.services === undefined ? {} : { services: alerts.services.filter(readable(reads)) })
})

/** The home's alert settings as the app can read them: without a kind it doesn't read, which would fail its answer. */
export const readableAlertSettings = (reads: AppReads, settings: HomeAlertSettings): AlertSettings => {
  const { noWebhook, vpnDown, ...read } = settings
  return { ...read, ...(reads.vpn ? { vpnDown } : {}), ...(reads.noWebhook ? { noWebhook } : {}) }
}

/**
 * The kinds an iPhone is notified of as its app sent them, with those it can't read as they were:
 * an app from before lists every kind it knows, which says nothing of the others.
 */
export const notifiedWithUnread = (
  reads: AppReads,
  sent: ReadonlyArray<AlertKind>,
  were: ReadonlyArray<AlertKind>
): ReadonlyArray<AlertKind> => [...sent, ...were.filter((kind) => !readableKind(reads)(kind) && !sent.includes(kind))]

/** The catalog's events the app can read: without Downloaded for an app from before, whose answer it would fail. */
export const readableEvents = <A extends { readonly type: string }>(
  reads: AppReads,
  events: ReadonlyArray<A>
): ReadonlyArray<A> => reads.downloaded ? events : events.filter((event) => !isDownloadedEvent(event.type))

/**
 * A flow's filter as the app can read it: without the players and the viewers it follows for an
 * app from before, whose whole list of flows they would fail.
 */
export const readableFollows = <F extends Pick<Flow, "filter">>(reads: AppReads, flow: F): F => {
  if (reads.flowFollows || (flow.filter.players === undefined && flow.filter.viewers === undefined)) return flow
  const { players: _players, viewers: _viewers, ...filter } = flow.filter
  return { ...flow, filter }
}

/**
 * A flow as the app can read it. An app from before reads a step on Downloaded as on Imported, the
 * event that step had before (what it saves back is read on Downloaded again: `onDownloaded`); in
 * a flow that has a step on Imported too, the step on Downloaded is left out.
 */
export const readableFlow = <F extends Pick<Flow, "steps">>(reads: AppReads, flow: F): F => {
  if (reads.downloaded || !flow.steps.some((step) => isDownloadedEvent(step.on))) return flow
  const hasImported = flow.steps.some((step) => step.on === "media.imported")
  return {
    ...flow,
    steps: hasImported
      ? flow.steps.filter((step) => !isDownloadedEvent(step.on))
      : flow.steps.map((step) => isDownloadedEvent(step.on) ? { ...step, on: "media.imported" as const } : step)
  }
}

/**
 * Temporary (docs/temporary-code.md): the machine as the app can read it. An app from before its
 * temperature refuses the whole answer for a field it doesn't know, and its tile would go.
 */
export const readableMachine = (reads: AppReads, machine: Machine): Machine => {
  if (reads.machineTemperature) return machine
  const without = <A extends { readonly temperature?: number }>({ temperature: _, ...read }: A) => read
  return {
    ...(machine.now === undefined ? {} : { now: without(machine.now) }),
    hours: machine.hours.map(without)
  }
}

/**
 * Temporary (docs/temporary-code.md): a title's page, or its title info, as the app can read it. An app from
 * before collections refuses the whole answer for a field it doesn't know.
 */
export const readableCollection = <A extends { readonly collection?: unknown }>(reads: AppReads, title: A): A => {
  if (reads.collections) return title
  const { collection: _, ...rest } = title
  return rest as A
}

/**
 * Temporary (docs/temporary-code.md): a title's page as the app can read it. An app from before its files'
 * names refuses the whole page for a field it doesn't know.
 */
export const readableTitle = (reads: AppReads, { replaceable, ...title }: TitleDetail): TitleDetail => {
  if (reads.titleFiles) return { ...title, ...(replaceable === undefined ? {} : { replaceable }) }
  const nameless = ({ name: _, ...file }: MediaFile): MediaFile => file
  return {
    ...title,
    ...(title.file === undefined ? {} : { file: nameless(title.file) }),
    ...(title.seasons === undefined ? {} : {
      seasons: title.seasons.map((season) => ({
        ...season,
        ...(season.episodes === undefined ? {} : {
          episodes: season.episodes.map((episode) =>
            episode.file === undefined ? episode : { ...episode, file: nameless(episode.file) }
          )
        })
      }))
    })
  }
}
