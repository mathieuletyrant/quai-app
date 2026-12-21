import { describe, expect, it } from "@effect/vitest"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { decodeRadarrWebhook, radarrDeletion } from "@quai/domain/integrations/radarr.ts"
import { decodeSonarrWebhook, sonarrDeletion } from "@quai/domain/integrations/sonarr.ts"
import { Effect } from "effect"
import { makeFakeHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const dune = (fixture("radarr/movie-added.json") as { readonly movie: object }).movie
const series = { id: 233, title: "Our House (2022)", tvdbId: 407046 }
const grab = (downloadId: string, show: object = series) => ({
  eventType: "Grab",
  series: show,
  episodes: [{ seasonNumber: 1, episodeNumber: 1 }],
  downloadId
})

/** A home with Radarr and Sonarr, and an iPhone whose flows follow what they do. */
const paired = Effect.gen(function*() {
  const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
  yield* home.connect
  const devices = yield* Devices
  const { code } = yield* devices.createPairingCode
  yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development", pushToStartToken: "pts" })
  return home
})

const running = Effect.map(
  Effect.flatMap(Activities, (activities) => activities.snapshot),
  (state) => [...state.activities.values()].map((activity) => activity.subjectKey)
)

describe("a title deleted in Radarr or Sonarr", () => {
  it.effect("reads MovieDelete and SeriesDelete only", () =>
    Effect.gen(function*() {
      const deleted = { _tag: "TitleDeleted" }
      expect(radarrDeletion(yield* decodeRadarrWebhook({ eventType: "MovieDelete", movie: dune, deletedFiles: true })))
        .toEqual({ ...deleted, titleKey: "movie:tmdb:693134" })
      expect(radarrDeletion(yield* decodeRadarrWebhook({ eventType: "MovieFileDelete", movie: dune }))).toBeUndefined()
      expect(radarrDeletion(yield* decodeRadarrWebhook({ eventType: "MovieDelete" }))).toBeUndefined()
      expect(sonarrDeletion(yield* decodeSonarrWebhook({ eventType: "SeriesDelete", series, deletedFiles: false })))
        .toEqual({ ...deleted, titleKey: "series:tvdb:407046" })
      expect(sonarrDeletion(yield* decodeSonarrWebhook({ eventType: "EpisodeFileDelete", series }))).toBeUndefined()
    }))

  it.effect("a movie searched for: its activity ends with it, another movie's goes on", () =>
    Effect.gen(function*() {
      const home = yield* paired
      yield* home.webhook("radarr", fixture("radarr/movie-added.json"))
      yield* home.webhook("radarr", { eventType: "MovieAdded", movie: { title: "Other", tmdbId: 1 } })
      expect(yield* running).toEqual(["movie:tmdb:693134", "movie:tmdb:1"])
      yield* home.webhook("radarr", { eventType: "MovieDelete", movie: dune, deletedFiles: true })
      expect(yield* running).toEqual(["movie:tmdb:1"])
      // Deleted again, or a movie it never followed: nothing changes.
      yield* home.webhook("radarr", { eventType: "MovieDelete", movie: dune })
      yield* home.webhook("radarr", { eventType: "MovieDelete", movie: { title: "Never", tmdbId: 9 } })
      expect(yield* running).toEqual(["movie:tmdb:1"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series: every torrent's activity ends, another series' goes on", () =>
    Effect.gen(function*() {
      const home = yield* paired
      yield* home.webhook("sonarr", grab("aaa"))
      yield* home.webhook("sonarr", grab("bbb"))
      yield* home.webhook("sonarr", grab("ccc", { ...series, id: 234, title: "Other", tvdbId: 4070460 }))
      expect(yield* running).toHaveLength(3)
      yield* home.webhook("sonarr", { eventType: "SeriesDelete", series })
      expect(yield* running).toEqual(["series:tvdb:4070460:dl:ccc"])
    }).pipe(Effect.provide(TestApp)))
})

describe("a title no longer in Radarr or Sonarr, its webhook missed", () => {
  const duneWatch = "radarr:title:movie:tmdb:693134"
  const seriesWatch = "sonarr:title:series:tvdb:407046"

  it.effect("a movie searched for is watched in Radarr: its activity ends once Radarr no longer holds it", () =>
    Effect.gen(function*() {
      const home = yield* paired
      expect(home.watch(duneWatch)).toBeUndefined()
      yield* home.webhook("radarr", fixture("radarr/movie-added.json"))
      yield* home.webhook("radarr", { eventType: "MovieAdded", movie: { title: "Other", tmdbId: 1 } })
      expect(home.watch(duneWatch)).toMatchObject({ service: "radarr", path: "/api/v3/movie?tmdbId=693134" })
      // Radarr still holds it: the search goes on.
      yield* home.snapshot(duneWatch, fixture("radarr/movie-by-tmdb.json"))
      expect(yield* running).toEqual(["movie:tmdb:693134", "movie:tmdb:1"])
      yield* home.snapshot(duneWatch, [])
      expect(yield* running).toEqual(["movie:tmdb:1"])
      // Nothing left to watch for it; the other movie's watch stays.
      expect(home.watch(duneWatch)).toBeUndefined()
      expect(home.watch("radarr:title:movie:tmdb:1")).toBeDefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr not answering, or with what Quai can't read, ends nothing", () =>
    Effect.gen(function*() {
      const home = yield* paired
      yield* home.webhook("radarr", fixture("radarr/movie-added.json"))
      yield* home.snapshot(duneWatch, [], 500)
      yield* home.snapshot(duneWatch, "<html>", 200)
      yield* home.snapshot(duneWatch, { message: "Unauthorized" }, 401)
      yield* home.failWatch(duneWatch)
      expect(yield* running).toEqual(["movie:tmdb:693134"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series is watched once for all its torrents: their activities end together", () =>
    Effect.gen(function*() {
      const home = yield* paired
      yield* home.webhook("sonarr", grab("aaa"))
      yield* home.webhook("sonarr", grab("bbb"))
      yield* home.webhook("sonarr", grab("ccc", { ...series, id: 234, title: "Other", tvdbId: 4070460 }))
      expect(home.state.watches.filter((watch) => watch.id.startsWith("sonarr:title:")).map((watch) => watch.path))
        .toEqual(["/api/v3/series?tvdbId=407046", "/api/v3/series?tvdbId=4070460"])
      yield* home.snapshot(seriesWatch, [series])
      expect(yield* running).toHaveLength(3)
      yield* home.snapshot(seriesWatch, [])
      expect(yield* running).toEqual(["series:tvdb:4070460:dl:ccc"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home that doesn't reach Sonarr watches nothing there", () =>
    Effect.gen(function*() {
      const home = yield* paired
      yield* home.webhook("sonarr", grab("aaa"))
      yield* home.servicesChanged(["radarr"])
      expect(home.watch(seriesWatch)).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))
})
