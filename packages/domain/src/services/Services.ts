import { type ActiveAlert, HomeOffline, type HomeProtocol, type ServicesOverview, type ServiceState } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { Alerts } from "../alerts/Alerts.ts"
import { HomeLink, offlineMessage, type WebUrls } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { healthReads } from "../integrations/arrHealth.ts"
import { strikesRead } from "../integrations/cleanuparr.ts"
import { type DownloadClient, speeds, type Transfer } from "../integrations/downloadClient.ts"
import { downloadClients, downloadClientsOf } from "../integrations/downloadClients.ts"
import { playingFrom, type Sessions, sessionsRead } from "../integrations/jellyfin.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { candidatesRead } from "../integrations/reclaimerr.ts"
import { pendingRead } from "../integrations/seerr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"

/**
 * The read that says whether each service answers, in the tile's order. Each is one the Home
 * already makes (the library, the requests, To fix, Upcoming) or the tile's own figures: within a
 * minute, a kept answer serves it.
 */
export const answerReads: ReadonlyArray<Read<unknown>> = [
  radarrMoviesRead,
  sonarrSeriesRead,
  healthReads.prowlarr,
  ...Object.values(downloadClients).map((client) => client.transferRead),
  sessionsRead,
  pendingRead,
  candidatesRead,
  strikesRead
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
 * The speeds of the download clients that answered, as one: the sum of them, and what the first
 * that isn't connectable says of itself. None when none answered.
 */
export const transferOf = (
  answered: ReadonlyArray<readonly [DownloadClient, Transfer]>
): Option.Option<readonly [DownloadClient, Transfer]> => {
  const [first] = answered
  if (first === undefined) return Option.none()
  const [client, said] = answered.find(([, transfer]) => (transfer.connection_status ?? "connected") !== "connected") ??
    first
  return Option.some([client, {
    dl_info_speed: answered.reduce((total, [, transfer]) => total + transfer.dl_info_speed, 0),
    up_info_speed: answered.reduce((total, [, transfer]) => total + transfer.up_info_speed, 0),
    ...(said.connection_status === undefined ? {} : { connection_status: said.connection_status })
  }])
}

/** The tile's line: the download clients' speeds, then what Jellyfin plays; nothing for what didn't answer. */
export const glanceOf = (
  transfer: Option.Option<readonly [DownloadClient, Transfer]>,
  sessions: Option.Option<typeof Sessions.Type>
) => {
  const playing = Option.map(sessions, (all) => playingFrom(all).length)
  const parts = [
    ...Option.toArray(Option.map(transfer, ([client, read]) => speeds(client, read))),
    ...Option.toArray(Option.flatMap(playing, (count) => count === 0 ? Option.none() : Option.some(`${count} playing`)))
  ]
  return parts.length === 0 ? {} : { glance: parts.join(" · ") }
}

/**
 * The Home's Services tile: whether each service Quai Home reaches answers, read now, a
 * line of figures, and where each service's site opens. It acts on nothing.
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
        const only = <A>(read: Read<A>) =>
          reached.includes(read.service) ? reads.read(read) : Effect.succeed(Option.none<A>())
        const [answered, transfer, sessions] = yield* Effect.all([
          Effect.forEach(
            answerReads.filter((read) => reached.includes(read.service)),
            (read) => Effect.map(reads.read(read), (value) => [read.service, Option.isSome(value)] as const),
            { concurrency: "unbounded" }
          ),
          Effect.map(
            Effect.forEach(
              downloadClientsOf(reached),
              (client) => Effect.map(reads.read(client.transferRead), Option.map((said) => [client, said] as const)),
              { concurrency: "unbounded" }
            ),
            (answers) => transferOf(answers.flatMap((answer) => Option.toArray(answer)))
          ),
          only(sessionsRead)
        ], { concurrency: "unbounded" })
        const going = yield* alerts.conditions
        const webUrls = home.value.webUrls ?? {}
        return {
          items: answered.map(([service, answers]) => ({
            ...serviceState(service, answers, going),
            ...siteOf(service, webUrls)
          })),
          ...glanceOf(transfer, sessions)
        }
      })

      return { overview }
    })
  )
}
