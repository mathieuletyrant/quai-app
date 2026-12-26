import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import * as FixId from "@quai/domain/fixes/FixId.ts"
import { ratioFixes, type RatioInput, thresholdOf } from "@quai/domain/fixes/ratio.ts"
import { fixSettingsKey } from "@quai/domain/fixes/settings.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { followedAdapters, type TrackerStatus } from "@quai/domain/trackers/RatioReadings.ts"
import { withEnable } from "@quai/domain/trackers/TrackerIndexers.ts"
import { Effect, Exit, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Call, type FakeHome, type FakeHomeOptions, makeFakeHome } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const now = Date.parse("2026-12-01T12:00:00Z")
const hour = 3600_000

const read = (ratio: number, extra: Partial<TrackerStatus> = {}): TrackerStatus => ({
  triedAt: now,
  readAt: now,
  ratio,
  ...extra
})

const indexer = (id: number, definitionName: string, enable = true) => ({
  id,
  name: definitionName,
  definitionName,
  enable
})

const input = (overrides: Partial<RatioInput> = {}): RatioInput => ({
  followed: followedAdapters(["c411", "v3x"]),
  statuses: new Map([["c411", read(2.4)], ["v3x", read(0.94, { warning: 0.7 })]]),
  indexers: [indexer(7, "c411"), indexer(8, "v3x")],
  thresholds: [{ tracker: "v3x", threshold: 1 }],
  disabled: new Map(),
  ...overrides
})

const kinds = (found: ReturnType<typeof ratioFixes>) => found.map(({ fix }) => `${fix.kind} ${fix.title}`)

describe("the ratio fixes, worked out", () => {
  it("Low ratio: a tracker under its threshold, its indexer enabled, with Disable", () => {
    const [low] = ratioFixes(input())
    expect(low).toEqual({
      fix: {
        id: "low-ratio-v3x",
        kind: "lowRatio",
        service: "prowlarr",
        title: "V3X",
        reason: "V3X's ratio is 0.94, under 1.00",
        actions: ["disable"],
        ratio: { tracker: "v3x", ratio: 0.94, threshold: 1, trackerWarning: 0.7 }
      },
      target: { kind: "tracker", tracker: "v3x" }
    })
    expect(kinds(ratioFixes(input()))).toEqual(["lowRatio V3X"])
    expect(inLanguage(low!.fix.reason, "fr")).toBe("Le ratio de V3X est de 0,94, sous 1,00")
  })

  it("at its threshold, or already disabled, or not read last time: no Low ratio", () => {
    expect(ratioFixes(input({ thresholds: [{ tracker: "v3x", threshold: 0.94 }] }))).toEqual([])
    expect(ratioFixes(input({ indexers: [indexer(8, "v3x", false)] }))).toEqual([])
    const stale = new Map([["v3x", read(0.5, { notRead: { reason: "Key refused (HTTP 403)", since: now } })]])
    expect(ratioFixes(input({ statuses: stale }))).toEqual([])
    // Never read, or no indexer of it in Prowlarr: nothing to decide, nothing to act on.
    expect(ratioFixes(input({ statuses: new Map() }))).toEqual([])
    expect(ratioFixes(input({ indexers: [indexer(7, "c411")] }))).toEqual([])
  })

  it("the threshold: the home's, else the tracker's own warning, else 1", () => {
    expect(thresholdOf("v3x", read(1, { warning: 0.7 }), [{ tracker: "v3x", threshold: 1.2 }])).toBe(1.2)
    expect(thresholdOf("v3x", read(1, { warning: 0.7 }), undefined)).toBe(0.7)
    expect(thresholdOf("c411", read(1), [{ tracker: "v3x", threshold: 1.2 }])).toBe(1)
    expect(thresholdOf("c411", undefined, undefined)).toBe(1)
    // V3X at 0.94 is over its own warning (0.7) when the home sets nothing.
    expect(ratioFixes(input({ thresholds: undefined }))).toEqual([])
  })

  it("Ratio back: a tracker Quai disabled, over its threshold by 0.10, with Enable", () => {
    const disabled = new Map([["v3x", now - 3 * 24 * hour]])
    const back = (ratio: number) =>
      ratioFixes(input({
        statuses: new Map([["v3x", read(ratio)]]),
        indexers: [indexer(8, "v3x", false)],
        disabled
      }))
    expect(back(1.05)).toEqual([])
    const [found] = back(1.1)
    expect(found?.fix).toMatchObject({
      id: "ratio-back-v3x",
      kind: "ratioBack",
      reason: "V3X's ratio is back to 1.10, over 1.10",
      actions: ["enable"],
      since: Math.floor((now - 3 * 24 * hour) / 1000),
      ratio: { ratio: 1.1, threshold: 1, disabledAt: now - 3 * 24 * hour }
    })
    expect(inLanguage(found!.fix.reason, "fr")).toBe("Le ratio de V3X est revenu à 1,10, au-dessus de 1,10")
  })

  it("a tracker disabled by hand stays as the user left it", () => {
    const found = ratioFixes(input({
      statuses: new Map([["v3x", read(3)]]),
      indexers: [indexer(8, "v3x", false)]
    }))
    expect(found).toEqual([])
  })

  it("their ids name the tracker, and belong to Prowlarr", () => {
    expect(FixId.parse("low-ratio-the-old-school")).toEqual({ _tag: "LowRatio", tracker: "the-old-school" })
    expect(FixId.parse("ratio-back-v3x")).toEqual({ _tag: "RatioBack", tracker: "v3x" })
    expect(FixId.serviceOf("low-ratio-c411")).toBe("prowlarr")
    expect(FixId.serviceOf("ratio-back-c411")).toBe("prowlarr")
    expect(FixId.parse("low-ratio-")).toBeUndefined()
  })

  it("an indexer written back whole, only `enable` changed", () => {
    const answered = JSON.stringify({ id: 8, name: "V3X", enable: true, priority: 3, fields: [{ name: "apiKey" }] })
    expect(withEnable(answered, false)).toEqual(
      Option.some({ id: 8, name: "V3X", enable: false, priority: 3, fields: [{ name: "apiKey" }] })
    )
    expect(withEnable("[1,2]", false)).toEqual(Option.none())
    expect(withEnable("<html>", false)).toEqual(Option.none())
  })
})

