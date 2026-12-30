import {
  type ActiveAlert,
  type HomeOffline,
  type InstanceId,
  serviceOf,
  type ServicesOverview,
  type ServiceState
} from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { alertId, Alerts } from "../alerts/Alerts.ts"
import { plannedDeletionServices } from "../fixes/plannedDeletionServices.ts"
import { HomeLink, linkedHome, type WebUrls } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { type HomeInstances, instanceField, toldApart } from "../home/Instances.ts"
import { arrApis } from "../integrations/arrHealth.ts"
import { bazarrStatusRead } from "../integrations/bazarr.ts"
import { strikesRead } from "../integrations/cleanuparr.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"
import { publicIpRead, readForwardedPort, vpnDetails, vpnStateOf, vpnStatusRead } from "../integrations/gluetun.ts"
import { mediaServers } from "../integrations/mediaServers.ts"
import { pendingRead } from "../integrations/seerr.ts"
import { spotarrStatusRead } from "../integrations/spotarr.ts"
import { Restart } from "./Restart.ts"
import { readServiceTile } from "./ServiceFigures.ts"

/**
 * The read that says whether each service answers, in the tile's order: a light one, kept a
 * minute at most, most of them made by the Home already (the requests, To fix, the Transfers tile).
 */
const answerReadsOf = (home: HomeInstances): ReadonlyArray<Read<unknown>> => [
  // Not their libraries: those are kept 10 minutes, and would say a service answers long after it stopped.
  ...Object.values(arrApis).map((arr) => arr.healthRead),
  ...downloadClientsOf(home).map((client) => client.transferRead),
  ...Object.values(mediaServers).map((server) => server.playingRead),
  pendingRead,
  ...Object.values(plannedDeletionServices).flatMap((deletionService) => deletionService.answerRead ?? []),
  strikesRead,
  bazarrStatusRead,
  spotarrStatusRead,
  vpnStatusRead
]

/**
 * One service, or one of its instances (GLOSSARY): whether it answered, and since when it doesn't
 * while its service down alert is on.
 */
export const serviceState = (
  id: InstanceId,
  answers: boolean,
  alerts: ReadonlyArray<ActiveAlert>,
  home: Pick<HomeInstances, "instances"> = {}
): ServiceState => {
  const down = alerts.find((alert) => alert.id === alertId("serviceDown", id, "down"))
  return {
    service: serviceOf(id),
    ...instanceField(toldApart(home, id)),
    answers,
    ...(answers || down === undefined ? {} : { notAnsweringSince: down.since })
  }
}

/** Where the tile opens a service's site: its web addresses, when Quai Home gave any. */
export const siteOf = (id: InstanceId, webUrls: WebUrls) => {
  const urls = webUrls[id] ?? []
  return urls.length === 0 ? {} : { webUrls: urls }
}

/**
 * The Home's Services tile: whether each service Quai Home reaches answers (asked anew on a pull,
 * `ReadSince`), where each service's site opens, and what each says of itself for its service tile,
 * and which has a container to restart (`Restart`). It acts on nothing.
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
      const restart = yield* Restart

      const overview = Effect.gen(function*() {
        const home = yield* linkedHome(link)
        const reached = home.services
        const [answered, vpn] = yield* Effect.all([
          Effect.forEach(
            answerReadsOf(home).filter((read) => reached.includes(read.service)),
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
        const webUrls = home.webUrls ?? {}
        const containers = yield* restart.containers(new Map(answered))
        // Only of a service that answered: one that doesn't is asked nothing more.
        const tiles = new Map(
          yield* Effect.forEach(
            answered.filter(([, answers]) => answers),
            ([id]) => Effect.map(readServiceTile(id, reads), (tile) => [id, tile] as const),
            { concurrency: "unbounded" }
          )
        )
        return {
          items: answered.map(([id, answers]) => ({
            ...serviceState(id, answers, going, home),
            ...tiles.get(id),
            ...siteOf(id, webUrls),
            ...(id === "gluetun" && details.length > 0 ? { details } : {}),
            ...(containers.has(id) ? { container: containers.get(id)! } : {})
          })),
          ...(Option.isSome(vpnState) ? { vpn: vpnState.value } : {})
        }
      })

      return { overview }
    })
  )
}
