import { describe, expect, it } from "@effect/vitest"
import { type DeviceId, inLanguageDeep } from "@quai/api"
import { Devices } from "@quai/domain/home/Devices.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import type { DayRelease } from "@quai/domain/releases/ReleaseDays.ts"
import { noticesKey, releasesNote, TodaysReleases, todaysReleasesPlain } from "@quai/domain/releases/TodaysReleases.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { type Answer, cloud, type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { memoryApns } from "../push/fakeApns.ts"

const episode = (id: number, series: number, title: string, code: string): DayRelease => ({
  id: `episode:${id}`,
  kind: "episode",
  libraryId: `series:${series}`,
  title,
  episode: code,
  status: "missing"
})
const movie = (id: number, title: string): DayRelease => ({
  id: `movie:${id}`,
  kind: "movie",
  libraryId: `movie:${id}`,
  title,
  status: "missing"
})

describe("what the notification of today's releases says", () => {
  it("nothing out: no notification", () => {
    expect(todaysReleasesPlain([])).toBeNull()
  })

  it("one title, by its name, a series' episodes of the day as one", () => {
    expect(todaysReleasesPlain([movie(1, "Sinners")])).toEqual({
      title: "Sinners is out today",
      thread: "releases.today",
      open: "upcoming"
    })
    expect(
      todaysReleasesPlain([episode(1, 3, "Severance", "S02E07"), episode(2, 3, "Severance", "S02E08")])?.title
    ).toEqual("Severance S02E07–E08 is out today")
  })

  it("several titles: how many, their names under it, those past 5 counted", () => {
    expect(todaysReleasesPlain([episode(1, 3, "Severance", "S02E07"), movie(1, "Sinners")])).toMatchObject({
      title: "2 titles out today",
      body: "Severance S02E07, Sinners"
    })
    const seven = ["A", "B", "C", "D", "E", "F", "G"].map((title, index) => movie(index, title))
    expect(todaysReleasesPlain(seven.slice(0, 5))?.body).toBe("A, B, C, D, E")
    expect(todaysReleasesPlain(seven)).toMatchObject({ title: "7 titles out today", body: "A, B, C, D, E and 2 more" })
  })

  it("in French: one title, several, and those past 5 counted", () => {
    const french = (releases: ReadonlyArray<DayRelease>) => inLanguageDeep(todaysReleasesPlain(releases), "fr")
    expect(french([movie(1, "Sinners")])).toMatchObject({ title: "Sinners sort aujourd'hui" })
    expect(french([episode(1, 3, "Severance", "S02E07"), movie(1, "Sinners")])).toMatchObject({
      title: "2 titres sortent aujourd'hui",
      body: "Severance S02E07, Sinners"
    })
    const seven = ["A", "B", "C", "D", "E", "F", "G"].map((title, index) => movie(index, title))
    expect(french(seven)).toMatchObject({
      title: "7 titres sortent aujourd'hui",
      body: "A, B, C, D, E et 2 de plus"
    })
  })
})

describe("the journal's line of today's releases", () => {
  it("its headline is the notification's title, its subline the names when there are several", () => {
    const several = releasesNote(todaysReleasesPlain([movie(1, "Sinners"), movie(2, "Up")])!)
    expect(several).toMatchObject({ headline: "2 titles out today", subline: "Sinners, Up" })
    const one = releasesNote(todaysReleasesPlain([movie(1, "Sinners")])!)
    expect(one.headline).toEqual("Sinners is out today")
    expect(one).not.toHaveProperty("subline")
  })

  it("in French: Sorties du jour, then the notification's title", () => {
    const several = releasesNote(todaysReleasesPlain([movie(1, "Sinners"), movie(2, "Up")])!)
    expect(several).toMatchObject({ text: "Today's releases · 2 titles out today" })
    expect(inLanguageDeep(several, "fr")).toMatchObject({
      text: "Sorties du jour · 2 titres sortent aujourd'hui",
      headline: "2 titres sortent aujourd'hui",
      subline: "Sinners, Up"
    })
  })
})

