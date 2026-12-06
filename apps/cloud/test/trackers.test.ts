import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { inPriorityOrder, trackerAdapter, trackerAdapters, trackerOfDefinition } from "@quai/domain/trackers/All.ts"
import { c411 } from "@quai/domain/trackers/c411.ts"
import {
  followedAdapters,
  isDue,
  RatioReadings,
  readNote,
  statusAfter,
  trackerRatio,
  withReading
} from "@quai/domain/trackers/RatioReadings.ts"
import { bytesOf, numberOf, ratioOf, trackerRead } from "@quai/domain/trackers/TrackerAdapter.ts"
import { v3x } from "@quai/domain/trackers/v3x.ts"
import { Effect, Exit, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const hour = 3600_000
const day = 24 * hour
const now = Date.parse("2026-12-01T12:00:00Z")
const theOldSchool = trackerAdapter("theoldschool")!

describe("the trackers' adapters", () => {
  it("read C411's account: its ratio is what it counted up over what it counted down", () => {
    expect(c411.account(fixture("trackers/c411-profile.json"))).toEqual(Option.some({
      ratio: 641520625733 / 166286952111,
      uploadedBytes: 641520625733,
      downloadedBytes: 166286952111,
      freeleech: false,
      // Its zen: C411's bonus points.
      bonusPoints: 47
    }))
    // Freeleech on: said; an answer without it says nothing of it.
    const counted = { transfer: { uploaded: { total: 300 }, downloaded: { total: 100 } } }
    expect(c411.account({ ...counted, freeleech: { active: true, sources: ["global"] } })).toEqual(Option.some({
      ratio: 3,
      uploadedBytes: 300,
      downloadedBytes: 100,
      freeleech: true
    }))
    expect(Option.getOrThrow(c411.account(counted)).freeleech).toBeUndefined()
    // Nothing downloaded yet: no ratio to show.
    const fresh = { transfer: { uploaded: { total: 10 }, downloaded: { total: 0 } } }
    expect(c411.account(fresh)).toEqual(Option.none())
    expect(c411.account({ user: {} })).toEqual(Option.none())
  })

  it("read V3X's account, at the top of its answer or under data, numbers or text", () => {
    expect(v3x.account(fixture("trackers/v3x-me.json"))).toEqual(Option.some({
      ratio: 3.002,
      uploadedBytes: 413521788502,
      downloadedBytes: 137738031944,
      freeleech: false,
      // Where V3X starts warning: Low ratio's threshold until the home sets one.
      warning: 0.7,
      bonusPoints: 11411,
      // V3X says what its seeds earn an hour, and how many there are.
      bonusPointsPerHour: 58,
      seeding: 77
    }))
    // The site's freeleech, or the account's alone: freeleech either way.
    expect(Option.getOrThrow(v3x.account({ ratio: 1, freeleech: false, globalFreeleech: true })).freeleech).toBe(true)
    expect(Option.getOrThrow(v3x.account({ ratio: 1, freeleech: true, globalFreeleech: null })).freeleech).toBe(true)
    expect(Option.getOrThrow(v3x.account({ ratio: 1 })).freeleech).toBeUndefined()
    expect(v3x.account({ data: { ratio: "0,98", uploaded: "1.5 TiB" } })).toEqual(Option.some({
      ratio: 0.98,
      uploadedBytes: 1.5 * 2 ** 40
    }))
    expect(v3x.account({ uploaded: 1 })).toEqual(Option.none())
  })

  it("read a UNIT3D site's account, written as text", () => {
    expect(theOldSchool.path).toBe("/api/user")
    expect(theOldSchool.account(fixture("trackers/theoldschool-user.json"))).toEqual(Option.some({
      ratio: 51.45,
      uploadedBytes: Math.round(183.94 * 2 ** 30),
      downloadedBytes: Math.round(3.58 * 2 ** 30),
      // UNIT3D writes its seed bonus as text.
      bonusPoints: 4315.38,
      seeding: 13
    }))
    // A seed bonus or a count Quai can't read is left out, the ratio still read.
    expect(theOldSchool.account({ ratio: "2", seedbonus: "lots", seeding: -1 })).toEqual(Option.some({ ratio: 2 }))
    // Nothing downloaded: UNIT3D writes an infinite ratio, which is no ratio.
    expect(theOldSchool.account({ ratio: "∞", uploaded: "1 GiB", downloaded: "0 B" })).toEqual(Option.none())
  })

  it("sizes and ratios as trackers write them", () => {
    expect(bytesOf(1024)).toBe(1024)
    expect(bytesOf("297.27 GiB")).toBe(Math.round(297.27 * 2 ** 30))
    expect(bytesOf("1,5 TB")).toBe(1.5e12)
    expect(bytesOf("12 MiB")).toBe(12 * 2 ** 20)
    expect(bytesOf("512")).toBe(512)
    expect(bytesOf("a lot")).toBeUndefined()
    expect(bytesOf("5 XB")).toBeUndefined()
    expect(bytesOf(-1)).toBeUndefined()
    expect(bytesOf(null)).toBeUndefined()
    expect(ratioOf("1.87")).toBe(1.87)
    expect(ratioOf(2)).toBe(2)
    expect(ratioOf("Inf")).toBeUndefined()
    expect(ratioOf("")).toBeUndefined()
    expect(ratioOf(Number.POSITIVE_INFINITY)).toBeUndefined()
    expect(numberOf("4315.38")).toBe(4315.38)
    expect(numberOf("12,5")).toBe(12.5)
    expect(numberOf(77)).toBe(77)
    expect(numberOf(-3)).toBeUndefined()
    expect(numberOf(null)).toBeUndefined()
  })

  it("what an answer means: the account, the key refused, or another failure", () => {
    expect(trackerRead(v3x, 200, JSON.stringify({ ratio: 1.5 }))).toEqual({
      _tag: "Read",
      account: { ratio: 1.5 }
    })
    expect(trackerRead(v3x, 401, "")).toEqual({ _tag: "NotRead", reason: "Key refused (HTTP 401)", refused: true })
    expect(trackerRead(v3x, 500, "")).toEqual({ _tag: "NotRead", reason: "V3X answered HTTP 500", refused: false })
    expect(trackerRead(v3x, 200, "<html>")).toMatchObject({ reason: "V3X answered what Quai can't read" })
  })

  it("in Prowlarr's priority order, 1 first; those it doesn't rank after, in the adapters' order", () => {
    const adapters = followedAdapters(["c411", "v3x", "theoldschool"])
    const order = (indexers: Parameters<typeof inPriorityOrder>[1]) =>
      inPriorityOrder(adapters, indexers).map((adapter) => adapter.id)
    expect(order([
      { definitionName: "theoldschool-api", priority: 4 },
      { definitionName: "v3x", priority: 3 },
      { definitionName: "c411", priority: 25 },
      { definitionName: "tr4ker", priority: 1 }
    ])).toEqual(["v3x", "theoldschool", "c411"])
    // V3X unranked (no priority, not in Prowlarr): after the ranked ones.
    expect(order([{ definitionName: "theoldschool", priority: 2 }, { definitionName: "v3x", priority: null }]))
      .toEqual(["theoldschool", "c411", "v3x"])
    // The same tracker twice in Prowlarr: its first rank counts.
    expect(order([{ definitionName: "c411", priority: 9 }, { definitionName: "C411", priority: 1 }])[0]).toBe("c411")
    expect(order([])).toEqual(["c411", "v3x", "theoldschool"])
  })

  it("each has its own id, and is recognized by Prowlarr's definition of it", () => {
    expect(new Set(trackerAdapters.map((adapter) => adapter.id)).size).toBe(trackerAdapters.length)
    expect(trackerOfDefinition("theoldschool-api")?.id).toBe("theoldschool")
    expect(trackerOfDefinition("C411")?.id).toBe("c411")
    expect(trackerOfDefinition("t411")).toBeUndefined()
    // Every key goes to an https site of its own.
    for (const adapter of trackerAdapters) expect(adapter.origin).toMatch(/^https:\/\/[^/]+$/)
  })
})

describe("the ratio readings, worked out", () => {
  it("a tracker is read once an hour", () => {
    expect(isDue(undefined, now)).toBe(true)
    expect(isDue({ triedAt: now - hour + 1 }, now)).toBe(false)
    expect(isDue({ triedAt: now - hour }, now)).toBe(true)
  })

  it("one reading an hour, the first kept, with its bonus points when the tracker gives them", () => {
    const month = withReading({ readings: [] }, now, { ratio: 1.5 })!
    expect(withReading(month, now + 10 * 60_000, { ratio: 1.6 })).toBeNull()
    expect(withReading(month, now + hour, { ratio: 1.6, bonusPoints: 120 })?.readings).toEqual([
      [now, 1.5],
      [now + hour, 1.6, 120]
    ])
  })

  it("a failure is kept since its first time, with the last reading; a reading clears it", () => {
    const read = { _tag: "Read", account: { ratio: 2, uploadedBytes: 20 } } as const
    const failed = { _tag: "NotRead", reason: "Key refused (HTTP 403)", refused: true } as const
    const first = statusAfter(undefined, read, now)
    expect(first).toEqual({ triedAt: now, readAt: now, ratio: 2, uploadedBytes: 20 })
    const pointed = { ratio: 2, bonusPoints: 11411, bonusPointsPerHour: 58, seeding: 77 }
    expect(statusAfter(undefined, { _tag: "Read", account: pointed }, now)).toEqual({
      triedAt: now,
      readAt: now,
      ...pointed
    })
    expect(statusAfter(first, { _tag: "Read", account: { ratio: 2, freeleech: true } }, now + hour).freeleech).toBe(
      true
    )
    const failing = statusAfter(first, failed, now + hour)
    expect(failing).toEqual({ ...first, triedAt: now + hour, notRead: { reason: failed.reason, since: now + hour } })
    expect(statusAfter(failing, { ...failed, reason: "C411 answered HTTP 500" }, now + 2 * hour).notRead).toEqual({
      reason: "C411 answered HTTP 500",
      since: now + hour
    })
    expect(statusAfter(failing, read, now + 3 * hour)).toEqual({
      ...first,
      triedAt: now + 3 * hour,
      readAt: now + 3 * hour
    })
    expect(statusAfter(undefined, failed, now)).toEqual({
      triedAt: now,
      notRead: { reason: failed.reason, since: now }
    })
  })

  it("the journal hears when a read starts failing and when it reads again, once", () => {
    const failed = { _tag: "NotRead", reason: "Key refused (HTTP 403)", refused: true } as const
    const read = { _tag: "Read", account: { ratio: 2 } } as const
    expect(readNote(c411, undefined, failed)).toEqual({
      level: "warn",
      source: "home",
      kind: "tracker.unread",
      text: "C411's ratio can't be read: Key refused (HTTP 403)"
    })
    const failing = statusAfter(undefined, failed, now)
    expect(readNote(c411, failing, failed)).toBeUndefined()
    expect(readNote(c411, failing, read)).toMatchObject({ kind: "tracker.read", text: "C411's ratio is read again" })
    expect(readNote(c411, statusAfter(undefined, read, now), read)).toBeUndefined()
  })

  it("a tracker on the app: its last reading, why it isn't read, and the period's readings", () => {
    expect(trackerRatio(c411, undefined, [])).toEqual({ tracker: "c411", name: "C411", readings: [] })
    const status = {
      triedAt: now,
      readAt: now - hour,
      ratio: 2,
      freeleech: true,
      notRead: { reason: "Unreachable", since: now }
    }
    expect(
      trackerRatio(v3x, {
        triedAt: now,
        readAt: now,
        ratio: 3,
        bonusPoints: 11411,
        bonusPointsPerHour: 58,
        seeding: 77
      }, [
        { at: now, ratio: 3, bonusPoints: 11411 }
      ])
    ).toEqual({
      tracker: "v3x",
      name: "V3X",
      ratio: 3,
      readAt: now,
      bonusPoints: 11411,
      bonusPointsPerHour: 58,
      seeding: 77,
      readings: [{ at: now, ratio: 3, bonusPoints: 11411 }]
    })
    expect(trackerRatio(c411, status, [{ at: now - hour, ratio: 2 }])).toEqual({
      tracker: "c411",
      name: "C411",
      ratio: 2,
      readAt: now - hour,
      freeleech: true,
      notRead: { reason: "Unreachable", since: now },
      readings: [{ at: now - hour, ratio: 2 }]
    })
  })

  it("the trackers followed, in the adapters' order; one Quai no longer reads is left out", () => {
    expect(followedAdapters(["theoldschool", "gone", "c411"]).map((adapter) => adapter.id)).toEqual([
      "c411",
      "theoldschool"
    ])
  })
})

const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

/** Connects a fake home, pairs an iPhone, and returns its signed-in client of the trackers' route. */
const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["trackers"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api }
  })

