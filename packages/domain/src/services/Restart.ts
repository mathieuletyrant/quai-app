import { CantRestart, type InstanceId, say, type ServiceContainer, serviceOf } from "@quai/api"
import { Clock, Context, Effect, Exit, Fiber, Layer } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeLink, nameOf } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { type Asking, signing } from "../home/Signing.ts"
import { Journal } from "../journal/Journal.ts"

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
const restartable = (id: InstanceId): boolean => id !== "gluetun"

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
    answers: ReadonlyMap<InstanceId, boolean>
  ) => Effect.Effect<ReadonlyMap<InstanceId, ServiceContainer>>
  readonly restart: (
    device: Pick<Asking, "signs">,
    id: InstanceId
  ) => Effect.Effect<void, CantRestart | HttpApiError.NotFound>
}>()("quai/Restart") {
  static readonly layer = Layer.effect(
    Restart,
    Effect.gen(function*() {
      const link = yield* HomeLink
      const reads = yield* HomeReads
      const journal = yield* Journal
      const scope = yield* Effect.scope
      const asked = new Map<InstanceId, Asked>()
      /** The restarts Docker works on now. */
      const going = new Map<InstanceId, Fiber.Fiber<void, CantRestart>>()

      const found = Effect.map(
        Effect.orElseSucceed(link.containers, (): ReadonlyArray<InstanceId> => []),
        (services) => services.filter(restartable)
      )

      const start = (id: InstanceId, since: number) =>
        Effect.gen(function*() {
          asked.set(id, { since, done: false })
          const restart = link.restartContainer(id).pipe(
            Effect.mapError((error) =>
              new CantRestart({ message: say("restart.dockerSaid", { message: error.message }) })
            ),
            // What it answered before is of the container that is gone.
            Effect.andThen(reads.forget(id)),
            Effect.onExit((exit) =>
              Effect.sync(() => {
                going.delete(id)
                if (Exit.isSuccess(exit)) asked.set(id, { since, done: true })
                else asked.delete(id)
              })
            )
          )
          const running = yield* Effect.forkIn(restart, scope)
          going.set(id, running)
          return running
        })

      return {
        containers: (answers) =>
          Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            return new Map((yield* found).map((id): [InstanceId, ServiceContainer] => {
              const ask = asked.get(id)
              if (restarting(ask, answers.get(id) === true, now)) return [id, { restartingSince: ask.since }]
              asked.delete(id)
              return [id, {}]
            }))
          }),
        restart: (device, id) =>
          Effect.gen(function*() {
            yield* signing(device, () => new CantRestart({ message: say("restart.pairAgain") }))
            if (!(yield* found).includes(id)) return yield* new HttpApiError.NotFound()
            // Asked twice at once (two iPhones, the row and the alert): Docker restarts it once, and each hears how it went.
            const restart = going.get(id) ?? (yield* start(id, yield* Clock.currentTimeMillis))
            const noted = journal.outcome(
              {
                level: "info",
                source: serviceOf(id),
                kind: "service.restart",
                text: say("restart.restarted", { service: yield* nameOf(link, id) })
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
