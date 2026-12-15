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
  "jellyfin",
  "reclaimerr",
  "seerr",
  "cleanuparr",
  "prowlarr"
])
export type Service = typeof Service.Type

/** The download clients (GLOSSARY) Quai reads: a home has one of them. */
export const DownloadClientService = Service.pick(["qbittorrent", "transmission"])
export type DownloadClientService = typeof DownloadClientService.Type
