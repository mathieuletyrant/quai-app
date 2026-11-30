import { describe, expect, it } from "@effect/vitest"
import { builtInFlows, type Flow } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { emptyState, onEvent } from "@quai/domain/flows/Engine.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { withNewcomers } from "@quai/domain/flows/Newcomers.ts"
import { ownedFlowId } from "@quai/domain/flows/Owned.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { Effect, Option } from "effect"
import { connectedHome, TestApp } from "../testApp.ts"
import { download, ev } from "./helpers.ts"

const own = (deviceId: string, flow: Flow): Flow => ({ ...flow, id: ownedFlowId(deviceId, flow.id) })

/** Dune downloading, on `flows`. */
const downloading = (flows: ReadonlyArray<Flow>) =>
  onEvent(onEvent(emptyState, flows, ev.added(), 0).state, flows, ev.grabbed("h"), 1).state

describe("a newly paired iPhone's flows", () => {
  it("take over what runs on a flow of the same own id, at the same step", () => {
    const flows = [own("mathieu", download), own("julie", download)]
    const before = downloading([own("mathieu", download)])
    const after = withNewcomers(before, flows, new Set(["julie"]))
    const julies = after.activities.get(`julie:download|movie:tmdb:1`)
    const mathieus = after.activities.get(`mathieu:download|movie:tmdb:1`)!
    expect(julies).toEqual({ ...mathieus, key: "julie:download|movie:tmdb:1", flowId: "julie:download" })
    expect(julies?.stepIndex).toBe(1)
  })

  it("take over the built-in flows run for no iPhone, and nothing for an iPhone already there", () => {
    const before = downloading(builtInFlows)
    const flows = [own("julie", download), own("mathieu", download)]
    const after = withNewcomers(before, flows, new Set(["julie"]))
    expect([...after.activities.keys()].sort()).toEqual(["download|movie:tmdb:1", "julie:download|movie:tmdb:1"])
    expect(withNewcomers(before, flows, new Set())).toBe(before)
  })

  it("take over nothing for a flow without the step, turned off, of another own id, or over", () => {
    const before = downloading([own("mathieu", download)])
    const withoutStep = { ...download, steps: download.steps.filter((step) => step.id !== "downloading") }
    const ids = (
      flows: ReadonlyArray<Flow>,
      state = before
    ) => [...withNewcomers(state, [own("mathieu", download), ...flows], new Set(["julie"])).activities.keys()]
    expect(ids([own("julie", withoutStep)])).toEqual(["mathieu:download|movie:tmdb:1"])
    expect(ids([own("julie", { ...download, enabled: false })])).toEqual(["mathieu:download|movie:tmdb:1"])
    expect(ids([own("julie", { ...download, id: "movies" })])).toEqual(["mathieu:download|movie:tmdb:1"])
    const ended = onEvent(before, [own("mathieu", download)], ev.available(), 2).state
    expect(ids([own("julie", download)], ended)).toEqual(["mathieu:download|movie:tmdb:1"])
  })

  it.effect("an iPhone paired while a title downloads finds it in its app, once", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const engine = yield* Activities
      yield* engine.handle(ev.added())
      yield* engine.handle(ev.grabbed("h"))
      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      const phone = Option.getOrThrow(yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development" }))
        .deviceId
      expect(yield* (yield* FlowStore).newcomers).toEqual(new Set([phone]))
      yield* engine.tick()
      const keys = () => Effect.map(engine.snapshot, (state) => [...state.activities.keys()])
      // The built-in flow run for no iPhone is forgotten; this iPhone's own goes on.
      expect(yield* keys()).toEqual([`${phone}:download|movie:tmdb:1`])
      expect(yield* (yield* FlowStore).newcomers).toEqual(new Set())

      // Its user deletes its download flow and adds it back: nothing taken over again.
      yield* (yield* FlowStore).remove(phone, "download")
      yield* engine.tick()
      yield* (yield* FlowStore).reset(phone, "download")
      yield* engine.tick()
      expect(yield* keys()).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
