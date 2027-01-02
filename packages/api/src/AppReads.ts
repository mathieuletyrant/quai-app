import type { AlertKind } from "./Activity.ts"
import type { Service } from "./Service.ts"

/**
 * What the app says it can read, with each request: the app's client is generated from the
 * contract and reads a list of values strictly, so a value added since its release would fail the
 * whole answer. A newer app names what it reads here, comma separated; without it, the answer is
 * as an app from before reads it.
 */
export const appReadsHeader = "x-quai-reads"

/** Everything an app can name in `appReadsHeader`, each by its own name. */
export const appReads = {
  /** The download clients added after qBittorrent: Transmission and the ones after it. */
  downloadClients: "downloadClients",
  /** The media servers added after Jellyfin: Plex and the ones after it. */
  mediaServers: "mediaServers",
  /** The VPN: Gluetun, the VPN down alert and its button. */
  vpn: "vpn",
  /** The subtitles: Bazarr. */
  subtitles: "subtitles",
  /** Silo, a media server added after Plex. */
  silo: "silo",
  /** Maintainerr, its planned deletions with it: an app from before reads only Reclaimerr's. */
  maintainerr: "maintainerr",
  /** The No webhook alert. */
  noWebhook: "noWebhook",
  /** Downloaded, a flow's event an app from before reads as Imported. */
  downloaded: "downloaded",
  /** The players and the viewers a playback flow follows: an app from before reads a filter of nothing else. */
  flowFollows: "flowFollows",
  /** Spotarr, among the services. */
  spotarr: "spotarr",
  /** Not something read: the app says it asks `read=now` when its Library is pulled; one from before can't. */
  libraryPull: "libraryPull",
  /** The Usenet download clients, SABnzbd and NZBGet, added after rTorrent. */
  usenetClients: "usenetClients",
  /** The machine's temperature, now and in its hours, in the Machine tile's answer. */
  machineTemperature: "machineTemperature",
  /** A service's container, on its state (Restart): an app from before reads a state's fields strictly too. */
  restart: "restart",
  /** The files of a title's page: their names, and that an interactive search can replace them. */
  titleFiles: "titleFiles",
  /** The collection a movie is part of, on its page and in its title info. */
  collections: "collections",
  /** A service's instances after its first, and their names. */
  instances: "instances",
  /** Usenet job stages and the clients whose processing jobs could not be read. */
  jobStages: "jobStages",
  /** What a release's page shows: its link, freeleech, its group, internal, its edition. */
  releasePage: "releasePage"
} as const
export type AppRead = keyof typeof appReads

/**
 * What an app must say it reads to be given each service; nothing for those every app reads. A
 * service added to Quai is unknown to the apps before it: it takes a new name in `appReads`.
 */
export const readsOfService: Readonly<Record<Service, ReadonlyArray<AppRead>>> = {
  radarr: [],
  sonarr: [],
  qbittorrent: [],
  transmission: ["downloadClients"],
  deluge: ["downloadClients"],
  rtorrent: ["downloadClients"],
  // Temporary (docs/temporary-code.md): `usenetClients`.
  sabnzbd: ["downloadClients", "usenetClients"],
  nzbget: ["downloadClients", "usenetClients"],
  jellyfin: [],
  plex: ["mediaServers"],
  silo: ["mediaServers", "silo"],
  reclaimerr: [],
  maintainerr: ["maintainerr"],
  seerr: [],
  cleanuparr: [],
  prowlarr: [],
  gluetun: ["vpn"],
  bazarr: ["subtitles"],
  // Temporary (docs/temporary-code.md).
  spotarr: ["spotarr"]
}

/** What an app must say it reads to be given each kind of alert, as `readsOfService`. */
export const readsOfAlertKind: Readonly<Record<AlertKind, ReadonlyArray<AppRead>>> = {
  serviceDown: [],
  diskLow: [],
  arrHealth: [],
  notConnectable: [],
  vpnDown: ["vpn"],
  noWebhook: ["noWebhook"]
}
