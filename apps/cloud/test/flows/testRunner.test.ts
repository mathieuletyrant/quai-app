import { describe, expect, it } from "@effect/vitest"
import type { DeviceId } from "@quai/api"
import { TestRunner } from "@quai/domain/flows/TestRunner.ts"
import { Notifier } from "@quai/domain/push/Notifier.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { download, fixedFlows, requestFlow } from "./helpers.ts"

describe("flow tests", () => {
  const sent: Array<string> = []
  const layer = TestRunner.layer.pipe(Layer.provide([
    fixedFlows([{ ...download, id: "phone:download" }, { ...download, id: "ipad:download" }]),
    Layer.succeed(Notifier, {
      send: () => Effect.void,
      sendTo: (deviceId, pushes) => Effect.sync(() => pushes.forEach((push) => sent.push(`${deviceId}:${push._tag}`))),
      retryHeld: Effect.void
    })
  ]))
  it.effect("plays on the iPhone whose flow it is only, start to end, in the background", () =>
    Effect.gen(function*() {
      const runner = yield* TestRunner
      expect(Option.isSome(yield* runner.play("phone:download"))).toBe(true)
      yield* TestClock.adjust("2 minutes")
      const on = (device: string) =>
        sent.filter((line) => line.startsWith(`${device}:`)).map((line) => line.split(":")[1])
      expect(new Set(sent.map((line) => line.split(":")[0]))).toEqual(new Set(["phone"]))
      expect(on("phone")[0]).toBe("Start")
      expect(on("phone").at(-1)).toBe("End")
    }).pipe(Effect.provide(layer)))

  it.effect("an unknown flow, or one by an id no iPhone owns, plays nothing", () =>
    Effect.gen(function*() {
      expect(Option.isNone(yield* (yield* TestRunner).play("phone:nope"))).toBe(true)
      expect(Option.isNone(yield* (yield* TestRunner).play("download"))).toBe(true)
    }).pipe(Effect.provide(layer)))
})

describe("a request flow's test, its buttons pressed", () => {
  const phone = "phone" as DeviceId
  /** A runner of its own, with what each iPhone was sent: its tag, step and detail. */
  const setUp = Effect.gen(function*() {
    const sent: Array<string> = []
    const keys = new Set<string>()
    const runner = yield* TestRunner.pipe(Effect.provide(TestRunner.layer.pipe(Layer.provide([
      fixedFlows([{ ...requestFlow, id: "phone:request" }]),
      Layer.succeed(Notifier, {
        send: () => Effect.void,
        sendTo: (deviceId, pushes) =>
          Effect.sync(() =>
            pushes.forEach(({ _tag, activity }) => {
              sent.push(`${deviceId}:${_tag}:${activity.stepIndex}:${activity.values.detail}`)
              keys.add(activity.key)
            })
          ),
        retryHeld: Effect.void
      })
    ]))))
    yield* runner.play("phone:request")
    yield* TestClock.adjust("1 second")
    return { runner, sent, key: [...keys][0]! }
  })

  it.effect("Decline ends it as declined, and the script's Approved never comes", () =>
    Effect.gen(function*() {
      const { key, runner, sent } = yield* setUp
      expect(yield* runner.press(phone, key, "request.decline")).toBe(true)
      yield* TestClock.adjust("2 minutes")
      expect(sent).toEqual(["phone:Start:0:Julie · Movie · 2008", "phone:End:0:Declined"])
      // Over: its buttons are no longer the test's.
      expect(yield* runner.press(phone, key, "request.approve")).toBe(false)
    }))

  it.effect("Approve moves it to Approved at once, once", () =>
    Effect.gen(function*() {
      const { key, runner, sent } = yield* setUp
      expect(yield* runner.press(phone, key, "request.approve")).toBe(true)
      yield* TestClock.adjust("1 second")
      expect(sent).toEqual(["phone:Start:0:Julie · Movie · 2008", "phone:End:1:Julie"])
      yield* TestClock.adjust("2 minutes")
      expect(sent).toHaveLength(2)
    }))

  it.effect("not this test's: another iPhone's press, an unknown activity, a button it doesn't offer", () =>
    Effect.gen(function*() {
      const { key, runner, sent } = yield* setUp
      expect(yield* runner.press("ipad" as DeviceId, key, "request.decline")).toBe(false)
      expect(yield* runner.press(phone, "request:nope", "request.decline")).toBe(false)
      expect(yield* runner.press(phone, key, "playback.stop")).toBe(false)
      // Left alone, the script plays to its end.
      yield* TestClock.adjust("2 minutes")
      expect(sent).toEqual(["phone:Start:0:Julie · Movie · 2008", "phone:End:1:Julie"])
    }))

  it.effect("a test played to its end is forgotten", () =>
    Effect.gen(function*() {
      const { key, runner } = yield* setUp
      yield* TestClock.adjust("2 minutes")
      expect(yield* runner.press(phone, key, "request.decline")).toBe(false)
    }))
})
