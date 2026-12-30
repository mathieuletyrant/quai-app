import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import { searchResults } from "@quai/domain/integrations/seerr.ts"
import {
  collectionMovies,
  filmography,
  personPage,
  regionOf,
  SeerrCollection,
  SeerrCombinedCredits,
  SeerrPerson,
  SeerrRecommendations,
  SeerrTitlePage,
  streamingIn,
  titleInfo
} from "@quai/domain/integrations/seerr.ts"
import { Effect, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-09T12:00:00Z")
const services = ["radarr", "sonarr", "seerr"] as const

const page = (name: string) => Schema.decodeUnknownSync(SeerrTitlePage)(fixture(`seerr/${name}.json`))
const recommended = () =>
  searchResults(Schema.decodeUnknownSync(SeerrRecommendations)(fixture("seerr/movie-dune-recommendations.json")))
const credits = () => Schema.decodeUnknownSync(SeerrCombinedCredits)(fixture("seerr/person-villeneuve-credits.json"))

describe("a title's info, read from Seerr", () => {
  it("rates it, lists its cast in billing order and who directed and wrote it, once each", () => {
    const info = titleInfo(page("movie-dune"), [], "FR")
    expect(info.rating).toBe(7.8)
    expect(info.tagline).toBe("Beyond fear, destiny awaits.")
    expect(info.cast.map((person) => [person.name, person.role])).toEqual([
      ["Timothée Chalamet", "Paul Atreides"],
      ["Rebecca Ferguson", "Lady Jessica"],
      ["Oscar Isaac", "Duke Leto Atreides"],
      ["Zendaya", "Chani"]
    ])
    expect(info.cast[0]!.photoUrl).toBe("https://image.tmdb.org/t/p/w185/masked-chalamet.jpg")
    // No photo, or a path that isn't TMDB's: none.
    expect(info.cast[2]!.photoUrl).toBeUndefined()
    expect(info.cast[3]!.photoUrl).toBeUndefined()
    expect(info.crew.map((person) => [person.personId, person.name, person.role])).toEqual([
      [137427, "Denis Villeneuve", "Director, Screenplay"],
      [1076793, "Jon Spaihts", "Screenplay"],
      [1235786, "Frank Herbert", "Novel"]
    ])
    expect(info.studios).toEqual(["Legendary Pictures", "Warner Bros. Pictures"])
  })

  it("names where it streams by subscription in the iPhone's region, TMDB's order; nothing without one", () => {
    expect(streamingIn(page("movie-dune"), "FR")).toEqual([
      { name: "Netflix", logoUrl: "https://image.tmdb.org/t/p/w92/masked-netflix.jpg" },
      { name: "Max", logoUrl: "https://image.tmdb.org/t/p/w92/masked-max.jpg" }
    ])
    expect(streamingIn(page("movie-dune"), "US")).toEqual([{ name: "Max" }])
    expect(streamingIn(page("movie-dune"), "BE")).toEqual([])
    expect(streamingIn(page("movie-dune"), undefined)).toEqual([])
    expect([regionOf(" fr "), regionOf("FRA"), regionOf(""), regionOf(undefined)]).toEqual([
      "FR",
      undefined,
      undefined,
      undefined
    ])
  })

  it("a series: its creators as its crew, its networks before its studios", () => {
    const info = titleInfo(page("tv-prophecy-info"), [], "FR")
    expect(info.crew).toEqual([{ personId: 1229226, name: "Diane Ademu-John", role: "Creator" }])
    expect(inLanguageDeep(info.crew, "fr").map((person) => person.role)).toEqual(["Création"])
    expect(info.studios).toEqual(["HBO", "Legendary Television"])
    expect(info.tagline).toBeUndefined()
    expect(info.streaming).toEqual([])
  })

  it("links its trailer on YouTube: a trailer before a teaser, never another site or a key that isn't YouTube's", () => {
    expect(titleInfo(page("movie-dune"), [], "FR").trailerUrl).toBe("https://www.youtube.com/watch?v=n9xhJrPXop4")
    const videos = (relatedVideos: ReadonlyArray<Record<string, unknown>>) =>
      titleInfo(Schema.decodeUnknownSync(SeerrTitlePage)({ relatedVideos }), [], "FR").trailerUrl
    expect(videos([{ site: "YouTube", key: "abc123DEF_-", type: "Teaser" }])).toBe(
      "https://www.youtube.com/watch?v=abc123DEF_-"
    )
    expect(videos([{ site: "Vimeo", key: "123456", type: "Trailer" }])).toBeUndefined()
    expect(videos([{ site: "YouTube", key: "../../evil?x=1", type: "Trailer" }])).toBeUndefined()
    expect(videos([{ site: "YouTube", key: "abc123DEF_-", type: "Featurette" }])).toBeUndefined()
    expect(videos([])).toBeUndefined()
  })

  it("names the collection a movie is part of; none for a movie in none", () => {
    expect(titleInfo(page("movie-dune"), [], "FR").collection).toEqual({ id: 726871, name: "Dune Collection" })
    expect(titleInfo(Schema.decodeUnknownSync(SeerrTitlePage)({ collection: null }), [], "FR").collection)
      .toBeUndefined()
  })

  it("lists a collection's movies as they came out, those with no date yet last", () => {
    const collection = Schema.decodeUnknownSync(SeerrCollection)(fixture("seerr/collection-dune.json"))
    expect(collectionMovies(collection).map(({ title }) => [title.title, title.year, title.state])).toEqual([
      ["Dune", 2021, "available"],
      ["Dune: Part Two", 2024, "requested"],
      ["Dune: Part Three", undefined, "requestable"]
    ])
  })

  it("a page with nothing but its id: no rating, empty lists", () => {
    expect(titleInfo(Schema.decodeUnknownSync(SeerrTitlePage)({ voteAverage: 0, voteCount: 0 }), [], "FR")).toEqual({
      cast: [],
      crew: [],
      studios: [],
      streaming: [],
      recommendations: []
    })
  })

  it("recommends with where each stands in Seerr and its rating; none while nobody voted", () => {
    expect(recommended().map((title) => [title.title, title.year, title.state, title.rating])).toEqual([
      ["Dune: Part Two", 2024, "requested", 8.1],
      ["Arrival", 2016, "requestable", 7.6],
      ["Dune: Part Three", undefined, "requestable", undefined]
    ])
  })

  it("search results carry their rating too", () => {
    const found = searchResults(Schema.decodeUnknownSync(SeerrRecommendations)(fixture("seerr/search-dune.json")))
    expect(found[0]!.rating).toBe(7.8)
  })
})

describe("a person's page, read from Seerr", () => {
  it("each title once with every part, the latest first, undated projects last, never as oneself", () => {
    expect(filmography(credits()).map((entry) => [entry.title.title, entry.title.year, entry.role])).toEqual([
      ["Dune: Part Two", 2024, "Director"],
      ["Dune", 2021, "Director, Screenplay"],
      ["Arrival", 2016, "Voice (uncredited), Director"],
      ["Dune: Part Three", undefined, "Director"]
    ])
    expect(filmography(credits())[1]!.title.state).toBe("available")
  })

  it("who they are, trimmed, and nothing for what TMDB leaves empty", () => {
    const person = personPage(
      Schema.decodeUnknownSync(SeerrPerson)(fixture("seerr/person-villeneuve.json")),
      undefined
    )
    expect(person).toEqual({
      id: 137427,
      name: "Denis Villeneuve",
      photoUrl: "https://image.tmdb.org/t/p/w185/masked-villeneuve.jpg",
      knownFor: "Directing",
      born: "1967-10-03",
      birthplace: "Bécancour, Québec, Canada",
      biography: "Denis Villeneuve is a French-Canadian film director and writer.",
      filmography: []
    })
  })
})

describe("title info and person routes", () => {
  const iphone = { name: "iPhone de Julie", apnsEnvironment: "development" as const }
  const setUp = ({ reads = appReads.collections, ...options }: FakeHomeOptions & { readonly reads?: string }) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome(options)
      yield* home.connect
      const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
      const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) =>
              next(HttpClientRequest.setHeader(HttpClientRequest.bearerToken(request, token), appReadsHeader, reads))
          )
        )
      )
      return { home, api: api.requests }
    })

  const seerr = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    recordedHome({
      "seerr GET /api/v1/movie/438631": "seerr/movie-dune.json",
      "seerr GET /api/v1/movie/438631/recommendations": "seerr/movie-dune-recommendations.json",
      "seerr GET /api/v1/tv/90228": "seerr/tv-prophecy-info.json",
      "seerr GET /api/v1/collection/726871": "seerr/collection-dune.json",
      "seerr GET /api/v1/person/137427": "seerr/person-villeneuve.json",
      "seerr GET /api/v1/person/137427/combined_credits": "seerr/person-villeneuve-credits.json"
    }, overrides)

  it.effect("a movie's info, its recommendations and where it streams in the iPhone's region", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      const info = yield* api.titleInfo({ params: { kind: "movie", tmdbId: "438631" }, query: { region: "fr" } })
      expect(info.cast).toHaveLength(4)
      expect(info.collection).toEqual({ id: 726871, name: "Dune Collection" })
      expect(info.streaming.map((service) => service.name)).toEqual(["Netflix", "Max"])
      expect(info.trailerUrl).toBe("https://www.youtube.com/watch?v=n9xhJrPXop4")
      expect(info.recommendations.map((title) => title.tmdbId)).toEqual([693134, 329865, 1225914])
      expect(home.calls.map((call) => call.path)).toContain("/api/v1/movie/438631/recommendations?page=1")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series' info, read from Seerr's tv page; no recommendations when Seerr gives none", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerr() })
      const info = yield* api.titleInfo({ params: { kind: "series", tmdbId: "90228" }, query: {} })
      expect(info.crew.map((person) => person.role)).toEqual(["Creator"])
      expect(info.recommendations).toEqual([])
      expect(info.streaming).toEqual([])
      expect(info.trailerUrl).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before collections reads a movie's info without it", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerr(), reads: appReads.titleFiles })
      const info = yield* api.titleInfo({ params: { kind: "movie", tmdbId: "438631" }, query: {} })
      expect("collection" in info).toBe(false)
      expect(info.cast).toHaveLength(4)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a person's page with their filmography", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerr() })
      const person = yield* api.person({ params: { id: "137427" } })
      expect(person.knownFor).toBe("Directing")
      expect(person.filmography.map((entry) => entry.title.tmdbId)).toEqual([693134, 438631, 329865, 1225914])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a person's page alone when their credits fail", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/person/137427/combined_credits": { status: 500 } })
      })
      expect((yield* api.person({ params: { id: "137427" } })).filmography).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a collection's movies, in the library by Radarr whatever Seerr says", () =>
    Effect.gen(function*() {
      const held = { id: 7, title: "Dune: Part Three", tmdbId: 1225914 }
      const { api, home } = yield* setUp({
        services,
        answer: seerr({ "radarr GET /api/v3/movie": { json: [held] } })
      })
      const collection = yield* api.collection({ params: { id: "726871" } })
      expect([collection.id, collection.name]).toEqual([726871, "Dune Collection"])
      expect(collection.titles.map((title) => title.state)).toEqual(["available", "requested", "available"])
      // Movies alone: it doesn't wait for Sonarr.
      expect(home.calls.some((call) => call.path.startsWith("/api/v3/series"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a collection's movie waiting for approval is requested, before Seerr says so", () =>
    Effect.gen(function*() {
      const waits = {
        id: 5,
        status: 1,
        type: "movie",
        is4k: false,
        media: { id: 9, tmdbId: 1225914, mediaType: "movie", status: 2 },
        requestedBy: { displayName: "Julie" }
      }
      const { api } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/request": { json: { results: [waits] } } })
      })
      const { titles } = yield* api.collection({ params: { id: "726871" } })
      expect(titles.find((title) => title.tmdbId === 1225914)?.state).toBe("requested")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a collection Seerr can't read is a RequestFailed; an id that isn't one, or a home without Seerr, NotFound", () =>
    Effect.gen(function*() {
      // Seerr answers a 500, never a 404, for a collection TMDB doesn't know.
      const { api } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/collection/726871": { status: 500 } })
      })
      expect((yield* Effect.flip(api.collection({ params: { id: "726871" } })))._tag).toBe("RequestFailed")
      expect((yield* Effect.flip(api.collection({ params: { id: "0" } })))._tag).toBe("NotFound")
      const { api: without } = yield* setUp({ services: ["radarr"], answer: seerr() })
      expect((yield* Effect.flip(without.collection({ params: { id: "726871" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("what TMDB doesn't know, or an id that isn't one: NotFound; Seerr not answering: RequestFailed", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerr() })
      expect((yield* Effect.flip(api.person({ params: { id: "1" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.person({ params: { id: "villeneuve" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.titleInfo({ params: { kind: "movie", tmdbId: "0" }, query: {} })))._tag).toBe(
        "NotFound"
      )

      const { api: silent } = yield* setUp({ services, answer: () => ({ failed: "unreachable" }) })
      const failed = yield* Effect.flip(silent.titleInfo({ params: { kind: "movie", tmdbId: "438631" }, query: {} }))
      expect(failed).toMatchObject({ _tag: "RequestFailed", message: "Seerr didn't answer" })
      expect(inLanguage(failed.message, "fr")).toBe("Seerr n'a pas répondu")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Seerr: NotFound, and Seerr isn't asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services: ["radarr"], answer: seerr() })
      expect((yield* Effect.flip(api.titleInfo({ params: { kind: "movie", tmdbId: "438631" }, query: {} })))._tag)
        .toBe("NotFound")
      expect(home.calls.filter((call) => call.service === "seerr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
