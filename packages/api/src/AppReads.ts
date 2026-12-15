import { DownloadClientService, MediaServerService } from "./Service.ts"

/**
 * What the app says it can read, with each request: the app's client is generated from the
 * contract and reads a list of values strictly, so a value added since its release would fail the
 * whole answer. A newer app names what it reads here, comma separated; without it, the answer is
 * as an app from before reads it.
 */
export const appReadsHeader = "x-quai-reads"

/**
 * The download clients added after qBittorrent (`downloadClients`): Transmission and the ones after
 * it. The media servers added after Jellyfin (`mediaServers`): Plex.
 */
export const appReads = { downloadClients: "downloadClients", mediaServers: "mediaServers" } as const

/** A download client an app from before `appReads.downloadClients` can't read: every one but qBittorrent. */
export const isLaterDownloadClient = (service: string): boolean =>
  service !== "qbittorrent" && DownloadClientService.literals.some((client) => client === service)

/** A media server an app from before `appReads.mediaServers` can't read: every one but Jellyfin. */
export const isLaterMediaServer = (service: string): boolean =>
  service !== "jellyfin" && MediaServerService.literals.some((server) => server === service)
