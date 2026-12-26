import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import { inTurn } from "@quai/domain/integrations/arr.ts"
import { foundMovie, FoundMovies } from "@quai/domain/integrations/radarr.ts"
import { posterUrl, seasonChoices, SeerrSeries } from "@quai/domain/integrations/seerr.ts"
import { foundSeries, FoundSeriesList, seasonsToAdd } from "@quai/domain/integrations/sonarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-11-20T10:00:00Z")
const services = ["radarr", "sonarr", "seerr"] as const

/** Seerr's pending requests: Dune: Part Three waits for approval. */
const pending = () => {
  const page = fixture("seerr/requests-pending.json") as { results: Array<{ media: object }> }
  const [first] = page.results
  return { ...page, results: [{ ...first, media: { ...first!.media, tmdbId: 1225914 } }] }
}

/**
 * Quai Home answering Radarr's and Sonarr's lookups and Seerr from the recordings; `created` is
 * what a new request answers.
 */
const seerrAnswers = (
  created: () => { status?: number; json: unknown } = () => ({
    status: 201,
    json: fixture("seerr/request-created.json")
  })
) =>
  recordedHome({
    "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup-dune.json",
    "sonarr GET /api/v3/series/lookup": "sonarr/series-lookup-dune.json",
    "seerr GET /api/v1/request": () => ({ json: pending() }),
    "seerr GET /api/v1/tv/95396": "seerr/tv.json",
    "seerr GET /api/v1/user": "seerr/users.json",
    "seerr POST /api/v1/request": () => created()
  })

describe("a Seerr title's poster", () => {
  it("is TMDB's from its path, or a whole https address as it is", () => {
    expect(posterUrl("/d5NXSklXo0qyIYkgV94XAgMIckC.jpg")).toBe(
      "https://image.tmdb.org/t/p/w342/d5NXSklXo0qyIYkgV94XAgMIckC.jpg"
    )
    expect(posterUrl("https://quai.stream/posters/sintel.jpg")).toBe("https://quai.stream/posters/sintel.jpg")
  })

  it("is none when missing, or anything else than those", () => {
    for (
      const path of [undefined, null, "", "http://quai.stream/a.jpg", "https://", "/../a b.jpg", "javascript:alert(1)"]
    ) {
      expect(posterUrl(path)).toBeUndefined()
    }
  })
})

const movies = () => Schema.decodeUnknownSync(FoundMovies)(fixture("radarr/movie-lookup-dune.json"))
const series = () => Schema.decodeUnknownSync(FoundSeriesList)(fixture("sonarr/series-lookup-dune.json"))

describe("the Search, read from Radarr's and Sonarr's lookups", () => {
  it("a movie: free to add, or in the library once Radarr holds it", () => {
    expect(movies().map(foundMovie).map((found) => [found.tmdbId, found.title, found.year, found.state])).toEqual([
      [438631, "Dune", 2021, "requestable"],
      [693134, "Dune: Part Two", 2024, "available"],
      [841, "Dune", 1984, "requestable"],
      [1225914, "Dune: Part Three", undefined, "requestable"]
    ])
    expect(foundMovie(movies()[0]!)).toEqual({
      kind: "movie",
      tmdbId: 438631,
      title: "Dune",
      year: 2021,
      posterUrl: "https://image.tmdb.org/t/p/original/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
      overview: expect.stringContaining("Paul Atreides"),
      rating: 7.8,
      runtimeMinutes: 155,
      genres: ["Science Fiction", "Adventure"],
      state: "requestable"
    })
    // Nobody voted, nothing known: left out, not zero.
    expect(foundMovie(movies()[3]!)).toEqual({
      kind: "movie",
      tmdbId: 1225914,
      title: "Dune: Part Three",
      state: "requestable"
    })
  })

  it("a series: by its TVDB id, its TMDB one only when Sonarr links it; partly in the library while seasons are left out", () => {
    expect(series().map(foundSeries).map((found) => [found.tvdbId, found.tmdbId, found.network, found.state])).toEqual([
      [403245, 90228, "HBO", "requestable"],
      [76246, undefined, "Syfy", "requestable"],
      [72023, 2109, "Syfy", "partial"]
    ])
    expect(foundSeries(series()[0]!)).toMatchObject({
      rating: 7,
      runtimeMinutes: 60,
      genres: ["Drama", "Science Fiction"]
    })
    const [, , children] = series()
    expect(
      foundSeries({ ...children!, seasons: children!.seasons!.map((season) => ({ ...season, monitored: true })) }).state
    )
      .toBe("available")
  })

  it("a series' seasons to add: the monitored ones in the library, one with files partly, none of a series Sonarr lacks", () => {
    const [prophecy, , children] = series()
    expect(seasonsToAdd(prophecy!)).toEqual([{ number: 1, state: "requestable" }])
    expect(seasonsToAdd(children!)).toEqual([
      { number: 1, episodes: 3, state: "available" },
      { number: 2, episodes: 3, state: "partial" },
      { number: 3, episodes: 3, state: "requestable" }
    ])
  })

  it("a movie and a series in turn, the longer list going on alone", () => {
    expect(inTurn(["m1", "m2", "m3"], ["s1"])).toEqual(["m1", "s1", "m2", "m3"])
    expect(inTurn([], ["s1", "s2"])).toEqual(["s1", "s2"])
    expect(inTurn([], [])).toEqual([])
  })
})