/** C411 and The Old School answering their accounts; `ratios` is C411's next ratio each time it's read. */
const answering = (ratios: Array<number | "refused">) => (tracker: string) => {
  if (tracker === "theoldschool") return { json: fixture("trackers/theoldschool-user.json") }
  const next = ratios.shift() ?? "refused"
  return next === "refused"
    ? { status: 403, json: {} }
    : {
      json: {
        transfer: { uploaded: { total: next * 100 }, downloaded: { total: 100 } },
        // Its zen grows by 10 an hour.
        zen: { balance: Math.round(next * 100) - 150 }
      }
    }
}

describe("GET /api/trackers", () => {
  it.effect("each tracker followed, read every hour through Quai Home, with its readings over the period", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now - 2 * hour)
      const { home, api } = yield* phoneOn({
        trackers: ["theoldschool", "c411"],
        answerTracker: answering([2, 2.25, 2.41])
      })
      const readings = yield* RatioReadings
      yield* readings.check
      // Within the hour: nothing read again.
      yield* TestClock.adjust("30 minutes")
      yield* readings.check
      yield* TestClock.setTime(now - hour)
      yield* readings.check
      yield* TestClock.setTime(now)
      yield* readings.check
      expect(home.received.filter((use) => use._tag === "TrackerRead")).toHaveLength(6)

      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.period).toBe("30d")
      expect(answer.trackers.map((tracker) => tracker.tracker)).toEqual(["c411", "theoldschool"])
      expect(answer.trackers[0]).toEqual({
        tracker: "c411",
        name: "C411",
        ratio: 2.41,
        uploadedBytes: 241,
        downloadedBytes: 100,
        readAt: now,
        bonusPoints: 91,
        threshold: 1,
        readings: [
          { at: now - 2 * hour, ratio: 2, bonusPoints: 50 },
          { at: now - hour, ratio: 2.25, bonusPoints: 75 },
          { at: now, ratio: 2.41, bonusPoints: 91 }
        ]
      })
      expect(answer.trackers[1]).toMatchObject({
        name: "The Old School",
        ratio: 51.45,
        readAt: now,
        bonusPoints: 4315.38,
        seeding: 13
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a key refused: the last ratio stays, said not read since then, and the journal hears it once", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const { home, api } = yield* phoneOn({ trackers: ["c411"], answerTracker: answering([1.5]) })
      const readings = yield* RatioReadings
      yield* readings.check
      yield* TestClock.adjust("1 hour")
      yield* readings.check
      yield* TestClock.adjust("1 hour")
      yield* readings.check
      const [c411Shown] = (yield* api.trackers.trackers({ query: { period: "7d" } })).trackers
      expect(c411Shown).toMatchObject({
        ratio: 1.5,
        readAt: now,
        notRead: { reason: "Key refused (HTTP 403)", since: now + hour },
        readings: [{ at: now, ratio: 1.5 }]
      })
      yield* (yield* Journal).flush
      const lines = home.journal.filter((entry) => entry.kind.startsWith("tracker."))
      expect(lines.map((entry) => entry.text)).toEqual(["C411's ratio can't be read: Key refused (HTTP 403)"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("in Prowlarr's priority order when Quai Home reaches it, the adapters' otherwise", () =>
    Effect.gen(function*() {
      const indexers = [
        { id: 2, name: "The Old School (API)", definitionName: "theoldschool-api", priority: 1 },
        { id: 7, name: "C411", definitionName: "c411", priority: 2 }
      ]
      const { api } = yield* phoneOn({
        services: ["radarr", "sonarr", "prowlarr"],
        trackers: ["c411", "theoldschool"],
        answer: recordedHome({ "prowlarr GET /api/v1/indexer": { json: indexers } })
      })
      const ordered = (yield* api.trackers.trackers({ query: {} })).trackers.map((tracker) => tracker.tracker)
      expect(ordered).toEqual(["theoldschool", "c411"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr not answering: the adapters' order", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["prowlarr"], trackers: ["theoldschool", "c411"] })
      const ordered = (yield* api.trackers.trackers({ query: {} })).trackers.map((tracker) => tracker.tracker)
      expect(ordered).toEqual(["c411", "theoldschool"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home couldn't reach the site: not read, in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ trackers: ["v3x"], answerTracker: () => ({ failed: "unreachable" }) })
      yield* (yield* RatioReadings).check
      const [shown] = (yield* api.trackers.trackers({ query: {} })).trackers
      expect(shown).toMatchObject({ tracker: "v3x", notRead: { reason: "Unreachable: unreachable" }, readings: [] })
      expect(shown?.ratio).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("a tracker followed later is read at the next check; one left is no longer shown nor read", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const { home, api } = yield* phoneOn({ answerTracker: answering([1.2]) })
      const readings = yield* RatioReadings
      yield* readings.check
      expect((yield* api.trackers.trackers({ query: {} })).trackers).toEqual([])
      yield* home.trackersChanged(["c411"])
      yield* readings.check
      expect((yield* api.trackers.trackers({ query: {} })).trackers[0]?.ratio).toBe(1.2)
      yield* home.trackersChanged([])
      yield* TestClock.adjust("2 hours")
      yield* readings.check
      expect((yield* api.trackers.trackers({ query: {} })).trackers).toEqual([])
      expect(home.received.filter((use) => use._tag === "TrackerRead")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a year shows one reading a day, the last of the home's day; the period reaches back as asked", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const { api } = yield* phoneOn({ trackers: ["c411"] })
      const documents = yield* HomeDocuments
      yield* documents.put("trackers/status/c411", { triedAt: now, readAt: now, ratio: 3 })
      yield* documents.put("trackers/readings/c411/2026-11", {
        readings: [[now - 20 * day, 1], [now - 20 * day + hour, 1.1], [now - 2 * day, 2]]
      })
      yield* documents.put("trackers/readings/c411/2026-12", { readings: [[now, 3]] })
      yield* documents.put("trackers/readings/c411/2025-01", { readings: [[now - 400 * day, 0.5]] })
      const week = (yield* api.trackers.trackers({ query: { period: "7d" } })).trackers[0]!
      expect(week.readings.map((reading) => reading.ratio)).toEqual([2, 3])
      const year = (yield* api.trackers.trackers({ query: { period: "1y" } })).trackers[0]!
      expect(year.readings.map((reading) => reading.ratio)).toEqual([1.1, 2, 3])
      const all = (yield* api.trackers.trackers({ query: { period: "all" } })).trackers[0]!
      expect(all.readings.map((reading) => reading.ratio)).toEqual([0.5, 1.1, 2, 3])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503, and nothing is read", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ trackers: ["c411"] })
      yield* home.disconnect
      yield* (yield* RatioReadings).check
      const exit = yield* Effect.exit(api.trackers.trackers({ query: {} }))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(home.received.filter((use) => use._tag === "TrackerRead")).toHaveLength(0)
    }).pipe(Effect.provide(TestApp)))
})
