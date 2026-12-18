import { Effect, Layer } from "effect"
import { HomeReads } from "../home/HomeReads.ts"
import { arrHealth } from "./arrHealth.ts"
import { cleanuparr } from "./cleanuparr.ts"
import { disk } from "./disk.ts"
import { downloadClientIntegrations } from "./downloadClients.ts"
import { gluetun, notConnectableWhy } from "./gluetun.ts"
import { health } from "./health.ts"
import { Integrations } from "./Integration.ts"
import { mediaServerIntegrations } from "./mediaServers.ts"
import { radarr } from "./radarr.ts"
import { reclaimerrGone } from "./reclaimerrGone.ts"
import { releases } from "./releases.ts"
import { Seerr, seerr } from "./seerr.ts"
import { sonarr } from "./sonarr.ts"

/**
 * The integrations of this Cloud, and the Seerr requests they share with the Requests list. Adding a
 * service: write its integration, list it here.
 */
export const IntegrationsLive = Layer.effect(
  Integrations,
  Effect.map(
    Effect.all([
      Effect.all([radarr, sonarr]),
      Effect.flatMap(HomeReads, (reads) => downloadClientIntegrations(notConnectableWhy(reads))),
      mediaServerIntegrations,
      Effect.all([
        seerr,
        releases,
        health,
        cleanuparr,
        disk,
        arrHealth,
        reclaimerrGone,
        gluetun
      ])
    ]),
    (groups) => groups.flat()
  )
).pipe(Layer.provideMerge(Seerr.layer))
