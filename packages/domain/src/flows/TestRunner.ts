import type { HomeOffline } from "@quai/api"
import { Clock, Context, Duration, Effect, Layer, Option } from "effect"
import { Notifier } from "../push/Notifier.ts"
import { FlowStore } from "./FlowStore.ts"
import { ownerOf } from "./Owned.ts"
import { testScript } from "./TestScript.ts"

/**
 * Plays a flow's test script in the background, on the iPhone whose flow it is. The request that
 * asks for it returns at once; the pushes follow over about half a minute.
 */
export class TestRunner extends Context.Service<TestRunner, {
  /** By its owned id (`ownedFlowId`). `None` when the iPhone has no such flow. */
  readonly play: (ownedId: string) => Effect.Effect<Option.Option<void>, HomeOffline>
}>()("quai/TestRunner") {
  static readonly layer = Layer.effect(
    TestRunner,
    Effect.gen(function*() {
      const flows = yield* FlowStore
      const notifier = yield* Notifier
      return {
        play: (ownedId) =>
          Effect.gen(function*() {
            const owner = ownerOf(ownedId)
            const flow = (yield* flows.all).find((candidate) => candidate.id === ownedId)
            if (owner === null || flow === undefined) return Option.none()
            const now = yield* Clock.currentTimeMillis
            yield* Effect.forEach(testScript(flow, now, `${now}`), (beat) =>
              Effect.andThen(
                Effect.sleep(Duration.millis(beat.afterMs)),
                notifier.sendTo(owner.deviceId, [beat.push])
              ), { discard: true }).pipe(Effect.forkDetach)
            return Option.some(undefined)
          })
      }
    })
  )
}