const calendars = {
  "sonarr GET /api/v3/calendar": "sonarr/calendar.json",
  "radarr GET /api/v3/calendar": "radarr/calendar.json"
}

/** 09:00 in Paris, the day of the fixtures. */
const nine = Date.parse("2026-11-20T08:00:00Z")
const minutes = 60_000

const withPushes = (sent: Array<ApnsRequest>) =>
  TodaysReleases.layerWithoutLoop.pipe(
    Layer.provideMerge(cloud(IntegrationsLive)),
    Layer.provideMerge(Layer.succeed(Apns, memoryApns(sent)))
  )

const linked = (options: FakeHomeOptions = {}) =>
  Effect.tap(
    makeFakeHome({ services: ["radarr", "sonarr"], answer: recordedHome(calendars), ...options }),
    (home) => home.connect
  )

/** An iPhone in Paris that allows notifications, today's releases at this time (none: off). */
const iPhone = (name: string, at?: string, token: string | null = `token-${name}`) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const { deviceId } = Option.getOrThrow(
      yield* devices.pair({ code, name, apnsEnvironment: "development", timeZone: "Europe/Paris" })
    )
    if (token !== null) yield* devices.update(deviceId, { notificationToken: token })
    yield* choose(deviceId, at)
    return deviceId
  })

const choose = (deviceId: DeviceId, at: string | undefined) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { todaysReleasesAt: _, ...others } = yield* devices.preferences(deviceId)
    yield* devices.setPreferences(deviceId, { ...others, ...(at === undefined ? {} : { todaysReleasesAt: at }) })
  })

const checkAt = (time: number) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(time)
    yield* (yield* TodaysReleases).check
  })

/** The journal's lines about today's releases. */
const journalled = Effect.gen(function*() {
  const { entries } = yield* (yield* Journal).history({ limit: 20 })
  return entries.filter((entry) => entry.kind === "releases.today").map((entry) => entry.text)
})

const titles = (sent: ReadonlyArray<ApnsRequest>) =>
  sent.map((push) => (push.body as { aps: { alert: { title: string } } }).aps.alert.title)

