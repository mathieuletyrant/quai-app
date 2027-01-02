import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import { inPriorityOrder, trackerAdapter, trackerAdapters, trackerOfDefinition } from "@quai/domain/trackers/All.ts"
import { c411 } from "@quai/domain/trackers/c411.ts"
import {
  followedAdapters,
  isDue,
  pulledAgainAfterMs,
  RatioReadings,
  readNote,
  statusAfter,
  trackerRatio,
  withReading
} from "@quai/domain/trackers/RatioReadings.ts"
import { bytesOf, numberOf, ratioOf, shownRatio, trackerRead } from "@quai/domain/trackers/TrackerAdapter.ts"
import { testFailure } from "@quai/domain/trackers/TrackerIndexers.ts"
import { v3x } from "@quai/domain/trackers/v3x.ts"
import { Deferred, Effect, Exit, Fiber, Layer, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome, testLink } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { memoryApns } from "./push/fakeApns.ts"
import { noPublicAccess, TestApp, testAppPushingTo, testAppWith } from "./testApp.ts"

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
    expect(trackerRead(v3x, 401, "")).toEqual({
      _tag: "NotRead",
      reason: "Key refused (HTTP 401)",
      refused: true,
      status: 401
    })
    expect(trackerRead(v3x, 500, "")).toEqual({ _tag: "NotRead", reason: "V3X answered HTTP 500", refused: false })
    expect(trackerRead(v3x, 200, "<html>")).toMatchObject({ reason: "V3X answered what Quai can't read" })
  })

  it("why a ratio isn't read is in French too, but a key refused: the app knows it by its English words", () => {
    const reason = (status: number, body: string) => {
      const read = trackerRead(v3x, status, body)
      return read._tag === "NotRead" ? inLanguage(read.reason, "fr") : undefined
    }
    expect([reason(500, ""), reason(200, "<html>"), reason(401, "")]).toEqual([
      "V3X a répondu HTTP 500",
      "V3X a répondu quelque chose que Quai ne sait pas lire",
      "Key refused (HTTP 401)"
    ])
  })

  it("where the key is found is said in English and in French; a site in English alone keeps its menus' names", () => {
    expect(inLanguage(c411.keyHint, "en"))
      .toBe("C411, Profile → Integrations: a key with profile:read. Not the key Prowlarr searches with.")
    expect(inLanguage(c411.keyHint, "fr"))
      .toBe(
        "C411, Profil → Intégrations\u00a0: une clé avec profile:read. Pas la clé avec laquelle Prowlarr recherche."
      )
    expect(inLanguage(v3x.keyHint, "en")).toBe(
      "V3X, Settings → Integrations → limited API keys: a key with My profile (read). Not the key Prowlarr searches with."
    )
    expect(inLanguage(v3x.keyHint, "fr")).toBe(
      "V3X, Paramètres → Intégrations → clés d'API limitées\u00a0: une clé avec Mon profil (lecture). Pas la clé avec laquelle Prowlarr recherche."
    )
    expect(inLanguage(trackerAdapter("theoldschool")!.keyHint, "fr")).toBe("The Old School, My Settings → API Key.")
    expect(inLanguage(trackerAdapter("demo-aurora")!.keyHint, "fr"))
      .toBe("Un tracker de la maison de démo\u00a0: il n'y a aucun site derrière.")
  })

  it("a ratio is shown with two decimals, as each language writes them", () => {
    expect([1.874, 2, 0].map((ratio) => inLanguage(shownRatio(ratio), "en"))).toEqual(["1.87", "2.00", "0.00"])
    expect([1.874, 2, 0].map((ratio) => inLanguage(shownRatio(ratio), "fr"))).toEqual(["1,87", "2,00", "0,00"])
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
    const failed = { _tag: "NotRead", reason: "Key refused (HTTP 403)", refused: true, status: 403 } as const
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
    const failed = { _tag: "NotRead", reason: "Key refused (HTTP 403)", refused: true, status: 403 } as const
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

  it("the journal's lines on a read are in French too, a key refused included", () => {
    const refused = { _tag: "NotRead", reason: "Key refused (HTTP 403)", refused: true, status: 403 } as const
    const french = (note: { readonly text: string } | undefined) => inLanguage(note?.text ?? "", "fr")
    expect(french(readNote(c411, undefined, refused))).toBe(
      "Le ratio de C411 ne peut pas être lu\u00a0: Clé refusée (HTTP 403)"
    )
    expect(french(readNote(c411, undefined, trackerRead(c411, 500, "")))).toBe(
      "Le ratio de C411 ne peut pas être lu\u00a0: C411 a répondu HTTP 500"
    )
    expect(french(readNote(c411, statusAfter(undefined, refused, now), { _tag: "Read", account: { ratio: 2 } })))
      .toBe("Le ratio de C411 est de nouveau lu")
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

  it.effect("a pull reads each ratio again, but not one tried in the last 5 minutes", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const { home, api } = yield* phoneOn({ trackers: ["c411"], answerTracker: answering([2, 2.25, 2.41]) })
      const readings = yield* RatioReadings
      yield* readings.check
      const read = () => home.received.filter((use) => use._tag === "TrackerRead").length
      expect(read()).toBe(1)
      // Opened, not pulled: the ratio of the hour.
      const later = now + 10 * 60_000
      yield* TestClock.setTime(later)
      expect((yield* api.trackers.trackers({ query: {} })).trackers[0]).toMatchObject({ ratio: 2 })
      expect(read()).toBe(1)
      const pulled = (yield* api.trackers.trackers({ query: { read: "now" } })).trackers[0]
      // The hour's reading stays the curve's; the ratio and when it was read are the pull's.
      expect(pulled).toMatchObject({ ratio: 2.25, readAt: later })
      expect(pulled?.readings.map(({ at, ratio }) => ({ at, ratio }))).toEqual([{ at: now, ratio: 2 }])
      expect(read()).toBe(2)
      // Pulled again a minute later: its site isn't asked again.
      yield* TestClock.adjust("1 minute")
      expect((yield* api.trackers.trackers({ query: { read: "now" } })).trackers[0]).toMatchObject({ ratio: 2.25 })
      expect(read()).toBe(2)
      expect(isDue({ triedAt: now }, now + pulledAgainAfterMs - 1, pulledAgainAfterMs)).toBe(false)
      expect(isDue({ triedAt: now }, now + pulledAgainAfterMs, pulledAgainAfterMs)).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pull while Quai Home is offline: 503, as when opened", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({ trackers: ["c411"], answerTracker: answering([2]) })
      yield* home.disconnect
      const exit = yield* Effect.exit(api.trackers.trackers({ query: { read: "now" } }))
      expect(Exit.isFailure(exit)).toBe(true)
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
      expect(inLanguage(shown?.notRead?.reason ?? "", "fr")).toBe("Injoignable\u00a0: unreachable")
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

describe("a freeleech starting, notified", () => {
  /** What V3X answers at each read, in order: in freeleech or not, not saying, or refusing the key. */
  const v3xAnswering = (says: Array<boolean | "nothing" | "refused">) => () => {
    const next = says.shift() ?? "refused"
    if (next === "refused") return { status: 403, json: {} }
    return { json: { ratio: 3, ...(next === "nothing" ? {} : { freeleech: false, globalFreeleech: next }) } }
  }

  /** An iPhone paired with the home; no token: it doesn't allow notifications. */
  const iPhone = (name: string, options: { readonly freeleech?: boolean; readonly token?: null } = {}) =>
    Effect.gen(function*() {
      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      const { deviceId } = Option.getOrThrow(
        yield* devices.pair({ code, name, apnsEnvironment: "development", timeZone: "Europe/Paris", language: "fr" })
      )
      if (options.token !== null) yield* devices.update(deviceId, { notificationToken: `token-${name}` })
      if (options.freeleech !== undefined) yield* devices.setPreferences(deviceId, { freeleech: options.freeleech })
    })

  /** Reads V3X once an hour for each of its answers; how many pushes were sent after each. */
  const pushesPerReading = (says: Array<boolean | "nothing" | "refused">) => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const answers = says.length
      const home = yield* makeFakeHome({ trackers: ["v3x"], answerTracker: v3xAnswering(says) })
      yield* home.connect
      yield* iPhone("Mathieu")
      const counts: Array<number> = []
      for (let reading = 0; reading < answers; reading++) {
        yield* (yield* RatioReadings).check
        counts.push(sent.length)
        yield* TestClock.adjust("1 hour")
      }
      return counts
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  }

  it.effect("once when it starts, nothing while it lasts nor when it ends, and again for the next one", () =>
    Effect.gen(function*() {
      expect(yield* pushesPerReading([false, true, true, false, true])).toEqual([0, 1, 1, 1, 2])
    }))

  it.effect("a tracker already in freeleech when it is followed: nothing", () =>
    Effect.gen(function*() {
      expect(yield* pushesPerReading([true, true])).toEqual([0, 0])
    }))

  it.effect("a read that failed, or didn't say, during a freeleech: not notified again", () =>
    Effect.gen(function*() {
      expect(yield* pushesPerReading([false, true, "refused", true, "nothing", true])).toEqual([0, 1, 1, 1, 1, 1])
      // Started while the reads failed: notified at the first one that succeeds.
      expect(yield* pushesPerReading([false, "refused", true])).toEqual([0, 0, 1])
    }))

  it.effect("an iPhone that leaves while its pull notifies: every iPhone is still notified", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const sending = yield* Deferred.make<void>()
      const apple = yield* Deferred.make<void>()
      const pushes = memoryApns(sent)
      const slowApns = Layer.succeed(Apns, {
        ...pushes,
        send: (request) =>
          Deferred.succeed(sending, undefined).pipe(
            Effect.andThen(Deferred.await(apple)),
            Effect.andThen(pushes.send(request))
          )
      })
      yield* Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ trackers: ["v3x"], answerTracker: v3xAnswering([false, true]) })
        yield* home.connect
        yield* iPhone("Mathieu")
        yield* iPhone("Julie")
        const readings = yield* RatioReadings
        yield* readings.check
        yield* TestClock.adjust("10 minutes")
        const pull = yield* Effect.forkChild(readings.read("30d", { now: true }))
        yield* Deferred.await(sending)
        const leaving = yield* Effect.forkChild(Fiber.interrupt(pull))
        yield* Effect.yieldNow
        yield* Deferred.succeed(apple, undefined)
        yield* Fiber.join(leaving)
        expect(sent).toHaveLength(2)
      }).pipe(Effect.provide(testAppWith(noPublicAccess, testLink, slowApns)))
    })
  })

  it.effect("to each iPhone that allows notifications and didn't turn it off, in its language; its tap opens Trackers", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ trackers: ["v3x"], answerTracker: v3xAnswering([false, true]) })
      yield* home.connect
      yield* iPhone("Mathieu")
      yield* iPhone("Julie", { freeleech: true })
      yield* iPhone("Off", { freeleech: false })
      yield* iPhone("Refused", { token: null })
      yield* (yield* RatioReadings).check
      yield* TestClock.adjust("1 hour")
      yield* (yield* RatioReadings).check
      expect(sent.map((push) => push.deviceToken).sort()).toEqual(["token-Julie", "token-Mathieu"])
      expect(sent[0]!.body).toMatchObject({
        aps: { alert: { title: "V3X est en freeleech" }, "thread-id": "trackers.freeleech" },
        open: "trackers"
      })
      const { entries } = yield* (yield* Journal).history({ limit: 20 })
      expect(entries.filter((entry) => entry.kind === "tracker.freeleech").map((entry) => entry.text)).toEqual([
        "V3X is in freeleech"
      ])
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })
})

