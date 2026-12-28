import {
  CantRestart,
  type CurrentDevice,
  type HomeProtocol,
  journalSourceNames,
  say,
  type ServiceContainer
} from "@quai/api"
import { Clock, Context, Effect, Layer } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeLink } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Journal } from "../journal/Journal.ts"

type HomeService = HomeProtocol.HomeService

/** A service that still doesn't answer this long after its restart was asked is not answering again. */
export const restartingForMs = 2 * 60_000

/** A restart asked from Quai: when, and whether Docker is done with it. */
export interface Asked {
  readonly since: number
  readonly done: boolean
}

/**
 * Still restarting: Docker isn't done, or the service doesn't answer yet. The one Docker hasn't
 * stopped yet still answers, and that says nothing.
 */
export const restarting = (asked: Asked | undefined, answers: boolean, now: number): asked is Asked =>
  asked !== undefined && now - asked.since < restartingForMs && !(asked.done && answers)

/**
 * Never Gluetun's container: the download client behind it loses its network with it, and Restart
 * the VPN is there for a VPN down.
 */
const restartable = (service: HomeService): boolean => service !== "gluetun"

/** The iPhone that asks. */
type Asking = Pick<CurrentDevice["Service"], "signs">

/**
 * Restart (GLOSSARY): Docker restarts a service's container, found by Quai Home. Only for an
 * iPhone that signs its requests: Quai Cloud, which carries them, could make one for an iPhone
 * known by its token alone.
 */
export class Restart extends Context.Service<Restart, {
  /**
   * The container of each service that has one, with since when it restarts, given which services
   * answer now. None while Quai Home can't say.
   */
  readonly containers: (
    answers: ReadonlyMap<HomeService, boolean>
  ) => Effect.Effect<ReadonlyMap<HomeService, ServiceContainer>>
  readonly restart: (
    device: Asking,
    service: HomeService
  ) => Effect.Effect<void, CantRestart | HttpApiError.NotFound>
}>()("quai/Restart") {
  static readonly layer = Layer.effect(
    Restart,
    Effect.gen(function*() {
      const link = yield* HomeLink
      const reads = yield* HomeReads
      const journal = yield* Journal
      const asked = new Map<HomeService, Asked>()

      const found = Effect.map(
        Effect.orElseSucceed(link.containers, (): ReadonlyArray<HomeService> => []),
        (services) => services.filter(restartable)
      )

      return {
        containers: (answers) =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            return new Map((yield* found).map((service): [HomeService, ServiceContainer] => {
              const ask = asked.get(service)
              if (restarting(ask, answers.get(service) === true, now)) return [service, { restartingSince: ask.since }]
              asked.delete(service)
              return [service, {}]
            }))
          }),
        restart: (device, service) =>
          Effect.gen(function*() {
            if (!device.signs) return yield* new CantRestart({ message: say("restart.pairAgain") })
            if (!(yield* found).includes(service)) return yield* new HttpApiError.NotFound()
            const since = yield* Clock.currentTimeMillis
            asked.set(service, { since, done: false })
            yield* journal.outcome(
              {
                level: "info",
                source: service,
                kind: "service.restart",
                text: say("restart.restarted", { service: journalSourceNames[service] })
              },
              Effect.mapError(
                link.restartContainer(service),
                (error) => new CantRestart({ message: say("restart.dockerSaid", { message: error.message }) })
              )
            ).pipe(Effect.tapError(() => Effect.sync(() => asked.delete(service))))
            asked.set(service, { since, done: true })
            // What it answered before is of the container that is gone.
            yield* reads.forget(service)
          })
      }
    })
  )
}
