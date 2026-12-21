import { type ActiveAlert, HomeOffline, type HomeProtocol, type ServicesOverview, type ServiceState } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { Alerts } from "../alerts/Alerts.ts"
import { HomeLink, offlineMessage, type WebUrls } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { healthReads } from "../integrations/arrHealth.ts"
import { bazarrStatusRead } from "../integrations/bazarr.ts"
import { strikesRead } from "../integrations/cleanuparr.ts"
import { downloadClients } from "../integrations/downloadClients.ts"
import { publicIpRead, readForwardedPort, vpnDetails, vpnStateOf, vpnStatusRead } from "../integrations/gluetun.ts"
import { mediaServers } from "../integrations/mediaServers.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { candidatesRead } from "../integrations/reclaimerr.ts"
import { pendingRead } from "../integrations/seerr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"

/**
 * The read that says whether each service answers, in the tile's order. Each is one the Home
 * already makes (the library, the requests, To fix, Upcoming, the Transfers tile): within a minute,
 * a kept answer serves it.
 */
export const answerReads: ReadonlyArray<Read<unknown>> = [
  radarrMoviesRead,
  sonarrSeriesRead,
  healthReads.prowlarr,
  ...Object.values(downloadClients).map((client) => client.transferRead),
  ...Object.values(mediaServers).map((server) => server.playingRead),
  pendingRead,
  candidatesRead,
  strikesRead,
  bazarrStatusRead,
  vpnStatusRead
]

/** One service: whether it answered, and since when it doesn't while its service down alert is on. */
export const serviceState = (
  service: HomeProtocol.HomeService,
  answers: boolean,
  alerts: ReadonlyArray<ActiveAlert>
): ServiceState => {
  const down = alerts.find((alert) => alert.kind === "serviceDown" && alert.source === service)
  return { service, answers, ...(answers || down === undefined ? {} : { notAnsweringSince: down.since }) }
}

/** Where the tile opens a service's site: its web addresses, when Quai Home gave any. */
export const siteOf = (service: HomeProtocol.HomeService, webUrls: WebUrls) => {
  const urls = webUrls[service] ?? []
  return urls.length === 0 ? {} : { webUrls: urls }
}

/**
 * The Home's Services tile: whether each service Quai Home reaches answers, read now, and where
 * each service's site opens. It acts on nothing.
 */
export class Services extends Context.Service<Services, {
  readonly overview: Effect.Effect<ServicesOverview, HomeOffline>
}>()("quai/Services") {
  static readonly layer = Layer.effect(
    Services,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const alerts = yield* Alerts

      const overview = Effect.gen(function*() {
        const home = yield* link.home
        if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
        const reached = home.value.services
        const [answered, vpn] = yield* Effect.all([
          Effect.forEach(
            answerReads.filter((read) => reached.includes(read.service)),
            (read) => Effect.map(reads.read(read), (value) => [read.service, Option.isSome(value)] as const),
            { concurrency: "unbounded" }
          ),
          // What Gluetun says of its VPN, when the home has it.
          reached.includes("gluetun")
            ? Effect.map(
              Effect.all([reads.read(vpnStatusRead), reads.read(publicIpRead), readForwardedPort(reads)], {
                concurrency: "unbounded"
              }),
              Option.some
            )
            : Effect.succeed(Option.none())
        ], { concurrency: "unbounded" })
        const going = yield* alerts.conditions
        const vpnState = Option.flatMap(
          vpn,
          ([status, ip, port]) => vpnStateOf(status, ip, port, going.find((alert) => alert.kind === "vpnDown")?.since)
        )
        const details = vpnDetails(vpnState)
        const webUrls = home.value.webUrls ?? {}
        return {
          items: answered.map(([service, answers]) => ({
            ...serviceState(service, answers, going),
            ...siteOf(service, webUrls),
            ...(service === "gluetun" && details.length > 0 ? { details } : {})
          })),
          ...(Option.isSome(vpnState) ? { vpn: vpnState.value } : {})
        }
      })

      return { overview }
    })
  )
}
