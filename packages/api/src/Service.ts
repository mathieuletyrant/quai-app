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
  "jellyfin",
  "plex",
  "reclaimerr",
  "seerr",
  "cleanuparr",
  "prowlarr"
])
export type Service = typeof Service.Type

/**
 * The download clients (GLOSSARY) Quai reads, all torrent clients. A home may have several: every one
 * Quai Home reaches is read. Each takes a login (a user name and a password, either of which it may do
 * without) where the other services take a key.
 */
export const DownloadClientService = Service.pick(["qbittorrent", "transmission", "deluge", "rtorrent"])
export type DownloadClientService = typeof DownloadClientService.Type

/**
 * The media servers (GLOSSARY) Quai reads. A home may have both: every one Quai Home reaches is
 * read. Each takes a key (Plex's is its token).
 */
export const MediaServerService = Service.pick(["jellyfin", "plex"])
export type MediaServerService = typeof MediaServerService.Type
