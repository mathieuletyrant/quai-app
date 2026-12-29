import { CantRestart, type HomeProtocol, journalSourceNames, say, type ServiceContainer } from "@quai/api"
import { Clock, Context, Effect, Exit, Fiber, Layer } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeLink } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { type Asking, signing } from "../home/Signing.ts"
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

/**
 * Restart (GLOSSARY): Docker restarts a service's container, found by Quai Home. Only for an
 * iPhone that signs its requests (`signing`).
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
    device: Pick<Asking, "signs">,
    service: HomeService
  ) => Effect.Effect<void, CantRestart | HttpApiError.NotFound>
}>()("quai/Restart") {
  static readonly layer = Layer.effect(
    Restart,
    Effect.gen(function*() {
      const link = yield* HomeLink
      const reads = yield* HomeReads
      const journal = yield* Journal
      const scope = yield* Effect.scope
      const asked = new Map<HomeService, Asked>()
      /** The restarts Docker works on now. */
      const going = new Map<HomeService, Fiber.Fiber<void, CantRestart>>()

      const found = Effect.map(
        Effect.orElseSucceed(link.containers, (): ReadonlyArray<HomeService> => []),
        (services) => services.filter(restartable)
      )

      const start = (service: HomeService, since: number) =>
        Effect.gen(function*() {
          asked.set(service, { since, done: false })
          const restart = link.restartContainer(service).pipe(
            Effect.mapError((error) =>
              new CantRestart({ message: say("restart.dockerSaid", { message: error.message }) })
            ),
            // What it answered before is of the container that is gone.
            Effect.andThen(reads.forget(service)),
            Effect.onExit((exit) =>
              Effect.sync(() => {
                going.delete(service)
                if (Exit.isSuccess(exit)) asked.set(service, { since, done: true })
                else asked.delete(service)
              })
            )
          )
          const running = yield* Effect.forkIn(restart, scope)
          going.set(service, running)
          return running
        })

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
            yield* signing(device, () => new CantRestart({ message: say("restart.pairAgain") }))
            if (!(yield* found).includes(service)) return yield* new HttpApiError.NotFound()
            // Asked twice at once (two iPhones, the row and the alert): Docker restarts it once, and each hears how it went.
            const restart = going.get(service) ?? (yield* start(service, yield* Clock.currentTimeMillis))
            const noted = journal.outcome(
              {
                level: "info",
                source: service,
                kind: "service.restart",
                text: say("restart.restarted", { service: journalSourceNames[service] })
              },
              Fiber.join(restart)
            )
            // On its own: an iPhone that stops waiting doesn't stop Docker, nor the journal's line.
            yield* Fiber.join(yield* Effect.forkIn(noted, scope))
          })
      }
    })
  )
}
