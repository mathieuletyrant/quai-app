import {
  DownloadClientService,
  MediaServerService,
  SeedingClientService,
  SpottingService,
  SubtitlesService,
  VpnService
} from "./Service.ts"

/**
 * What the app says it can read, with each request: the app's client is generated from the
 * contract and reads a list of values strictly, so a value added since its release would fail the
 * whole answer. A newer app names what it reads here, comma separated; without it, the answer is
 * as an app from before reads it.
 */
export const appReadsHeader = "x-quai-reads"

/**
 * The download clients added after qBittorrent (`downloadClients`): Transmission and the ones after
 * it. The media servers added after Jellyfin (`mediaServers`): Plex, and the ones after it. Silo (`silo`),
 * added after Plex. The VPN (`vpn`): Gluetun, the
 * VPN down alert and its button. The subtitles (`subtitles`): Bazarr. The No webhook alert
 * (`noWebhook`). Maintainerr (`maintainerr`), whose planned deletions an app from before reads only
 * Reclaimerr's of. Downloaded (`downloaded`), a flow's event an app from before reads as Imported. The players and
 * the viewers a playback flow follows (`flowFollows`), in its filter: an app from before reads a filter of nothing else.
 * Spotarr (`spotarr`), among the services. The Library's pull (`libraryPull`): not something read, but
 * an app that says it asks `read=now` when its Library is pulled; one from before can't. The Usenet download clients (`usenetClients`): SABnzbd and NZBGet,
 * added after rTorrent. A service's container (`restart`), on its state: an app from before reads a state's fields strictly too.
 * The machine's temperature (`machineTemperature`), in the Machine tile's answer. The files of a title's page
 * (`titleFiles`): their names, and that an interactive search can replace them. A movie's
 * collection (`collections`), on its page and in its title info. A service's instances after its first, and
 * their names (`instances`).
 */
export const appReads = {
  downloadClients: "downloadClients",
  mediaServers: "mediaServers",
  vpn: "vpn",
  subtitles: "subtitles",
  silo: "silo",
  maintainerr: "maintainerr",
  noWebhook: "noWebhook",
  downloaded: "downloaded",
  flowFollows: "flowFollows",
  spotarr: "spotarr",
  libraryPull: "libraryPull",
  usenetClients: "usenetClients",
  machineTemperature: "machineTemperature",
  restart: "restart",
  titleFiles: "titleFiles",
  collections: "collections",
  instances: "instances"
} as const

/** A download client an app from before `appReads.downloadClients` can't read: every one but qBittorrent. */
export const isLaterDownloadClient = (service: string): boolean =>
  service !== "qbittorrent" && DownloadClientService.literals.some((client) => client === service)

/** A media server an app from before `appReads.mediaServers` can't read: every one but Jellyfin. */
export const isLaterMediaServer = (service: string): boolean =>
  service !== "jellyfin" && MediaServerService.literals.some((server) => server === service)

/** A media server an app from before `appReads.silo` can't read, though it reads Plex: Silo. */
export const isSiloService = (service: string): boolean => service === "silo"

/** The service an app from before `appReads.maintainerr` can't read: Maintainerr. */
export const isMaintainerrService = (service: string): boolean => service === "maintainerr"

/** A service that keeps the VPN, which an app from before `appReads.vpn` can't read: Gluetun. */
export const isVpnService = (service: string): boolean => VpnService.literals.some((vpn) => vpn === service)

/** A service that finds subtitles, which an app from before `appReads.subtitles` can't read: Bazarr. */
export const isSubtitlesService = (service: string): boolean =>
  SubtitlesService.literals.some((subtitles) => subtitles === service)

/**
 * A service that spots titles, which an app from before `appReads.spotarr` can't read: Spotarr.
 * Temporary (docs/temporary-code.md).
 */
export const isSpottingService = (service: string): boolean =>
  SpottingService.literals.some((spotting) => spotting === service)

/**
 * A download client an app from before `appReads.usenetClients` can't read, though it reads the
 * torrent clients: one that doesn't seed, SABnzbd or NZBGet. Temporary (docs/temporary-code.md).
 */
export const isUsenetClient = (service: string): boolean =>
  DownloadClientService.literals.some((client) => client === service) &&
  !SeedingClientService.literals.some((client) => client === service)

/** The alert kinds an app from before `appReads.vpn` can't read. */
export const isVpnAlertKind = (kind: string): boolean => kind === "vpnDown"

/** The alert kind an app from before `appReads.noWebhook` can't read. */
export const isNoWebhookAlertKind = (kind: string): boolean => kind === "noWebhook"

/** The event an app from before `appReads.downloaded` can't read: Downloaded. */
export const isDownloadedEvent = (type: string): boolean => type === "media.downloaded"
