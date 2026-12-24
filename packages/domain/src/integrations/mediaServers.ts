import { type MediaServerService, MediaServerService as MediaServerServices } from "@quai/api"
import { Effect, type Option } from "effect"
import { HomeReads, type Read } from "../home/HomeReads.ts"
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

/**
 * One read of each of the home's media servers, in their order: None for one that didn't answer,
 * nothing while the home is offline or has no media server.
 */
export const readOfEach = <A>(
  readOf: (server: MediaServer) => Read<A>
): Effect.Effect<ReadonlyArray<Option.Option<A>>, never, HomeReads> =>
  Effect.gen(function*() {
    const reads = yield* HomeReads
    const servers = mediaServersOf(yield* reads.services)
    return yield* Effect.forEach(servers, (server) => reads.read(readOf(server)), { concurrency: "unbounded" })
  }).pipe(Effect.catchTag("HomeOffline", () => Effect.succeed([])))

/** Each media server's integration: its playbacks and their buttons, the titles awaited on it. */
export const mediaServerIntegrations = Effect.all(Object.values(mediaServers).map(mediaServerIntegration))
