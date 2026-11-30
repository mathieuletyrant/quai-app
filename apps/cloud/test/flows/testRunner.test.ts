import { describe, expect, it } from "@effect/vitest"
import { TestRunner } from "@quai/domain/flows/TestRunner.ts"
import { Notifier } from "@quai/domain/push/Notifier.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { download, fixedFlows } from "./helpers.ts"

describe("flow tests", () => {
  const sent: Array<string> = []
  const layer = TestRunner.layer.pipe(Layer.provide([
    fixedFlows([{ ...download, id: "phone:download" }, { ...download, id: "ipad:download" }]),
    Layer.succeed(Notifier, {
      send: () => Effect.void,
      sendTo: (deviceId, pushes) => Effect.sync(() => pushes.forEach((push) => sent.push(`${deviceId}:${push._tag}`))),
      catchUp: () => Effect.void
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
