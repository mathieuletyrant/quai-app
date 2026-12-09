import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi, type SearchResult } from "@quai/api"
import {
  hiddenIdOf,
  hiddenKey,
  latestSources,
  pool,
  type Source,
  sourcesLimit,
  suggestionsLimit
} from "@quai/domain/suggestions/Suggestions.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Answer, type Call, type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-09T12:00:00Z")

const title = (tmdbId: number, overrides: Partial<SearchResult> = {}): SearchResult => ({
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
    // The 100 best, for the screen to show 20 at a time (Other ideas).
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
      const api = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      return { home, api: api.requests }
    })

  // The library: Runner and Nero added last, then Severance, The Bear, Dune: Part Two. TMDB knows
  // nothing to recommend for the last two (404).
  const library = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    recordedHome({
      "radarr GET /api/v3/movie": "radarr/movies.json",
      "sonarr GET /api/v3/series": "sonarr/series.json",
      "seerr GET /api/v1/movie/1084199/recommendations": "seerr/movie-runner-recommendations.json",
      "seerr GET /api/v1/movie/1311031/recommendations": "seerr/movie-nero-recommendations.json",
      "seerr GET /api/v1/tv/95396/recommendations": "seerr/tv-severance-recommendations.json"
    }, overrides)

  const ids = (list: { readonly items: ReadonlyArray<{ readonly title: SearchResult }> }) =>
    list.items.map((idea) => `${idea.title.kind}:${idea.title.tmdbId}`)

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
