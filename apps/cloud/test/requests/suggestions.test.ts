import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { playedRead, PlayedResult, playedSeriesIds, seriesRead, watchedOf } from "@quai/domain/integrations/jellyfin.ts"
import type { Watched } from "@quai/domain/integrations/mediaServer.ts"
import { genresNamed, recommended, type SeerrResult } from "@quai/domain/integrations/seerr.ts"
import {
  hiddenIdOf,
  hiddenKey,
  latestSources,
  pool,
  setAsideKey,
  setAsideOf,
  type Source,
  sourcesLimit,
  sourcesOf,
  suggestionsLimit
} from "@quai/domain/suggestions/Suggestions.ts"
import { Effect, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Answer, type Call, type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-09T12:00:00Z")

const title = (tmdbId: number, overrides: Partial<SeerrResult> = {}): SeerrResult => ({
  kind: "movie",
  tmdbId,
  title: `Title ${tmdbId}`,
  state: "requestable",
  ...overrides
})

describe("For you, worked out from the library", () => {
  it("each idea once, with every title recommending it; the most recommended first, then the best rated", () => {
    const ideas = pool([
      { title: "Runner", recommendations: [title(1, { rating: 6 }), title(2, { rating: 9 }), title(3, { rating: 7 })] },
      { title: "Nero", recommendations: [title(3, { rating: 7 }), title(1, { rating: 6 })] },
      // The same title recommended twice by one source counts once.
      { title: "Nero", recommendations: [title(3, { rating: 7 })] }
    ], new Set())
    expect(ideas.map((idea) => [idea.title.tmdbId, idea.because])).toEqual([
      [3, ["Runner", "Nero"]],
      [1, ["Runner", "Nero"]],
      [2, ["Runner"]]
    ])
  })

  it("only titles free to request, none of the library's or the hidden ones; unrated last, then first met", () => {
    const ideas = pool([{
      title: "Runner",
      recommendations: [
        title(1, { state: "available" }),
        title(2, { state: "requested" }),
        title(3, { state: "partial" }),
        title(4),
        title(4, { kind: "series" }),
        title(5),
        title(6, { rating: 5 })
      ]
    }], new Set(["movie:5"]))
    expect(ideas.map((idea) => `${idea.title.kind}:${idea.title.tmdbId}`)).toEqual(["movie:6", "movie:4", "series:4"])
    expect(pool([], new Set())).toEqual([])
  })

  it(`${suggestionsLimit} ideas at most, from the ${sourcesLimit} latest titles added with a TMDB id`, () => {
    // The 100 best: the screen lists them all.
    expect(suggestionsLimit).toBe(100)
    const many = Array.from({ length: 130 }, (_, index) => title(index + 1))
    expect(pool([{ title: "Runner", recommendations: many }], new Set())).toHaveLength(suggestionsLimit)

    const sources: Array<Source> = Array.from({ length: 20 }, (_, index) => ({
      kind: "movie",
      tmdbId: index + 1,
      title: `Title ${index + 1}`,
      addedAt: index * 10
    }))
    const latest = latestSources([...sources, { kind: "series", tmdbId: 0, title: "TVDB only", addedAt: 9_999 }])
    expect(latest).toHaveLength(sourcesLimit)
    expect(latest[0]!.tmdbId).toBe(20)
    expect(latest.some((source) => source.tmdbId === 0)).toBe(false)
    expect(latestSources([])).toEqual([])
  })

  it("a title watched weighs twice one added, and is named apart; `watched` only when one did", () => {
    const ideas = pool([
      { title: "Runner", recommendations: [title(1, { rating: 9 }), title(3)] },
      { title: "Nero", recommendations: [title(1, { rating: 9 })] },
      { title: "Severance", watched: true, recommendations: [title(2, { rating: 6 }), title(3)] }
    ], new Set())
    // 3: watched (2) and added (1); 1: added twice (2), better rated than 2: watched once (2).
    expect(ideas.map((idea) => [idea.title.tmdbId, idea.because, idea.watched])).toEqual([
      [3, ["Runner"], ["Severance"]],
      [1, ["Runner", "Nero"], undefined],
      [2, [], ["Severance"]]
    ])
    expect(Object.hasOwn(ideas[1]!, "watched")).toBe(false)
  })

  it("the titles watched last come first, once each, as the library names them; then the ones added last", () => {
    const added: Array<Source> = [
      { kind: "movie", tmdbId: 1, title: "Runner", addedAt: 300 },
      { kind: "movie", tmdbId: 2, title: "Arrival", addedAt: 200 },
      { kind: "series", tmdbId: 3, title: "Severance", addedAt: 100 }
    ]
    const watched: Array<Watched> = [
      { kind: "movie", tmdbId: 2, title: "Premier Contact", playedAt: 50 },
      { kind: "series", tmdbId: 3, title: "Severance", playedAt: 90 },
      // Someone else watched it later: the latest counts.
      { kind: "movie", tmdbId: 2, title: "Premier Contact", playedAt: 120 },
      // Played on Jellyfin, not in Radarr: Jellyfin's name.
      { kind: "movie", tmdbId: 9, title: "Home Alone", playedAt: 10 }
    ]
    expect(sourcesOf(watched, added).map((source) => [source.title, source.watched])).toEqual([
      ["Arrival", true],
      ["Severance", true],
      ["Home Alone", true],
      ["Runner", false]
    ])
    expect(sourcesOf([], added).every((source) => !source.watched)).toBe(true)
    expect(sourcesOf([], [])).toEqual([])
    const many = Array.from({ length: 20 }, (_, index): Watched => ({
      kind: "movie",
      tmdbId: index + 100,
      title: `Watched ${index}`,
      playedAt: index
    }))
    const sources = sourcesOf(many, added)
    expect(sources.filter((source) => source.watched)).toHaveLength(sourcesLimit)
    expect(sources[0]!.title).toBe("Watched 19")
    expect(sources.filter((source) => !source.watched).map((source) => source.title)).toEqual([
      "Runner",
      "Arrival",
      "Severance"
    ])
  })

  it("what a Jellyfin user watched: movies by their TMDB id, a series by its episodes, the last played dating it", () => {
    const played = (name: string) => Schema.decodeUnknownSync(PlayedResult)(fixture(`jellyfin/${name}.json`))
    const episodes = played("played-episodes")
    expect(playedSeriesIds(episodes)).toEqual(["5e6f7a8b9c0d41e2f3a4b5c6d7e8f9a0"])
    expect(watchedOf({ movies: played("played-movies"), episodes, series: played("series-played") })).toEqual([
      // The home video has no TMDB id: left out.
      { kind: "movie", tmdbId: 329865, title: "Premier Contact", playedAt: Date.parse("2026-12-08T21:40:12Z") / 1000 },
      { kind: "series", tmdbId: 95396, title: "Severance", playedAt: Date.parse("2026-12-07T22:05:41Z") / 1000 }
    ])
    // The series couldn't be read: its episodes alone name no TMDB id.
    expect(watchedOf({ movies: { Items: [] }, episodes, series: { Items: [] } })).toEqual([])
    expect(watchedOf({
      movies: {
        Items: [{ Id: "1", Name: "Undated", ProviderIds: { tmdb: "12" }, UserData: { LastPlayedDate: null } }]
      },
      episodes: { Items: [] },
      series: { Items: [] }
    })).toEqual([{ kind: "movie", tmdbId: 12, title: "Undated", playedAt: 0 }])
  })

  it("asks Jellyfin for what a user played, the latest first, and for those episodes' series", () => {
    const query = (path: string) => Object.fromEntries(new URLSearchParams(path.split("?")[1]))
    expect(query(playedRead("u1", "Movie").path)).toMatchObject({
      userId: "u1",
      IncludeItemTypes: "Movie",
      Filters: "IsPlayed",
      SortBy: "DatePlayed",
      SortOrder: "Descending",
      Fields: "ProviderIds"
    })
    expect(query(seriesRead("u1", ["b", "a"]).path)).toMatchObject({
      userId: "u1",
      Ids: "a,b",
      Recursive: "true",
      IncludeItemTypes: "Series",
      Fields: "ProviderIds"
    })
  })

  it("each idea names the keys of the titles recommending it, watched first, each once", () => {
    const ideas = pool([
      { id: "movie:9", title: "Arrival", watched: true, recommendations: [title(1)] },
      { id: "movie:7", title: "Runner", recommendations: [title(1), title(1)] },
      // From a source without a key (none before): named, never one to set aside.
      { title: "Nero", recommendations: [title(1), title(2)] }
    ], new Set())
    expect(ideas.map((idea) => [idea.title.tmdbId, idea.sources])).toEqual([
      [1, [{ id: "movie:9", title: "Arrival" }, { id: "movie:7", title: "Runner" }]],
      [2, undefined]
    ])
    expect(Object.hasOwn(ideas[1]!, "sources")).toBe(false)
  })

  it("a title set aside is no source, watched or added: the next one comes instead", () => {
    const added: Array<Source> = Array.from({ length: sourcesLimit + 1 }, (_, index) => ({
      kind: "movie",
      tmdbId: index + 1,
      title: `Added ${index + 1}`,
      addedAt: index
    }))
    const watched: Array<Watched> = [
      { kind: "movie", tmdbId: 100, title: "Christmas Movie", playedAt: 20 },
      { kind: "movie", tmdbId: 101, title: "Arrival", playedAt: 10 }
    ]
    const sources = sourcesOf(watched, added, new Set(["movie:100", `movie:${sourcesLimit + 1}`]))
    expect(sources.filter((source) => source.watched).map((source) => source.title)).toEqual(["Arrival"])
    const fromAdded = sources.filter((source) => !source.watched)
    expect(fromAdded).toHaveLength(sourcesLimit)
    expect(fromAdded[0]!.title).toBe(`Added ${sourcesLimit}`)
    expect(fromAdded.at(-1)!.title).toBe("Added 1")
    expect(sourcesOf(watched, added, new Set())).toEqual(sourcesOf(watched, added))
  })

  it("the titles set aside, from their documents: the latest first, one unreadable skipped", () => {
    expect(setAsideKey("movie:550")).toBe("suggestions/set-aside/movie-550")
    expect(setAsideOf([
      { key: setAsideKey("movie:550"), value: { title: "Fight Club", at: 1 } },
      { key: setAsideKey("series:95396"), value: { title: "Severance", at: 2 } },
      { key: setAsideKey("movie:1"), value: { at: 3 } }
    ])).toEqual([
      { id: "series:95396", title: "Severance", at: 2 },
      { id: "movie:550", title: "Fight Club", at: 1 }
    ])
    expect(setAsideOf([])).toEqual([])
  })

  it("an idea's genres, named from its key; none named leaves the idea without them", () => {
    const ideas = pool(
      [{ title: "Runner", recommendations: [title(1), title(2), title(1, { kind: "series" })] }],
      new Set(),
      (key) => key === "movie:1" ? ["Drama", "Mystery"] : []
    )
    expect(ideas.map((idea) => [`${idea.title.kind}:${idea.title.tmdbId}`, idea.genres])).toEqual([
      ["movie:1", ["Drama", "Mystery"]],
      ["movie:2", undefined],
      ["series:1", undefined]
    ])
    expect(Object.hasOwn(ideas[1]!, "genres")).toBe(false)
    // Nobody names them (a Quai Home's Seerr that didn't): no idea has any.
    expect(pool([{ title: "Runner", recommendations: [title(1)] }], new Set())[0]).not.toHaveProperty("genres")
  })

  it("TMDB's genres in words, in its order, each once; a number without a name is left out", () => {
    const names = new Map([[18, "Drama"], [878, "Science Fiction"], [9648, " "], [1, "Drama"]])
    expect(genresNamed([878, 18, 9648, 404, 1], names)).toEqual(["Science Fiction", "Drama"])
    expect(genresNamed([], names)).toEqual([])
    expect(genresNamed([18], new Map())).toEqual([])
  })

  it("the titles recommended carry their genres' numbers; none for a title Seerr gives none", () => {
    const page = fixture("seerr/movie-runner-recommendations.json") as Parameters<typeof recommended>[0]
    expect(recommended(page).map(({ genreIds, title }) => [title.title, genreIds])).toEqual([
      ["Dune: Part Two", [878, 12]],
      ["Sicario", [28, 80, 53]],
      ["Arrival", [18, 878, 9648]]
    ])
    expect(
      recommended({
        results: [
          { id: 1, mediaType: "movie", title: "Bare" },
          { id: 2, mediaType: "movie", title: "Null", genreIds: null },
          // A person isn't a title.
          { id: 3, mediaType: "person", name: "Someone", genreIds: [18] }
        ]
      }).map(({ genreIds, title }) => [title.title, genreIds])
    ).toEqual([["Bare", []], ["Null", []]])
    expect(recommended({ results: [] })).toEqual([])
  })

  it("a hidden idea's document says which it is", () => {
    expect(hiddenKey("movie:438631")).toBe("suggestions/hidden/movie-438631")
    expect(hiddenIdOf(hiddenKey("series:95396"))).toBe("series:95396")
  })
})

describe("For you routes", () => {
  const services = ["radarr", "sonarr", "seerr"] as const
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
      const api = yield* HttpApiTest.groups(QuaiApi, ["requests", "fixes"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      return { home, api: api.requests, fixes: api.fixes }
    })

  // The library: Runner and Nero added last, then Severance, The Bear, Dune: Part Two. TMDB knows
  // nothing to recommend for the last two (404).
  const library = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    recordedHome({
      "radarr GET /api/v3/movie": "radarr/movies.json",
      "sonarr GET /api/v3/series": "sonarr/series.json",
      "seerr GET /api/v1/movie/1084199/recommendations": "seerr/movie-runner-recommendations.json",
      "seerr GET /api/v1/movie/1311031/recommendations": "seerr/movie-nero-recommendations.json",
      "seerr GET /api/v1/tv/95396/recommendations": "seerr/tv-severance-recommendations.json",
      "seerr GET /api/v1/genres/movie": "seerr/genres-movie.json",
      "seerr GET /api/v1/genres/tv": "seerr/genres-tv.json"
    }, overrides)

  // On Jellyfin, Admin watched Arrival (Premier Contact), not in Radarr; Guest, Severance's episodes.
  const jellyfin = (call: Call): Answer => {
    const query = new URLSearchParams(call.path.split("?")[1])
    if (query.get("Ids") !== null) return { json: fixture("jellyfin/series-played.json") }
    const admin = query.get("userId") === "5f2b9c1e8a7d4f3b9e6c0a1d2b3c4e5f"
    if (query.get("IncludeItemTypes") === "Movie") {
      return { json: admin ? fixture("jellyfin/played-movies.json") : { Items: [] } }
    }
    return { json: admin ? { Items: [] } : fixture("jellyfin/played-episodes.json") }
  }
  const watching = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    library({
      "jellyfin GET /Users": "jellyfin/users.json",
      "jellyfin GET /Items": jellyfin,
      "seerr GET /api/v1/movie/329865/recommendations": "seerr/movie-runner-recommendations.json",
      ...overrides
    })

  const ids = (
    list: { readonly items: ReadonlyArray<{ readonly title: { readonly kind: string; readonly tmdbId?: number } }> }
  ) => list.items.map((idea) => `${idea.title.kind}:${idea.title.tmdbId}`)

  it.effect("ideas from the latest titles added, none already in the library or asked for", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: library() })
      const list = yield* api.suggestions({ query: {} })
      expect(list.status).toBe("ok")
      expect(list.checkedAt).toBe(now / 1000)
      // Arrival twice recommended; Silo better rated than Sicario. Dune: Part Two and Runner are in
      // the library, Black Mirror is requested.
      expect(ids(list)).toEqual(["movie:329865", "series:125988", "movie:273481"])
      expect(list.items[0]!.because).toEqual(["Runner", "Nero"])
      expect(list.items[1]).toMatchObject({ because: ["Severance"], title: { title: "Silo", rating: 8.1 } })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pull works the ideas out again, Seerr and the libraries read anew within the minute", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: library() })
      yield* api.suggestions({ query: {} })
      const asked = home.calls.length
      // Not a pull: the ideas kept, nothing read.
      yield* api.suggestions({ query: {} })
      expect(home.calls.length).toBe(asked)
      yield* api.suggestions({ query: { read: "now" } })
      const anew = home.calls.slice(asked).map((call) => `${call.service} ${call.path.split("?")[0]}`)
      expect(anew).toContain("radarr /api/v3/movie")
      expect(anew).toContain("seerr /api/v1/movie/1084199/recommendations")
    }).pipe(Effect.provide(TestApp)))

  it.effect("each idea's genres, as TMDB names its kind's", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: library() })
      const list = yield* api.suggestions({ query: {} })
      expect(list.items.map((idea) => [idea.title.title, idea.genres])).toEqual([
        ["Arrival", ["Drama", "Science Fiction", "Mystery"]],
        // A series' numbers are named by the series' genres: 10765 is none of the movies'.
        ["Silo", ["Sci-Fi & Fantasy", "Drama"]],
        ["Sicario", ["Action", "Crime", "Thriller"]]
      ])
      // Asked once per kind each time the ideas are worked out.
      expect(home.calls.filter((call) => call.path.startsWith("/api/v1/genres/")).map((call) => call.path).sort())
        .toEqual(["/api/v1/genres/movie", "/api/v1/genres/tv"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr not naming a kind's genres: its ideas go without, ideas all the same", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: library({
          "seerr GET /api/v1/genres/movie": { status: 500 },
          "seerr GET /api/v1/genres/tv": { json: [] }
        })
      })
      const list = yield* api.suggestions({ query: {} })
      expect(list.status).toBe("ok")
      expect(ids(list)).toEqual(["movie:329865", "series:125988", "movie:273481"])
      expect(list.items.some((idea) => idea.genres !== undefined)).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("what anyone watched on Jellyfin: never an idea, and its recommendations weigh more", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: [...services, "jellyfin"], answer: watching() })
      const list = yield* api.suggestions({ query: {} })
      // Arrival was watched: out. Sicario, recommended by Arrival watched and Runner added, first;
      // Silo, by Severance watched, next. Arrival isn't in Radarr: named as Jellyfin names it.
      expect(ids(list)).toEqual(["movie:273481", "series:125988"])
      expect(list.items[0]).toMatchObject({ because: ["Runner"], watched: ["Premier Contact"] })
      expect(list.items[1]).toMatchObject({ because: [], watched: ["Severance"] })
    }).pipe(Effect.provide(TestApp)))

  // On Plex, the same: Arrival played by one account, two episodes of Severance by another.
  const plexHistory = {
    MediaContainer: {
      Metadata: [
        { ratingKey: "500", type: "movie", title: "Premier Contact", viewedAt: 1_765_700_000, accountID: 1 },
        { ratingKey: "611", type: "episode", grandparentKey: "/library/metadata/600", viewedAt: 1_765_800_000 },
        { ratingKey: "612", type: "episode", grandparentKey: "/library/metadata/600", viewedAt: 1_765_600_000 }
      ]
    }
  }
  const plexTitles = {
    MediaContainer: {
      Metadata: [
        { ratingKey: "500", type: "movie", title: "Premier Contact", Guid: [{ id: "tmdb://329865" }] },
        { ratingKey: "600", type: "show", title: "Severance", Guid: [{ id: "tmdb://95396" }, { id: "tvdb://371980" }] }
      ]
    }
  }
  const onPlex = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    library({
      "plex GET /status/sessions/history/all": { json: plexHistory },
      "plex GET /library/metadata/500,600": { json: plexTitles },
      "seerr GET /api/v1/movie/329865/recommendations": "seerr/movie-runner-recommendations.json",
      ...overrides
    })

  it.effect("what anyone watched on Plex counts the same: never an idea, and it recommends", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: [...services, "plex"], answer: onPlex() })
      const list = yield* api.suggestions({ query: {} })
      expect(ids(list)).toEqual(["movie:273481", "series:125988"])
      expect(list.items[0]).toMatchObject({ because: ["Runner"], watched: ["Premier Contact"] })
      expect(list.items[1]).toMatchObject({ because: [], watched: ["Severance"] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on both: what was watched on either, a title watched on both once", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services: [...services, "jellyfin", "plex"],
        answer: watching({
          "plex GET /status/sessions/history/all": { json: plexHistory },
          "plex GET /library/metadata/500,600": { json: plexTitles }
        })
      })
      const list = yield* api.suggestions({ query: {} })
      expect(ids(list)).toEqual(["movie:273481", "series:125988"])
      expect(list.items[0]).toMatchObject({ watched: ["Premier Contact"] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex silent: the ideas from the titles added alone", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services: [...services, "plex"],
        answer: onPlex({ "plex GET /status/sessions/history/all": { status: 500 } })
      })
      const list = yield* api.suggestions({ query: {} })
      expect(list.status).toBe("ok")
      expect(ids(list)).toEqual(["movie:329865", "series:125988", "movie:273481"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin silent: the ideas from the titles added alone", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services: [...services, "jellyfin"],
        answer: watching({ "jellyfin GET /Items": { status: 500 } })
      })
      const list = yield* api.suggestions({ query: {} })
      expect(list.status).toBe("ok")
      expect(ids(list)).toEqual(["movie:329865", "series:125988", "movie:273481"])
      expect(list.items.some((idea) => idea.watched !== undefined)).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title deleted from To fix recommends no more, from now", () =>
    Effect.gen(function*() {
      const movies = fixture("radarr/movies.json") as ReadonlyArray<{ readonly id: number }>
      const state = { deleted: false }
      const { api, fixes } = yield* setUp({
        services,
        answer: library({
          "radarr GET /api/v3/queue": "radarr/queue.json",
          "radarr GET /api/v3/wanted/missing": "radarr/wanted-missing.json",
          "radarr GET /api/v3/history/since": "radarr/history-since.json",
          // Runner, not monitored and without its file: To fix offers to delete it.
          "radarr GET /api/v3/movie": () => ({
            json: movies.flatMap((movie) =>
              movie.id !== 48 ? [movie] : state.deleted ? [] : [{ ...movie, monitored: false }]
            )
          }),
          "radarr DELETE /api/v3/movie/48": () => {
            state.deleted = true
            return { json: {} }
          }
        })
      })
      const because = Effect.map(
        api.suggestions({ query: {} }),
        (list) => new Set(list.items.flatMap((idea) => idea.because))
      )
      expect(yield* because).toEqual(new Set(["Runner", "Nero", "Severance"]))
      yield* fixes.delete({ params: { id: "unmonitored-movie-48" } })
      // Outdated by the delete: worked out again for this reader.
      expect(yield* because).toEqual(new Set(["Nero", "Severance"]))
    }).pipe(Effect.provide(TestApp)))

  it.effect("an idea hidden stays hidden for the whole home; an id that isn't one: NotFound", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: library() })
      yield* api.suggestions({ query: {} })
      yield* api.hideSuggestion({ params: { id: "movie:329865" } })
      expect(ids(yield* api.suggestions({ query: {} }))).toEqual(["series:125988", "movie:273481"])
      expect(home.documents.has("suggestions/hidden/movie-329865")).toBe(true)

      for (const id of ["movie:", "season:1", "329865", "movie:12a"]) {
        expect((yield* Effect.flip(api.hideSuggestion({ params: { id } })))._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title set aside: no idea from it for the whole home, until it is brought back", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: library() })
      const before = yield* api.suggestions({ query: {} })
      expect(before.setAside).toBeUndefined()
      // Silo comes from Severance alone, Arrival from Runner and Nero.
      expect(before.items[1]).toMatchObject({
        title: { title: "Silo" },
        sources: [{ id: "series:95396", title: "Severance" }]
      })
      expect(before.items[0]!.sources!.map((source) => source.title)).toEqual(["Runner", "Nero"])

      yield* api.setAsideIdeaSource({ params: { id: "series:95396" } })
      const aside = yield* api.suggestions({ query: {} })
      expect(ids(aside)).not.toContain("series:125988")
      expect(aside.items.some((idea) => idea.because.includes("Severance"))).toBe(false)
      expect(aside.setAside).toEqual([{ id: "series:95396", title: "Severance" }])
      expect(home.documents.get("suggestions/set-aside/series-95396")).toEqual({ title: "Severance", at: now })
      expect(home.calls.filter((call) => call.path.startsWith("/api/v1/tv/95396")).length).toBe(1)

      yield* api.bringBackIdeaSource({ params: { id: "series:95396" } })
      const back = yield* api.suggestions({ query: {} })
      expect(ids(back)).toEqual(ids(before))
      expect(back.setAside).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("only a source of the ideas is set aside, only a title set aside brought back: else NotFound", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: library() })
      for (const id of ["movie:", "329865", "movie:12a", "movie:1084199x", "movie:550"]) {
        expect((yield* Effect.flip(api.setAsideIdeaSource({ params: { id } })))._tag).toBe("NotFound")
      }
      expect((yield* Effect.flip(api.bringBackIdeaSource({ params: { id: "movie:1084199" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.bringBackIdeaSource({ params: { id: "nope" } })))._tag).toBe("NotFound")
      expect([...home.documents.keys()].some((key) => key.startsWith("suggestions/set-aside/"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent: the last ideas stay, and since when it is silent", () =>
    Effect.gen(function*() {
      let silent = false
      const recorded = library()
      const answer = (call: Call): Answer =>
        silent && call.service === "seerr" ? { failed: "unreachable" } : recorded(call)
      const { api } = yield* setUp({ services, answer })
      expect(ids(yield* api.suggestions({ query: {} }))).toHaveLength(3)

      silent = true
      yield* TestClock.adjust("2 minutes")
      const kept = yield* api.suggestions({ query: { read: "now", unavailable: "since" } })
      expect(kept.status).toBe("unavailable")
      expect(ids(kept)).toHaveLength(3)
      expect(kept.unavailableSince).toBe(now / 1000 + 120)

      silent = false
      const back = yield* api.suggestions({ query: { read: "now", unavailable: "since" } })
      expect(back.status).toBe("ok")
      expect(back.unavailableSince).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr and Sonarr silent: unavailable, Seerr not asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: () => ({ status: 500 }) })
      const list = yield* api.suggestions({ query: {} })
      expect(list).toMatchObject({ items: [], status: "unavailable" })
      expect(home.calls.filter((call) => call.service === "seerr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an empty library: no ideas, and nothing to say about it", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: library({ "radarr GET /api/v3/movie": { json: [] }, "sonarr GET /api/v3/series": { json: [] } })
      })
      expect(yield* api.suggestions({ query: {} })).toMatchObject({ items: [], status: "ok" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Seerr: not configured, and Seerr isn't asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services: ["radarr", "sonarr"], answer: library() })
      expect(yield* api.suggestions({ query: {} })).toEqual({ items: [], status: "notConfigured" })
      expect(home.calls.filter((call) => call.service === "seerr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
