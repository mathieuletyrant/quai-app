import { type MediaServerService, MediaServerService as MediaServerServices } from "@quai/api"
import { Effect } from "effect"
import { jellyfinServer } from "./jellyfin.ts"
import { type MediaServer, mediaServerIntegration } from "./mediaServer.ts"
import { plexServer } from "./plex.ts"

/** Every media server Quai reads, by its service. */
export const mediaServers: Readonly<Record<MediaServerService, MediaServer>> = {
  jellyfin: jellyfinServer,
  plex: plexServer
}

/**
 * The home's media servers: every one Quai Home reaches, in `MediaServerService`'s order. A home
 * may have both, so both are read: what plays on either, a title ready once either has it, what
 * was watched on both.
 */
export const mediaServersOf = (services: ReadonlyArray<string>): ReadonlyArray<MediaServer> =>
  MediaServerServices.literals.filter((candidate) => services.includes(candidate)).map((service) =>
    mediaServers[service]
  )

/** Each media server's integration: its playbacks and their buttons, the titles awaited on it. */
export const mediaServerIntegrations = Effect.all(Object.values(mediaServers).map(mediaServerIntegration))