const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

/**
 * Prowlarr's indexers as a fake home answers them, `enable` as Quai last wrote it: the full
 * indexer on a GET of one, what is PUT kept.
 */
const prowlarr = (enabled: Record<number, boolean>, failPut = false, failSync = false) => (call: Call) => {
  const all = [
    { id: 7, name: "C411", definitionName: "c411", priority: 2, enable: enabled[7] ?? true, fields: [] },
    { id: 8, name: "V3X", definitionName: "v3x", priority: 3, enable: enabled[8] ?? true, fields: [{ name: "x" }] }
  ]
  if (call.service !== "prowlarr") return { status: 404 }
  if (call.method === "GET" && call.path === "/api/v1/indexer") return { json: all }
  const one = /^\/api\/v1\/indexer\/(\d+)$/.exec(call.path)
  if (one !== null && call.method === "GET") return { json: all.find((entry) => entry.id === Number(one[1])) }
  if (one !== null && call.method === "PUT") {
    if (failPut) return { status: 400, json: [{ errorMessage: "Indexer is busy" }] }
    enabled[Number(one[1])] = (call.body as { enable: boolean }).enable
    return { json: call.body }
  }
  if (call.method === "POST" && call.path === "/api/v1/command") {
    return failSync ? { status: 500, json: { message: "Sync failed" } } : { status: 201, json: { id: 1 } }
  }
  return { status: 404 }
}

const setUp = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services: ["prowlarr"], trackers: ["c411", "v3x"], ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["fixes", "trackers"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    home.documents.set("trackers/status/c411", read(2.4))
    home.documents.set("trackers/status/v3x", read(0.94, { warning: 0.7 }))
    home.documents.set(fixSettingsKey, {
      watched: ["lowRatio", "ratioBack"],
      ratioThresholds: [{ tracker: "v3x", threshold: 1 }]
    })
    return { home, api }
  })

const prowlarrWrites = (home: FakeHome) =>
  home.calls.filter((call) => call.service === "prowlarr" && call.method !== "GET").map((call) => ({
    method: call.method,
    path: call.path,
    body: call.body
  }))

