import { type MediaServerService, MediaServerService as MediaServerServices } from "@quai/api"
import { Effect } from "effect"
import { jellyfinServer } from "./jellyfin.ts"
import { type MediaServer, mediaServerIntegration } from "./mediaServer.ts"
import { plexServer } from "./plex.ts"
import { siloServer } from "./silo.ts"

/** Every media server Quai reads, by its service. */
export const mediaServers: Readonly<Record<MediaServerService, MediaServer>> = {
  jellyfin: jellyfinServer,
  plex: plexServer,
  silo: siloServer
}

/**
 * The home's media servers: every one Quai Home reaches, in `MediaServerService`'s order. A home
 * may have several, so each is read: what plays on any, a title ready once any has it, what was
 * watched on all.
 */
export const mediaServersOf = (services: ReadonlyArray<string>): ReadonlyArray<MediaServer> =>
  MediaServerServices.literals.filter((candidate) => services.includes(candidate)).map((service) =>
    mediaServers[service]
  )

/** Each media server's integration: its playbacks and their buttons, the titles awaited on it. */
export const mediaServerIntegrations = Effect.all(Object.values(mediaServers).map(mediaServerIntegration))
