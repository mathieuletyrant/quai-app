import type { ActionType, DeviceId, Flow, HomeOffline } from "@quai/api"
import { Clock, Context, Duration, Effect, Fiber, Layer, Option } from "effect"
import { Notifier } from "../push/Notifier.ts"
import type { Activity } from "./Engine.ts"
import { FlowStore } from "./FlowStore.ts"
import { ownerOf } from "./Owned.ts"
import { afterPress, type Beat, testScript } from "./TestScript.ts"

/** A test playing: what its iPhone shows now, and the beats still to come. */
interface Playing {
  readonly deviceId: DeviceId
  readonly flow: Flow
  shown: Activity
  left: ReadonlyArray<Beat>
  fiber?: Fiber.Fiber<void>
}

/**
 * Plays a flow's test script in the background, on the iPhone whose flow it is. The request that
 * asks for it returns at once; the pushes follow over about half a minute. A request's buttons
 * answer as on a real one: the script has no request behind it, so the test plays what Seerr would
 * then say.
 */
export class TestRunner extends Context.Service<TestRunner, {
  /** By its owned id (`ownedFlowId`). `None` when the iPhone has no such flow. */
  readonly play: (ownedId: string) => Effect.Effect<Option.Option<void>, HomeOffline>
  /**
   * A button pressed on a Live Activity: when it is a test playing on that iPhone and the press
   * changes it (Decline ends it, Approve moves it on at once), plays that and says true; false for
   * anything else, a real activity's included.
   */
  readonly press: (deviceId: DeviceId, key: string, action: ActionType) => Effect.Effect<boolean>
}>()("quai/TestRunner") {
  static readonly layer = Layer.effect(
    TestRunner,
    Effect.gen(function*() {
      const flows = yield* FlowStore
      const notifier = yield* Notifier
      /** The tests playing now, by their activity's key. */
      const playing = new Map<string, Playing>()

      /** Plays the beats in the background, keeping what the iPhone shows; forgotten once played. */
      const start = (key: string, test: Playing) =>
        Effect.gen(function*() {
          playing.set(key, test)
          const beats = test.left
          test.fiber = yield* Effect.forEach(beats, (beat, index) =>
            Effect.gen(function*() {
              yield* Effect.sleep(Duration.millis(beat.afterMs))
              yield* notifier.sendTo(test.deviceId, [beat.push])
              test.shown = beat.push.activity
              test.left = beats.slice(index + 1)
            }), { discard: true }).pipe(
              Effect.ensuring(Effect.sync(() => {
                if (playing.get(key) === test) playing.delete(key)
              })),
              Effect.forkDetach
            )
        })

      return {
        play: (ownedId) =>
          Effect.gen(function*() {
            const owner = ownerOf(ownedId)
            const flow = (yield* flows.all).find((candidate) => candidate.id === ownedId)
            if (owner === null || flow === undefined) return Option.none()
            const now = yield* Clock.currentTimeMillis
            const beats = testScript(flow, now, `${now}`)
            const first = beats[0]
            if (first !== undefined) {
              yield* start(first.push.activity.key, {
                deviceId: owner.deviceId,
                flow,
                shown: first.push.activity,
                left: beats
              })
            }
            return Option.some(undefined)
          }),
        press: (deviceId, key, action) =>
          Effect.gen(function*() {
            const test = playing.get(key)
            if (test === undefined || test.deviceId !== deviceId) return false
            const rest = afterPress(test.flow, test.shown, test.left, {
              action,
              now: yield* Clock.currentTimeMillis
            })
            if (rest === undefined) return false
            // The script as it was stops here: what the press leads to plays in its place.
            playing.delete(key)
            if (test.fiber !== undefined) yield* Fiber.interrupt(test.fiber)
            yield* start(key, { deviceId, flow: test.flow, shown: test.shown, left: rest })
            return true
          })
      }
    })
  )
}