describe("the ratio fixes, on To fix", () => {
  it.effect("Low ratio, then Disable: the indexer disabled whole, Prowlarr synced, then Ratio back and Enable", () =>
    Effect.gen(function*() {
      const enabled: Record<number, boolean> = {}
      const { api, home } = yield* setUp({ answer: prowlarr(enabled) })
      const list = yield* api.fixes.list({ query: {} })
      expect(list.items.map((fix) => fix.id)).toEqual(["low-ratio-v3x"])
      expect(list.unavailable).toEqual([])

      yield* api.fixes.disable({ params: { id: "low-ratio-v3x" } })
      expect(prowlarrWrites(home)).toEqual([
        {
          method: "PUT",
          path: "/api/v1/indexer/8",
          body: { id: 8, name: "V3X", definitionName: "v3x", priority: 3, enable: false, fields: [{ name: "x" }] }
        },
        { method: "POST", path: "/api/v1/command", body: { name: "ApplicationIndexerSync" } }
      ])
      expect(home.documents.get("trackers/disabled/v3x")).toEqual({ at: now })
      // Disabled: no longer a Low ratio, not yet back.
      expect((yield* api.fixes.list({ query: {} })).items).toEqual([])
      const shown = (yield* api.trackers.trackers({ query: {} })).trackers.find((tracker) => tracker.tracker === "v3x")
      expect(shown).toMatchObject({ disabled: true, disabledAt: now, threshold: 1 })

      // Its ratio climbs back while it seeds.
      yield* TestClock.adjust("2 days")
      home.documents.set("trackers/status/v3x", read(1.12))
      const back = yield* api.fixes.list({ query: {} })
      expect(back.items.map((fix) => [fix.id, fix.actions])).toEqual([["ratio-back-v3x", ["enable"]]])

      yield* api.fixes.enable({ params: { id: "ratio-back-v3x" } })
      expect(enabled[8]).toBe(true)
      expect(home.documents.has("trackers/disabled/v3x")).toBe(false)
      expect((yield* api.fixes.list({ query: {} })).items).toEqual([])
      yield* (yield* Journal).flush
      expect(home.journal.filter((entry) => entry.kind.startsWith("fix.")).map((entry) => entry.text)).toEqual([
        "Disabled in Prowlarr for its ratio: V3X",
        "Enabled again in Prowlarr: V3X"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr refusing the change: the fix says why, nothing remembered", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ answer: prowlarr({}, true) })
      const failure = yield* Effect.flip(api.fixes.disable({ params: { id: "low-ratio-v3x" } }))
      expect(failure).toMatchObject({ _tag: "FixFailed", message: "Indexer is busy" })
      expect(home.documents.has("trackers/disabled/v3x")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the sync failing after Prowlarr took the change: still remembered, so it can come back", () =>
    Effect.gen(function*() {
      const enabled: Record<number, boolean> = {}
      const { api, home } = yield* setUp({ answer: prowlarr(enabled, false, true) })
      yield* Effect.flip(api.fixes.disable({ params: { id: "low-ratio-v3x" } }))
      expect(enabled[8]).toBe(false)
      expect(home.documents.get("trackers/disabled/v3x")).toEqual({ at: now })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a fix no longer there, or an action it doesn't offer, is refused", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: prowlarr({}) })
      expect((yield* Effect.flip(api.fixes.enable({ params: { id: "low-ratio-v3x" } })))._tag).toBe("InvalidFix")
      expect((yield* Effect.flip(api.fixes.disable({ params: { id: "low-ratio-c411" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("no tracker followed: Prowlarr isn't read for To fix", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ answer: () => ({ status: 500 }), trackers: [] })
      expect((yield* api.fixes.list({ query: {} })).unavailable).toEqual([])
      expect(home.calls.some((call) => call.service === "prowlarr")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr not answering: its fixes are missing, and it says so", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: () => ({ status: 500 }) })
      expect((yield* api.fixes.list({ query: {} })).unavailable).toContain("prowlarr")
    }).pipe(Effect.provide(TestApp)))

  it.effect("the thresholds are saved with the kinds; an app that sends the kinds alone keeps them", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: prowlarr({}) })
      yield* api.fixes.saveSettings({
        payload: { watched: ["ratioBack", "lowRatio"], ratioThresholds: [{ tracker: "c411", threshold: 2.5 }] }
      })
      expect(yield* api.fixes.settings()).toEqual({
        watched: ["lowRatio", "ratioBack"],
        ratioThresholds: [{ tracker: "c411", threshold: 2.5 }]
      })
      expect((yield* api.fixes.list({ query: {} })).items.map((fix) => fix.id)).toEqual(["low-ratio-c411"])
      yield* api.fixes.saveSettings({ payload: { watched: ["lowRatio"] } })
      expect((yield* api.fixes.settings()).ratioThresholds).toEqual([{ tracker: "c411", threshold: 2.5 }])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/trackers/{tracker}/enable", () => {
  it.effect("enables a tracker's indexer at any time, one disabled by hand too", () =>
    Effect.gen(function*() {
      const enabled: Record<number, boolean> = { 7: false }
      const { api } = yield* setUp({ answer: prowlarr(enabled) })
      const before = (yield* api.trackers.trackers({ query: {} })).trackers.find((tracker) =>
        tracker.tracker === "c411"
      )
      expect(before).toMatchObject({ disabled: true })
      expect(before?.disabledAt).toBeUndefined()
      yield* api.trackers.enable({ params: { tracker: "c411" } })
      expect(enabled[7]).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("its Ratio back leaves To fix at once, as Enable on the fix itself", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ answer: prowlarr({}) })
      yield* api.fixes.list({ query: {} })
      yield* api.fixes.disable({ params: { id: "low-ratio-v3x" } })
      yield* TestClock.adjust("2 days")
      home.documents.set("trackers/status/v3x", read(1.12))
      expect((yield* api.fixes.list({ query: {} })).items.map((fix) => fix.id)).toEqual(["ratio-back-v3x"])
      yield* api.trackers.enable({ params: { tracker: "v3x" } })
      expect((yield* api.fixes.list({ query: {} })).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a tracker Quai doesn't read is a 404; Prowlarr failing, a 502 in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: prowlarr({}, true) })
      expect(Exit.isFailure(yield* Effect.exit(api.trackers.enable({ params: { tracker: "t411" } })))).toBe(true)
      const failure = yield* Effect.flip(api.trackers.enable({ params: { tracker: "v3x" } }))
      expect(failure).toMatchObject({ _tag: "TrackerActionFailed", message: "Indexer is busy" })
    }).pipe(Effect.provide(TestApp)))
})