describe("Seerr's seasons, read", () => {
  it("lists a series' seasons but the specials: in the library, asked for, or free to request", () => {
    expect(seasonChoices(Schema.decodeUnknownSync(SeerrSeries)(fixture("seerr/tv.json")))).toEqual([
      { number: 1, episodes: 9, state: "available" },
      { number: 2, episodes: 10, state: "requested" },
      { number: 3, episodes: 1, state: "requestable" }
    ])
  })
})

describe("search and request routes", () => {
  const iphone = { name: "iPhone de Julie", apnsEnvironment: "development" as const }
  const setUp = (options: FakeHomeOptions) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome(options)
      yield* home.connect
      const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
      const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["requests", "devices"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      const posts = () =>
        home.calls.filter((call) => call.method === "POST")
      return { home, api: api.requests, devices: api.devices, posts }
    })

  it.effect("searches Radarr and Sonarr, a movie and a series in turn, what waits in Seerr requested", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ services, answer: seerrAnswers() })
      const found = yield* api.search({ query: { query: "  dune  " } })
      expect(found.status).toBe("ok")
      expect(found.items.map((result) => [result.kind, result.title, result.state])).toEqual([
        ["movie", "Dune", "requestable"],
        ["series", "Dune: Prophecy", "requestable"],
        ["movie", "Dune: Part Two", "available"],
        ["series", "Frank Herbert's Dune", "requestable"],
        ["movie", "Dune", "requestable"],
        ["series", "Children of Dune", "partial"],
        ["movie", "Dune: Part Three", "requested"]
      ])
      const paths = home.calls.map((call) => call.path)
      expect(paths).toContain("/api/v3/movie/lookup?term=dune")
      expect(paths).toContain("/api/v3/series/lookup?term=dune")
      expect(paths.some((path) => path.startsWith("/api/v1/search"))).toBe(false)
      const calls = home.calls.length
      expect(yield* api.search({ query: { query: "   " } })).toEqual({ items: [], status: "ok" })
      expect(home.calls).toHaveLength(calls)
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Seerr: Radarr and Sonarr alone, nothing requested", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ services: ["radarr", "sonarr"], answer: seerrAnswers() })
      const found = yield* api.search({ query: { query: "dune" } })
      expect(found.status).toBe("ok")
      expect(found.items.map((result) => result.state)).not.toContain("requested")
      expect(found.items).toHaveLength(7)
      expect(home.calls.filter((call) => call.service === "seerr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Sonarr alone: its series", () =>
    Effect.gen(function*() {
      const onlySonarr = yield* setUp({ services: ["sonarr"], answer: seerrAnswers() })
      expect((yield* onlySonarr.api.search({ query: { query: "dune" } })).items.map((result) => result.kind))
        .toEqual(["series", "series", "series"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Sonarr silent: Radarr's movies all the same", () =>
    Effect.gen(function*() {
      const silent = yield* setUp({
        services: ["radarr", "sonarr"],
        answer: (call) => call.service === "sonarr" ? { failed: "unreachable" } : seerrAnswers()(call)
      })
      const found = yield* silent.api.search({ query: { query: "dune" } })
      expect(found.status).toBe("ok")
      expect(found.items.map((result) => result.kind)).toEqual(["movie", "movie", "movie", "movie"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("lists a series' seasons to choose from", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerrAnswers() })
      const { seasons } = yield* api.seasons({ params: { tmdbId: "95396" } })
      expect(seasons.map((season) => [season.number, season.state])).toEqual([[1, "available"], [2, "requested"], [
        3,
        "requestable"
      ]])
      expect((yield* Effect.flip(api.seasons({ params: { tmdbId: "dune" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("requests a movie as Seerr's admin while the iPhone chose nobody, then as the user it chose", () =>
    Effect.gen(function*() {
      const { api, devices, posts } = yield* setUp({ services, answer: seerrAnswers() })
      expect(yield* api.create({ payload: { kind: "movie", tmdbId: 841 } })).toEqual({ status: "approved" })
      yield* devices.savePreferences({ payload: { seerrUserId: 2 } })
      yield* api.create({ payload: { kind: "movie", tmdbId: 841 } })
      expect(posts().map((call) => [call.path, call.body])).toEqual([
        ["/api/v1/request", { mediaType: "movie", mediaId: 841 }],
        ["/api/v1/request", { mediaType: "movie", mediaId: 841, userId: 2 }]
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      const created = entries.filter((entry) => entry.kind === "request.created")
      expect(created).toMatchObject([
        { text: "Requested TMDB 841 from iPhone de Julie", headline: "TMDB 841", subline: "Requested" },
        { text: "Requested TMDB 841 for Julie from iPhone de Julie", metadata: [{ label: "For", value: "Julie" }] }
      ])
      expect(inLanguageDeep(created, "fr")).toMatchObject([
        { text: "Demandé depuis iPhone de Julie\u00a0: TMDB 841", headline: "TMDB 841", subline: "Demandé" },
        {
          text: "Demandé depuis iPhone de Julie\u00a0: TMDB 841, pour Julie",
          metadata: [{ label: "Pour", value: "Julie" }]
        }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("requests the seasons chosen of a series, and says when Seerr left it waiting", () =>
    Effect.gen(function*() {
      const { api, posts } = yield* setUp({
        services,
        answer: seerrAnswers(() => ({
          status: 201,
          json: { ...(fixture("seerr/request-created.json") as object), status: 1 }
        }))
      })
      expect(yield* api.create({ payload: { kind: "series", tmdbId: 90228, seasons: [2, 1, 2] } })).toEqual({
        status: "pending"
      })
      expect(posts().map((call) => call.body)).toEqual([{ mediaType: "tv", mediaId: 90228, seasons: [1, 2] }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("refuses a series with no season, or a movie with some, before asking Seerr", () =>
    Effect.gen(function*() {
      const { api, posts } = yield* setUp({ services, answer: seerrAnswers() })
      expect((yield* Effect.flip(api.create({ payload: { kind: "series", tmdbId: 90228 } })))._tag).toBe(
        "RequestFailed"
      )
      expect((yield* Effect.flip(api.create({ payload: { kind: "series", tmdbId: 90228, seasons: [] } })))._tag).toBe(
        "RequestFailed"
      )
      expect((yield* Effect.flip(api.create({ payload: { kind: "movie", tmdbId: 841, seasons: [1] } })))._tag).toBe(
        "RequestFailed"
      )
      expect(posts()).toEqual([])
      const noSeason = yield* Effect.flip(api.create({ payload: { kind: "series", tmdbId: 90228 } }))
      expect(noSeason).toMatchObject({ message: "Choose at least one season." })
      expect(inLanguage(noSeason.message, "fr")).toBe("Choisissez au moins une saison.")
      const seasons = yield* Effect.flip(api.create({ payload: { kind: "movie", tmdbId: 841, seasons: [1] } }))
      expect(seasons).toMatchObject({ message: "A movie has no seasons." })
      expect(inLanguage(seasons.message, "fr")).toBe("Un film n'a pas de saisons.")
    }).pipe(Effect.provide(TestApp)))

  it.effect("passes Seerr's refusal on, in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: seerrAnswers(() => ({ status: 409, json: { message: "Request for this media already exists." } }))
      })
      const refused = yield* Effect.flip(api.create({ payload: { kind: "movie", tmdbId: 438631 } }))
      expect(refused).toMatchObject({ _tag: "RequestFailed", message: "Request for this media already exists." })
    }).pipe(Effect.provide(TestApp)))

  it.effect("lists Seerr's users by the names Seerr gives them", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerrAnswers() })
      expect(yield* api.users()).toEqual({
        items: [{ id: 1, name: "Mathieu" }, { id: 2, name: "Julie" }],
        status: "ok"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Seerr: nothing to request; without Radarr and Sonarr: nothing to search", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: ["radarr"] })
      expect((yield* Effect.flip(api.create({ payload: { kind: "movie", tmdbId: 841 } })))._tag).toBe("NotFound")
      const onlySeerr = yield* setUp({ services: ["seerr"] })
      expect(yield* onlySeerr.api.search({ query: { query: "dune" } })).toEqual({ items: [], status: "notConfigured" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("neither Radarr nor Sonarr answering the search: unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: () => ({ failed: "unreachable" }) })
      expect(yield* api.search({ query: { query: "dune" } })).toEqual({ items: [], status: "unavailable" })
    }).pipe(Effect.provide(TestApp)))
})