describe("Prowlarr's indexers on the Trackers screen", () => {
  const until = now + 4 * hour
  const at = (epoch: number) => new Date(epoch).toISOString()
  const indexers = [
    { id: 1, name: "YTS", definitionName: "yts", enable: true, privacy: "public", protocol: "torrent", priority: 25 },
    {
      id: 2,
      name: "1337x",
      definitionName: "1337x",
      enable: true,
      privacy: "public",
      protocol: "torrent",
      priority: 5
    },
    { id: 3, name: "EZTV", definitionName: "eztv", enable: false, privacy: "public", protocol: "torrent" },
    {
      id: 4,
      name: "Reel",
      definitionName: "reel",
      enable: true,
      privacy: "private",
      protocol: "torrent",
      priority: 30
    },
    { id: 5, name: "V3X", definitionName: "v3x", enable: true, privacy: "private", protocol: "torrent", priority: 31 },
    { id: 6, name: "Geek", definitionName: null, enable: true, privacy: "private", protocol: "usenet", priority: 32 },
    { id: 7, name: "C411", definitionName: "c411", enable: true, privacy: "private", protocol: "torrent", priority: 2 }
  ]
  const statuses = [
    { indexerId: 2, initialFailure: at(now - hour), disabledTill: at(until) },
    // Its time is past: Prowlarr uses it again.
    { indexerId: 1, initialFailure: at(now - 5 * hour), disabledTill: at(now - 1) },
    { indexerId: 4, initialFailure: null, disabledTill: null },
    { indexerId: 7, initialFailure: at(now - hour), disabledTill: at(until) }
  ]
  const failing = { state: "failing", failingSince: now - hour, leftOutUntil: until }
  const passed = { json: [{ id: 2, isValid: true, validationFailures: [] }] }
  const routes = {
    "prowlarr GET /api/v1/indexer": { json: indexers },
    "prowlarr GET /api/v1/indexerstatus": { json: statuses },
    "radarr POST /api/v3/indexer/testall": passed,
    "sonarr POST /api/v3/indexer/testall": passed
  }
  const withProwlarr = (
    overrides: Parameters<typeof recordedHome>[1] = {},
    trackers: ReadonlyArray<string> = ["c411"]
  ) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      return yield* phoneOn({
        services: ["radarr", "sonarr", "prowlarr"],
        trackers,
        answer: recordedHome(routes, overrides)
      })
    })

  it.effect("each has its state: a tracker's on its ratio, the others after, in Prowlarr's order", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr()
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers.map(({ indexerId, indexerState, tracker }) => ({ indexerId, indexerState, tracker })))
        .toEqual([
          { tracker: "c411", indexerId: 7, indexerState: failing }
        ])
      const works = { state: "works" }
      expect(answer.otherIndexers).toEqual([
        { id: 2, name: "1337x", kind: "public", indexerState: failing },
        { id: 1, name: "YTS", kind: "public", indexerState: works },
        { id: 4, name: "Reel", kind: "private", noRatio: "notSupported", indexerState: works },
        // Quai reads V3X: only its key is missing.
        { id: 5, name: "V3X", kind: "private", noRatio: "noKey", indexerState: works },
        { id: 6, name: "Geek", kind: "usenet", indexerState: works },
        { id: 3, name: "EZTV", kind: "public", indexerState: { state: "disabled" } }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an indexer deleted in Prowlarr stays for the minute its answer is kept; a pull reads Prowlarr anew", () =>
    Effect.gen(function*() {
      let listed = indexers
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": () => ({ json: listed }) })
      const names = (answer: { readonly otherIndexers?: ReadonlyArray<{ readonly name: string }> }) =>
        answer.otherIndexers?.map((indexer) => indexer.name)
      expect(names(yield* api.trackers.trackers({ query: {} }))).toContain("Reel")
      listed = indexers.filter((indexer) => indexer.name !== "Reel")
      expect(names(yield* api.trackers.trackers({ query: {} }))).toContain("Reel")
      expect(names(yield* api.trackers.trackers({ query: { read: "now" } }))).not.toContain("Reel")
    }).pipe(Effect.provide(TestApp)))

  it.effect("disabled wins over left out, and a privacy Quai doesn't know says no kind", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({
        "prowlarr GET /api/v1/indexer": {
          json: [
            { ...indexers[1], enable: false, privacy: "semiPrivate" },
            { ...indexers[0], privacy: "invitation" }
          ]
        }
      })
      expect((yield* api.trackers.trackers({ query: {} })).otherIndexers).toEqual([
        { id: 2, name: "1337x", kind: "semiPrivate", indexerState: { state: "disabled" } },
        { id: 1, name: "YTS", indexerState: { state: "works" } }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("public indexers alone, no tracker followed: they show", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": { json: indexers.slice(0, 2) } }, [])
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers).toEqual([])
      expect(answer.otherIndexers?.map((indexer) => indexer.name)).toEqual(["1337x", "YTS"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a tracker's second indexer is listed, without saying its key is missing", () =>
    Effect.gen(function*() {
      const second = { ...indexers[6], id: 8, name: "C411 bis" }
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": { json: [indexers[6], second] } })
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.otherIndexers).toEqual([
        { id: 8, name: "C411 bis", kind: "private", indexerState: { state: "works" } }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the statuses not answered: no state but disabled, never a wrong one", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexerstatus": { status: 500 } })
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers[0]?.indexerState).toBeUndefined()
      expect(
        answer.otherIndexers?.flatMap(({ indexerState, name }) =>
          indexerState === undefined ? [] : [[name, indexerState.state]]
        )
      )
        .toEqual([["EZTV", "disabled"]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr not answering: no list, and no state on a ratio", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": { status: 500 } })
      const silent = yield* api.trackers.trackers({ query: {} })
      expect(silent.otherIndexers).toBeUndefined()
      expect(silent.trackers[0]?.indexerState).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr without an indexer: an empty list", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": { json: [] } })
      expect((yield* api.trackers.trackers({ query: {} })).otherIndexers).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  const testall = "prowlarr POST /api/v1/indexer/testall"
  const result = (id: number, reason?: string) => ({
    id,
    isValid: reason === undefined,
    validationFailures: reason === undefined ? [] : [{ errorMessage: reason }]
  })
  const tested = (calls: ReadonlyArray<{ readonly service: string; readonly method: string }>) =>
    calls.filter((call) => call.method === "POST").map((call) => call.service)

  it.effect("Test again: it passed though another indexer fails; Radarr and Sonarr test theirs after", () =>
    Effect.gen(function*() {
      const { api, home } = yield* withProwlarr({
        [testall]: { status: 400, json: [result(7, "Key refused"), result(2)] },
        "radarr POST /api/v3/indexer/testall": { status: 400, json: [result(9, "Other")] }
      })
      yield* api.trackers.testIndexerAgain({ params: { id: 2 } })
      expect(tested(home.calls)).toEqual(["prowlarr", "radarr", "sonarr"])
      yield* (yield* Journal).flush
      expect(home.journal.filter((entry) => entry.kind.startsWith("indexer.")).map((entry) => entry.text)).toEqual([
        "Tested again: 1337x"
      ])
      expect(
        home.journal.filter((entry) => entry.kind.startsWith("indexer.")).map((entry) => inLanguage(entry.text, "fr"))
      ).toEqual(["Testé de nouveau\u00a0: 1337x"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again: still failing, with its own reason, not the first one's", () =>
    Effect.gen(function*() {
      const { api, home } = yield* withProwlarr({
        [testall]: { status: 400, json: [result(7, "Key refused"), result(2, "Cloudflare blocks it")] }
      })
      const failure = yield* Effect.flip(api.trackers.testIndexerAgain({ params: { id: 2 } }))
      expect(failure).toMatchObject({ _tag: "TrackerActionFailed", message: "Cloudflare blocks it" })
      expect(tested(home.calls)).toEqual(["prowlarr"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again, still failing: the home reads the indexers again, as another one may have passed", () =>
    Effect.gen(function*() {
      const { api, home } = yield* withProwlarr({
        [testall]: { status: 400, json: [result(2, "Cloudflare blocks it"), result(7)] }
      })
      const watchesSent = () => home.received.filter((use) => use._tag === "SetWatches").length
      const before = watchesSent()
      yield* Effect.flip(api.trackers.testIndexerAgain({ params: { id: 2 } }))
      expect(watchesSent()).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again waits for a slow Prowlarr past a read's ten seconds, then says it didn't answer", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ [testall]: { silent: true } })
      const testing = yield* Effect.forkChild(Effect.flip(api.trackers.testIndexerAgain({ params: { id: 2 } })))
      yield* TestClock.adjust("34 seconds")
      expect(testing.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("2 seconds")
      expect(yield* Fiber.join(testing)).toMatchObject({
        _tag: "TrackerActionFailed",
        message: expect.stringContaining("Quai Home")
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again: an indexer Prowlarr gives no result for isn't told another one's reason", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ [testall]: { status: 400, json: [result(7, "Key refused")] } })
      const failure = yield* Effect.flip(api.trackers.testIndexerAgain({ params: { id: 2 } }))
      expect(failure).toMatchObject({ _tag: "TrackerActionFailed", message: "Prowlarr gave no result for it" })
      expect(inLanguage((failure as { readonly message: string }).message, "fr")).toBe(
        "Prowlarr n'a donné aucun résultat pour lui"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again: a Prowlarr in trouble says so; an indexer it doesn't have is not found", () =>
    Effect.gen(function*() {
      const { api } = yield* withProwlarr({ [testall]: { status: 500, json: { message: "Database locked" } } })
      const failure = yield* Effect.flip(api.trackers.testIndexerAgain({ params: { id: 2 } }))
      expect(failure).toMatchObject({ _tag: "TrackerActionFailed", message: "Database locked" })
      expect((yield* Effect.flip(api.trackers.testIndexerAgain({ params: { id: 99 } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Enable on a tracker's second indexer doesn't forget that Quai disabled its first", () =>
    Effect.gen(function*() {
      const second = { ...indexers[6], id: 8, name: "C411 bis", enable: false }
      const { api, home } = yield* withProwlarr({
        "prowlarr GET /api/v1/indexer": { json: [{ ...indexers[6], enable: false }, second] },
        "prowlarr GET /api/v1/indexer/7": { json: { ...indexers[6], enable: false } },
        "prowlarr PUT /api/v1/indexer/7": { json: {} },
        "prowlarr GET /api/v1/indexer/8": { json: second },
        "prowlarr PUT /api/v1/indexer/8": { json: {} },
        "prowlarr POST /api/v1/command": { status: 201, json: { id: 1 } }
      })
      home.documents.set("trackers/disabled/c411", { at: now - hour })
      yield* api.trackers.enableIndexer({ params: { id: 8 } })
      expect(home.documents.has("trackers/disabled/c411")).toBe(true)
      yield* api.trackers.enableIndexer({ params: { id: 7 } })
      expect(home.documents.has("trackers/disabled/c411")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Enable works for an indexer that is no tracker, and nothing is remembered of it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* withProwlarr({
        "prowlarr GET /api/v1/indexer/3": { json: { ...indexers[2], fields: [{ name: "x" }] } },
        "prowlarr PUT /api/v1/indexer/3": { json: {} },
        "prowlarr POST /api/v1/command": { status: 201, json: { id: 1 } }
      })
      yield* api.trackers.enableIndexer({ params: { id: 3 } })
      expect(home.calls.find((call) => call.method === "PUT")?.body).toEqual({
        ...indexers[2],
        enable: true,
        fields: [{ name: "x" }]
      })
      expect([...home.documents.keys()].filter((key) => key.startsWith("trackers/disabled/"))).toEqual([])
      expect((yield* Effect.flip(api.trackers.enableIndexer({ params: { id: 99 } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Enable refused says why in English and in French: Prowlarr silent, its answer unread, no indexer", () =>
    Effect.gen(function*() {
      const both = (failure: unknown) => {
        const { message } = failure as { readonly message: string }
        return [inLanguage(message, "en"), inLanguage(message, "fr")]
      }
      const silent = yield* withProwlarr({ "prowlarr GET /api/v1/indexer": { status: 500 } })
      expect(both(yield* Effect.flip(silent.api.trackers.enableIndexer({ params: { id: 3 } })))).toEqual([
        "Prowlarr didn't answer",
        "Prowlarr n'a pas répondu"
      ])
      const unread = yield* withProwlarr({ "prowlarr GET /api/v1/indexer/3": { json: [] } })
      expect(both(yield* Effect.flip(unread.api.trackers.enableIndexer({ params: { id: 3 } })))).toEqual([
        "Prowlarr answered something Quai can't read",
        "Prowlarr a répondu quelque chose que Quai ne sait pas lire"
      ])
      const { api } = yield* withProwlarr({}, ["theoldschool"])
      expect(both(yield* Effect.flip(api.trackers.enable({ params: { tracker: "theoldschool" } })))).toEqual([
        "Prowlarr has no indexer for this tracker",
        "Prowlarr n'a pas d'indexeur pour ce tracker"
      ])
    }).pipe(Effect.provide(TestApp)))

  it("Test again: the address its indexer was asked at, with the account's key, is down to its host", () => {
    const errorMessage =
      "Unable to connect to indexer. HTTP request failed: [401:Unauthorized] [GET] at [https://tracker.example/api/k3y?t=caps&passkey=k3y]"
    const refused = JSON.stringify([{ id: 2, isValid: false, validationFailures: [{ errorMessage }] }])
    expect(testFailure(refused, 2, "refused")).toBe(
      "Unable to connect to indexer. HTTP request failed: [401:Unauthorized] [GET] at [tracker.example]"
    )
  })

  it("Test again: a failure Prowlarr gives no words for is said in French too", () => {
    const unexplained = JSON.stringify([{ id: 2, isValid: false, validationFailures: [] }])
    const failure = testFailure(unexplained, 2, "refused") ?? ""
    expect([inLanguage(failure, "en"), inLanguage(failure, "fr")]).toEqual([
      "Prowlarr didn't say why",
      "Prowlarr n'a pas dit pourquoi"
    ])
  })
})