describe("today's releases, notified", () => {
  it.effect("at the time the iPhone chose, in the home's time zone, once a day", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const home = yield* linked()
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine - 1)
      expect(sent).toEqual([])
      // Not yet its time: nothing is even read.
      expect(home.calls).toEqual([])

      yield* checkAt(nine)
      expect(sent.map((push) => push.deviceToken)).toEqual(["token-Mathieu"])
      // Those already here included.
      expect(sent[0]!.body).toMatchObject({
        aps: {
          alert: {
            title: "4 titles out today",
            body: "Severance S02E10, The Bear S04E02, Slow Horses S05E03, The Wild Robot"
          }
        },
        open: "upcoming"
      })
      expect(yield* journalled).toEqual([
        "Today's releases · 4 titles out today"
      ])

      yield* checkAt(nine + minutes)
      expect(sent).toHaveLength(1)
      // Its time moved later the same day: already notified.
      yield* choose((yield* (yield* Devices).todaysReleasesRecipients)[0]!.deviceId, "09:30")
      yield* checkAt(nine + 30 * minutes)
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("a restart in between sends nothing again; the next day has its own", () => {
    const sent: Array<ApnsRequest> = []
    const bothDays = recordedHome({
      ...calendars,
      "radarr GET /api/v3/calendar": {
        json: [{ id: 9, title: "Sinners", monitored: true, hasFile: false, digitalRelease: "2026-11-21T00:00:00Z" }]
      }
    })
    return Effect.gen(function*() {
      const home = yield* linked({ answer: bothDays })
      const phone = yield* iPhone("Mathieu", "09:00")
      home.documents.set(noticesKey, { [phone]: "2026-11-20", removed: "2026-11-19" })
      yield* checkAt(nine)
      expect(sent).toEqual([])
      yield* checkAt(nine + 24 * 60 * minutes)
      expect(titles(sent).at(-1)).toMatch(/out today$/)
      // Only that day's is kept: an iPhone removed since doesn't stay in it.
      expect(home.documents.get(noticesKey)).toEqual({ [phone]: "2026-11-21" })
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("each iPhone at its own time; none without a time, or that doesn't allow notifications", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      yield* linked()
      yield* iPhone("Mathieu", "09:00")
      yield* iPhone("Julie", "09:30")
      yield* iPhone("Off")
      yield* iPhone("Refused", "09:00", null)
      yield* checkAt(nine)
      expect(sent.map((push) => push.deviceToken)).toEqual(["token-Mathieu"])
      yield* checkAt(nine + 30 * minutes)
      expect(sent.map((push) => push.deviceToken)).toEqual(["token-Mathieu", "token-Julie"])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("late by less than an hour, still sent; later, that day's is skipped", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      yield* linked()
      yield* iPhone("Mathieu", "09:00")
      yield* iPhone("Julie", "08:00")
      yield* checkAt(nine + 59 * minutes)
      expect(sent.map((push) => push.deviceToken)).toEqual(["token-Mathieu"])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("nothing out: nothing sent, and not asked again that day", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const home = yield* linked({ answer: () => ({ json: [] }) })
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine)
      const asked = home.calls.length
      expect(asked).toBe(2)
      yield* checkAt(nine + 5 * minutes)
      expect(home.calls).toHaveLength(asked)
      expect(sent).toEqual([])
      expect(yield* journalled).toEqual([])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("a service that doesn't answer is waited for; after 10 minutes, what the other said goes", () => {
    const sent: Array<ApnsRequest> = []
    const down: Answer = { failed: "connection refused" }
    return Effect.gen(function*() {
      yield* linked({ answer: recordedHome({ ...calendars, "sonarr GET /api/v3/calendar": down }) })
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine)
      yield* checkAt(nine + 9 * minutes)
      expect(sent).toEqual([])
      yield* checkAt(nine + 10 * minutes)
      expect(titles(sent)).toEqual(["The Wild Robot is out today"])
      yield* checkAt(nine + 11 * minutes)
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("first seen past those 10 minutes, a service that doesn't answer isn't waited for", () => {
    const sent: Array<ApnsRequest> = []
    const down: Answer = { failed: "connection refused" }
    return Effect.gen(function*() {
      yield* linked({ answer: recordedHome({ ...calendars, "sonarr GET /api/v3/calendar": down }) })
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine + 30 * minutes)
      expect(titles(sent)).toEqual(["The Wild Robot is out today"])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("no service answers: asked again until one does", () => {
    const sent: Array<ApnsRequest> = []
    let up = false
    const recorded = recordedHome(calendars)
    return Effect.gen(function*() {
      yield* linked({ answer: (call) => up ? recorded(call) : { failed: "connection refused" } })
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine + 20 * minutes)
      expect(sent).toEqual([])
      up = true
      yield* checkAt(nine + 21 * minutes)
      expect(titles(sent)).toEqual(["4 titles out today"])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("a home with Radarr alone isn't kept waiting for Sonarr", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const home = yield* linked({ services: ["radarr"] })
      yield* iPhone("Mathieu", "09:00")
      yield* checkAt(nine)
      expect(titles(sent)).toEqual(["The Wild Robot is out today"])
      expect(home.calls.map((call) => call.service)).toEqual(["radarr"])
    }).pipe(Effect.provide(withPushes(sent)))
  })

  it.effect("Quai Home offline: nothing breaks, and it goes once it's back", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const home = yield* linked()
      yield* iPhone("Mathieu", "09:00")
      yield* home.disconnect
      yield* checkAt(nine)
      expect(sent).toEqual([])
      yield* home.connect
      yield* checkAt(nine + minutes)
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(withPushes(sent)))
  })
})
