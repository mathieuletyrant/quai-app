import { Effect, Layer } from "effect"
import { HomeDocuments } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { arrHealth } from "./arrHealth.ts"
import { cleanuparr } from "./cleanuparr.ts"
import { disk } from "./disk.ts"
import { downloadClientIntegrations, makeTakenOut } from "./downloadClients.ts"
import { gluetun, notConnectableWhy } from "./gluetun.ts"
import { health } from "./health.ts"
import { Integrations } from "./Integration.ts"
import { mediaServerIntegrations } from "./mediaServers.ts"
import { radarr } from "./radarr.ts"
import { reclaimerrGone } from "./reclaimerrGone.ts"
import { Seerr, seerr } from "./seerr.ts"
import { sonarr } from "./sonarr.ts"
import { spotarrShares } from "./spotarrShares.ts"

/**
 * The integrations of this Cloud, and the Seerr requests they share with the Requests list. Adding a
 * service: write its integration, list it here.
 */
export const IntegrationsLive = Layer.effect(
  Integrations,
  Effect.map(
    Effect.all([
      Effect.all([radarr, sonarr]),
      Effect.gen(function*() {
        const why = notConnectableWhy(yield* HomeReads)
        return yield* downloadClientIntegrations({ why, takenOut: makeTakenOut(yield* HomeDocuments) })
      }),
      mediaServerIntegrations,
      Effect.all([
        seerr,
        health,
        cleanuparr,
        disk,
        arrHealth,
        reclaimerrGone,
        gluetun,
        spotarrShares
      ])
    ]),
    (groups) => groups.flat()
  )
).pipe(Layer.provideMerge(Seerr.layer))
