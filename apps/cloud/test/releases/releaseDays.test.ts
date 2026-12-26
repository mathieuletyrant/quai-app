import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { dayOf, dayRange, instantOf, minuteOfDay } from "@quai/domain/home/Day.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { QueuePage } from "@quai/domain/integrations/arr.ts"
import { RadarrCalendar } from "@quai/domain/integrations/radarr.ts"
import { SonarrCalendar } from "@quai/domain/integrations/sonarr.ts"
import { dayReleases } from "@quai/domain/releases/ReleaseDays.ts"
import { Effect, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { makeFakeHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

const paris = "Europe/Paris"

const decode = <A, I>(schema: Schema.Codec<A, I>, path: string) => Schema.decodeUnknownSync(schema)(fixture(path))

const inputs = () => ({
  episodes: decode(SonarrCalendar, "sonarr/calendar.json"),
  movies: decode(RadarrCalendar, "radarr/calendar.json"),
  sonarrQueue: decode(QueuePage, "sonarr/queue-calendar.json").records,
  radarrQueue: decode(QueuePage, "radarr/queue-calendar.json").records
})

describe("the home's day", () => {
  it("reads days and local times in the home's time zone, DST included", () => {
    const evening = Date.parse("2026-11-20T23:30:00Z")
    expect(dayOf(evening, "UTC")).toBe("2026-11-20")
    expect(dayOf(evening, paris)).toBe("2026-11-21")
    expect(minuteOfDay(evening, paris)).toBe(30)
    expect(new Date(instantOf("2026-11-20", "18:00", paris)).toISOString()).toBe("2026-11-20T17:00:00.000Z")
    expect(new Date(instantOf("2026-07-01", "18:00", paris)).toISOString()).toBe("2026-07-01T16:00:00.000Z")
    expect(new Date(instantOf("2026-11-20", "18:00", "America/New_York")).toISOString()).toBe(
      "2026-11-20T23:00:00.000Z"
    )
    const spring = dayRange("2026-03-29", paris)
    expect((spring.end - spring.start) / 3600_000).toBe(23)
    expect(new Date(dayRange("2026-11-20", paris).start).toISOString()).toBe("2026-11-19T23:00:00.000Z")
  })
})

describe("today's releases", () => {
  it("lists the monitored episodes airing today and the movies out today, with where each stands", () => {
    const releases = dayReleases("2026-11-20", paris, inputs())
    expect(releases.map((release) => [release.id, release.title, release.episode, release.status])).toEqual([
      ["episode:501", "Severance", "S02E10", "available"],
      ["episode:502", "The Bear", "S04E02", "downloading"],
      ["episode:503", "Slow Horses", "S05E03", "missing"],
      ["movie:60", "The Wild Robot", undefined, "grabbed"]
    ])
    // Each points at its title in the Library: the series for an episode, the movie itself.
    expect(releases.map((release) => release.libraryId)).toEqual(["series:3", "series:8", "series:11", "movie:60"])
    expect(releases[0]).toMatchObject({
      kind: "episode",
      episodeTitle: "Cold Harbor",
      airsAt: Date.parse("2026-11-20T19:00:00Z") / 1000,
      posterUrl: "https://image.tmdb.org/t/p/original/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg"
    })
    // "TBA" isn't a title.
    expect(releases[2]!.episodeTitle).toBeUndefined()
    // In New York the day starts 5 hours later: the late episode is still the 20th's.
    expect(dayReleases("2026-11-20", "America/New_York", inputs()).map((release) => release.id)).toContain(
      "episode:505"
    )
  })

  it("an episode Sonarr names no series for: an unknown series, in English and in French, in its place", () => {
    const all = inputs()
    const nameless = { ...all, episodes: all.episodes.map(({ series: _, ...episode }) => episode) }
    const releases = dayReleases("2026-11-20", paris, nameless)
    expect(releases.map((release) => [release.id, release.title])).toEqual([
      ["episode:501", "Unknown series"],
      ["episode:502", "Unknown series"],
      ["episode:503", "Unknown series"],
      ["movie:60", "The Wild Robot"]
    ])
    expect(inLanguage(releases[0]!.title, "fr")).toBe("Série inconnue")
  })
})

describe("the home's time zone", () => {
  it.effect("an iPhone that reports a time zone that doesn't exist is ignored: UTC", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2026-11-20T23:30:00Z"))
      const home = yield* makeFakeHome({ services: ["sonarr"], answer: () => ({ json: [] }) })
      yield* home.connect
      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development", timeZone: "Mars/Olympus" })
      expect(Option.isNone(yield* devices.timeZone)).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})
