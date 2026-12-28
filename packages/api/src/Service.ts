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
 * The download clients (GLOSSARY) Quai reads: the torrent clients, and SABnzbd for Usenet. A home may
 * have several: every one Quai Home reaches is read. A torrent client takes a login (a user name and a
 * password, either of which it may do without) where the other services, SABnzbd among them, take a key.
 */
export const DownloadClientService = Service.pick(["qbittorrent", "transmission", "deluge", "rtorrent", "sabnzbd"])
export type DownloadClientService = typeof DownloadClientService.Type

/**
 * The download clients that seed what they finished: the torrent ones. Only their finished torrents
 * are read (seed cleanups, Free up space, a title's torrents, the ratios); SABnzbd, on Usenet, has none.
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
