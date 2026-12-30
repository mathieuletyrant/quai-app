import { Schema } from "effect"

/**
 * The services: the apps of the media stack Quai talks to through Quai Home. Every other list of
 * services picks from this one (and keeps its own identifier, so the contract stays as it is).
 */
export const Service = Schema.Literals([
  "radarr",
  "sonarr",
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent",
  "sabnzbd",
  "nzbget",
  "jellyfin",
  "plex",
  "silo",
  "reclaimerr",
  "maintainerr",
  "seerr",
  "cleanuparr",
  "prowlarr",
  "gluetun",
  "bazarr",
  "spotarr"
])
export type Service = typeof Service.Type

/**
 * The download clients (GLOSSARY) Quai reads: the torrent clients, and SABnzbd and NZBGet for Usenet.
 * A home may have several: every one Quai Home reaches is read. Each takes a login (a user name and a
 * password, either of which it may do without) where the other services take a key, but SABnzbd,
 * which takes a key too.
 */
export const DownloadClientService = Service.pick([
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent",
  "sabnzbd",
  "nzbget"
])
export type DownloadClientService = typeof DownloadClientService.Type

/** The numbers of a service's instances (GLOSSARY) after its first, which has none: nine of a service at most. */
export const instanceNumbers = [2, 3, 4, 5, 6, 7, 8, 9] as const

/**
 * An instance (GLOSSARY) as Quai addresses it: the first of a service by the service's own id, the
 * next ones by it and their number (`qbittorrent-2`). Only the download clients have several.
 */
export type InstanceId = Service | `${DownloadClientService}-${(typeof instanceNumbers)[number]}`

/** A service's instances that a home can have, in order: the first alone for one that has no other. */
export const instanceIdsOf = (service: Service): ReadonlyArray<InstanceId> => {
  const client = DownloadClientService.literals.find((candidate) => candidate === service)
  return client === undefined
    ? [service]
    : [client, ...instanceNumbers.map((number): InstanceId => `${client}-${number}`)]
}

/** Every instance a home can have, in the services' order. */
export const instanceIds: ReadonlyArray<InstanceId> = Service.literals.flatMap(instanceIdsOf)
export const InstanceId = Schema.Literals(instanceIds)
/** The longest name an instance takes: it sits beside a torrent's on an iPhone. */
export const longestInstanceName = 30
export const isInstanceId = Schema.is(InstanceId)

/** The service an instance is of. */
export const serviceOf = (instance: InstanceId): Service => instance.replace(/-\d$/, "") as Service

/** An instance after its service's first: what the apps from before several instances never heard of. */
export const isLaterInstance = (instance: InstanceId): boolean => serviceOf(instance) !== instance

/**
 * An instance as the app tells it from the service's others: its id, and its name. Absent, wherever
 * it is optional, for a service's first instance that the user didn't name: its service's name says it (a `Torrent` says it all the same).
 */
export const ServiceInstance = Schema.Struct({
  /** `qbittorrent-2`: what an action on it sends back. */
  id: Schema.String,
  /** The user's, or the service's with its number: "Seedbox", "qBittorrent 2". */
  name: Schema.String
}).annotate({ identifier: "ServiceInstance" })
export type ServiceInstance = typeof ServiceInstance.Type

/**
 * The services that take a login rather than a key: the download clients but SABnzbd, which takes a
 * key, and Maintainerr, whose API has no key (a login is then the one of a web server in front of it).
 */
export const takesLogin = (service: string): service is Exclude<DownloadClientService, "sabnzbd"> | "maintainerr" =>
  service === "maintainerr" ||
  (service !== "sabnzbd" && DownloadClientService.literals.some((client) => client === service))

/**
 * The download clients that seed what they finished: the torrent ones. Only their finished torrents
 * are read (seed cleanups, Free up space, a title's torrents, the ratios); SABnzbd and NZBGet, on
 * Usenet, have none.
 */
export const SeedingClientService = DownloadClientService.pick(["qbittorrent", "transmission", "deluge", "rtorrent"])
export type SeedingClientService = typeof SeedingClientService.Type

/**
 * The media servers (GLOSSARY) Quai reads. A home may have several: every one Quai Home reaches is
 * read. Each takes a key (Plex's is its token, Silo's an administrator's API key).
 */
export const MediaServerService = Service.pick(["jellyfin", "plex", "silo"])
export type MediaServerService = typeof MediaServerService.Type

/**
 * The services that plan deletions (GLOSSARY: Planned deletion): Reclaimerr and Maintainerr. A home
 * may have both: each is read.
 */
export const PlannedDeletionServiceName = Service.pick(["reclaimerr", "maintainerr"])
export type PlannedDeletionServiceName = typeof PlannedDeletionServiceName.Type

/**
 * The services that keep the VPN (GLOSSARY) the download client goes out through: Gluetun. It takes
 * a key, the one a role of its control server gives.
 */
export const VpnService = Service.pick(["gluetun"])
export type VpnService = typeof VpnService.Type

/** The services that find the library's subtitles (GLOSSARY): Bazarr. It takes a key. */
export const SubtitlesService = Service.pick(["bazarr"])
export type SubtitlesService = typeof SubtitlesService.Type

/** The services that spot the title behind a link (GLOSSARY: Spotted): Spotarr. It takes a key, its API token. */
export const SpottingService = Service.pick(["spotarr"])
export type SpottingService = typeof SpottingService.Type

/** An instance's variables, between `QUAI_` and what each says: `QBITTORRENT_2` for `QUAI_QBITTORRENT_2_URL`. */
export const variablePrefix = (id: InstanceId) => id.toUpperCase().replace("-", "_")

/** What a variable says of an instance beside its address and login, by the setting it holds: how each name ends. */
const variableEndings = {
  name: "NAME",
  filesOnAnotherServer: "FILES_ON_ANOTHER_SERVER",
  webUrl: "WEB_URL",
  publicUrl: "PUBLIC_URL",
  accessHeaders: "HEADERS"
} as const
export type EnvironmentSetting = keyof typeof variableEndings

/** The variable that sets this of an instance on Quai Home: `QUAI_QBITTORRENT_2_NAME`. */
export const variableOf = (id: InstanceId, setting: EnvironmentSetting) =>
  `QUAI_${variablePrefix(id)}_${variableEndings[setting]}`
