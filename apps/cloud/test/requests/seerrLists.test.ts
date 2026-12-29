import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi, type SearchResult } from "@quai/api"
import {
  genreTitles,
  lastPage,
  type ListedRow,
  listedRows,
  listedTitles,
  listLimit,
  narrowed,
  narrowedTitles,
  type Narrowing,
  pageCount,
  placed,
  type SeerrSlider,
  SliderType
} from "@quai/domain/integrations/seerrLists.ts"
import { logoTitles, shownLogos } from "@quai/domain/integrations/seerrLogos.ts"
import { seerrListKeptMs } from "@quai/domain/seerrLists/SeerrLists.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Answer, type Call, type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

// Noon in Paris, the day after in Auckland.
const now = Date.parse("2026-12-09T12:00:00Z")

const sliders = fixture("seerr/discover-settings.json") as ReadonlyArray<SeerrSlider>

describe("Seerr lists, from Seerr's rows", () => {
  it("the rows enabled that list titles, in Seerr's order, each where Seerr's own page reads it", () => {
    const rows = listedRows(sliders, "2026-12-09")
    expect(rows.map((row) => [row.id, row.name, row.path(1)])).toEqual([
      ["trending", "Trending", "/api/v1/discover/trending?page=1"],
      ["popularMovies", "Popular movies", "/api/v1/discover/movies?page=1"],
      // Upcoming movies is disabled in Seerr.
      ["popularSeries", "Popular series", "/api/v1/discover/tv?page=1"],
      ["upcomingSeries", "Upcoming series", "/api/v1/discover/tv?firstAirDateGte=2026-12-09&page=1"],
      ["custom-13", "Heist movies", "/api/v1/discover/movies?keywords=10051&page=1"],
      ["custom-14", "On HBO", "/api/v1/discover/tv/network/49?page=1"],
      ["custom-15", "Ghibli", "/api/v1/search?query=studio+ghibli&page=1"],
      ["custom-16", "On Netflix", "/api/v1/discover/movies?watchRegion=FR&watchProviders=8&page=1"]
    ])
    expect(rows[0]!.path(3)).toBe("/api/v1/discover/trending?page=3")
  })

  it("every kind of row an admin makes; in Seerr's order whatever order it answers in", () => {
    const made = (id: number, type: number, data: string, order = id): SeerrSlider => ({
      id,
      type,
      order,
      enabled: true,
      title: `Row ${id}`,
      data
    })
    const rows = listedRows([
      made(8, SliderType.seriesStreaming, "US,337"),
      made(1, SliderType.movieKeyword, "10051,9715"),
      made(2, SliderType.seriesKeyword, "4565"),
      made(3, SliderType.movieGenre, "27"),
      made(4, SliderType.seriesGenre, "10765"),
      made(5, SliderType.studio, "10342"),
      { id: 9, type: SliderType.upcomingMovies, order: 0 }
    ], "2027-01-01")
    expect(rows.map((row) => row.path(2))).toEqual([
      "/api/v1/discover/movies?primaryReleaseDateGte=2027-01-01&page=2",
      "/api/v1/discover/movies?keywords=10051%2C9715&page=2",
      "/api/v1/discover/tv?keywords=4565&page=2",
      "/api/v1/discover/movies?genre=27&page=2",
      "/api/v1/discover/tv?genre=10765&page=2",
      "/api/v1/discover/movies/studio/10342?page=2",
      "/api/v1/discover/tv?watchRegion=US&watchProviders=337&page=2"
    ])
  })

  it("left out: the rows of categories, Quai's own, a watchlist, one disabled, unnamed, or made of nothing it takes", () => {
    const row = (overrides: Partial<SeerrSlider>): SeerrSlider => ({
      id: 30,
      type: SliderType.movieKeyword,
      enabled: true,
      title: "Row",
      data: "1",
      ...overrides
    })
    const left = [
      ...[
        SliderType.recentlyAdded,
        SliderType.recentRequests,
        SliderType.plexWatchlist,
        SliderType.movieGenres,
        SliderType.studios,
        SliderType.seriesGenres,
        SliderType.networks,
        // A type from a Seerr after this one.
        99
      ].map((type) => row({ type })),
      row({ enabled: false }),
      row({ title: " " }),
      row({ title: null }),
      row({ data: null }),
      row({ data: "" }),
      row({ data: "abc" }),
      // A path is never made of what an admin typed.
      row({ type: SliderType.studio, data: "12/../../user" }),
      row({ type: SliderType.network, data: "49,50" }),
      row({ type: SliderType.movieStreaming, data: "8" }),
      row({ type: SliderType.movieStreaming, data: "FRA,8" }),
      row({ type: SliderType.seriesStreaming, data: "FR,netflix" })
    ]
    expect(listedRows(left, "2026-12-09")).toEqual([])
    expect(listedRows([], "2026-12-09")).toEqual([])
    // A fixed row needs neither title nor data, and counts once.
    expect(
      listedRows([{ id: 4, type: SliderType.trending }, { id: 40, type: SliderType.trending }], "2026-12-09").map((
        listed
      ) => listed.id)
    ).toEqual(["trending"])
  })

  it("the studios and the networks, each row only while it is enabled in Seerr", () => {
    const on = [{ id: 8, type: SliderType.studios, enabled: true }, { id: 12, type: SliderType.networks }]
    const { networks, studios } = shownLogos(on)
    expect([studios.length, networks.length]).toEqual([11, 22])
    expect(studios.at(-1)).toEqual({
      id: "studio-41077",
      name: "A24",
      logoUrl: "https://image.tmdb.org/t/p/w500/1ZXsGaFPgrgS6ZZGS37AqD5uU12.png"
    })
    expect(networks[0]).toMatchObject({ id: "network-213", name: "Netflix" })
    const ids = [...studios, ...networks].map((logo) => logo.id)
    expect(new Set(ids).size).toBe(ids.length)
    // Every one shown has its titles, movies for a studio and series for a network.
    expect(ids.filter((id) => logoTitles(on, id) === undefined)).toEqual([])
    expect(logoTitles(on, "studio-174")?.path(1)).toBe("/api/v1/discover/movies/studio/174?page=1")
    expect(logoTitles(on, "network-174")?.path(2)).toBe("/api/v1/discover/tv/network/174?page=2")

    const studiosOff = [{ ...on[0]!, enabled: false }, on[1]!]
    expect(shownLogos(studiosOff).studios).toEqual([])
    expect(shownLogos(studiosOff).networks).toHaveLength(22)
    expect(logoTitles(studiosOff, "studio-41077")).toBeUndefined()
    expect(shownLogos([])).toEqual({ studios: [], networks: [] })
    for (const id of ["studio-1", "studio-", "network-41077", "41077", "trending"]) {
      expect(logoTitles(on, id)).toBeUndefined()
    }
  })

  it("a genre's titles, while its kind's genres are enabled in Seerr", () => {
    const on = [{ id: 6, type: SliderType.movieGenres, enabled: true }, { id: 10, type: SliderType.seriesGenres }]
    expect(genreTitles(on, "movieGenre-28")?.path(1)).toBe("/api/v1/discover/movies?genre=28&page=1")
    expect(genreTitles(on, "seriesGenre-10765")?.path(2)).toBe("/api/v1/discover/tv?genre=10765&page=2")
    const moviesOff = [{ ...on[0]!, enabled: false }, on[1]!]
    expect(genreTitles(moviesOff, "movieGenre-28")).toBeUndefined()
    expect(genreTitles(moviesOff, "seriesGenre-18")).toBeDefined()
    for (const id of ["movieGenre-", "movieGenre-28,12", "movieGenre-28&page=2", "genre-28", "28", "trending"]) {
      expect(genreTitles(on, id)).toBeUndefined()
    }
  })

  it(`a list ends at ${listLimit} titles, or where TMDB's does`, () => {
    expect(lastPage).toBe(5)
    expect(pageCount({ totalPages: 500, results: [] })).toBe(5)
    expect(pageCount({ totalPages: 2, results: [] })).toBe(2)
    expect(pageCount({ results: [] })).toBe(1)
    expect(pageCount({ totalPages: null, results: [] })).toBe(1)
    expect(pageCount({ totalPages: 0, results: [] })).toBe(0)
  })

  describe("sorted and filtered", () => {
    const today = "2026-12-09"
    const rows = listedRows([
      { id: 1, type: SliderType.trending },
      { id: 2, type: SliderType.popularMovies },
      { id: 3, type: SliderType.upcomingSeries },
      { id: 4, type: SliderType.movieGenre, title: "Horror", data: "27" },
      { id: 5, type: SliderType.search, title: "Ghibli", data: "ghibli" },
      { id: 6, type: SliderType.seriesStreaming, title: "On Netflix", data: "FR,8" }
    ], today)
    const [trending, popular, upcoming, horror, search, streamed] = rows as [
      ListedRow,
      ListedRow,
      ListedRow,
      ListedRow,
      ListedRow,
      ListedRow
    ]

    it("in Seerr's order when nothing is asked, or only what isn't", () => {
      for (const row of rows) {
        expect(narrowed(row, {}, today).path(1)).toBe(row.path(1))
        expect(narrowed(row, { sort: undefined, genre: undefined }, today).path(1)).toBe(row.path(1))
      }
    })

    it("asked of Seerr with what the row already keeps", () => {
      // A genre's own list, filtered by another: the titles that have both.
      expect(narrowed(horror, { genre: 35 }, today).path(1)).toBe("/api/v1/discover/movies?genre=27%2C35&page=1")
      expect(narrowed(streamed, { rating: 7 }, today).path(2)).toBe(
        "/api/v1/discover/tv?watchRegion=FR&watchProviders=8&voteAverageGte=7&voteCountGte=100&page=2"
      )
      // By date, what isn't out yet stays out; with a rating too, its votes are the ones asked.
      expect(narrowed(popular, { sort: "releaseDate", rating: 8 }, today).path(1)).toBe(
        "/api/v1/discover/movies?primaryReleaseDateLte=2026-12-09&sortBy=primary_release_date.desc&voteCountGte=100&voteAverageGte=8&page=1"
      )
      expect(narrowed(popular, { sort: "releaseDate" }, today).rest).toEqual({})
    })

    it("left to Quai: what Seerr only lists, and the dates of what is to come", () => {
      const asked = { sort: "rating", genre: 18 } as const
      for (const row of [trending, search]) {
        expect(narrowed(row, asked, today).path(1)).toBe(row.path(1))
        expect(narrowed(row, asked, today).rest).toEqual(asked)
      }
      const soonest = narrowed(upcoming, { sort: "releaseDate", genre: 18 }, today)
      expect(soonest.path(1)).toBe("/api/v1/discover/tv?firstAirDateGte=2026-12-09&genre=18&page=1")
      expect(soonest.rest).toEqual({ sort: "releaseDate" })
      // A to Z among the titles the list has, not the catalogue's.
      const byTitle = narrowed(popular, { sort: "title", rating: 7 }, today)
      expect(byTitle.path(1)).toBe("/api/v1/discover/movies?voteAverageGte=7&voteCountGte=100&page=1")
      expect(byTitle.rest).toEqual({ sort: "title" })
    })

    const listed = listedTitles({
      results: [
        {
          id: 1,
          mediaType: "movie",
          title: "Out",
          releaseDate: "2026-01-02",
          voteAverage: 7,
          voteCount: 500,
          genreIds: [18]
        },
        { id: 2, mediaType: "tv", name: "Undated", firstAirDate: "", genreIds: null },
        { id: 3, mediaType: "movie", title: "Later", releaseDate: "2027-05-01", genreIds: [27] },
        { id: 1, mediaType: "tv", name: "Barely rated", firstAirDate: "2026-06-01", voteAverage: 10, voteCount: 99 },
        { id: 4, mediaType: "tv", name: "Sooner", firstAirDate: "2027-01-01" },
        {
          id: 5,
          mediaType: "movie",
          title: "Best",
          releaseDate: "2020-01-01",
          voteAverage: 8,
          voteCount: 100,
          genreIds: [18, 27]
        },
        {
          id: 5,
          mediaType: "movie",
          title: "Best",
          releaseDate: "2020-01-01",
          voteAverage: 8,
          voteCount: 100,
          genreIds: [18, 27]
        }
      ]
    })
    const names = (narrowing: Narrowing) => narrowedTitles(listed, narrowing, today).map(({ title }) => title.title)

    it("the best rated first, from enough votes; the others after, in Seerr's order", () => {
      expect(names({ sort: "rating" })).toEqual(["Best", "Out", "Undated", "Later", "Barely rated", "Sooner"])
      expect(names({ rating: 7 })).toEqual(["Out", "Best"])
      expect(names({ rating: 9 })).toEqual([])
    })

    it("by release date: what is to come from the soonest, then what is out from the latest, undated last", () => {
      expect(names({ sort: "releaseDate" })).toEqual(["Sooner", "Later", "Barely rated", "Out", "Best", "Undated"])
    })

    it("A to Z", () => {
      expect(names({ sort: "title" })).toEqual(["Barely rated", "Best", "Later", "Out", "Sooner", "Undated"])
      // As the Library: without the leading article, a number as a number.
      const titles = ["Toy 10", "The Bear", "Élite", "L'Avare", "Toy 2", "A", "Zorro"].map((title, id) => ({
        id,
        mediaType: "movie",
        title
      }))
      expect(
        narrowedTitles(listedTitles({ results: titles }), { sort: "title" }, today).map(({ title }) => title.title)
      ).toEqual(["A", "L'Avare", "The Bear", "Élite", "Toy 2", "Toy 10", "Zorro"])
    })

    it("a genre's titles alone, each once", () => {
      expect(names({ genre: 27 })).toEqual(["Later", "Best"])
      expect(names({ genre: 1 })).toEqual([])
      expect(narrowedTitles([], { sort: "rating" }, today)).toEqual([])
    })
  })

  it("where a title stands: the library's word first, then a request waiting, else Seerr's", () => {
    const title = (state: SearchResult["state"], tmdbId = 1) => ({
      kind: "movie" as const,
      tmdbId,
      title: "Title",
      state
    })
    const held = (_kind: string, tmdbId: number) => tmdbId === 1
    const asked = new Set(["movie:2", "movie:1"])
    // In the library, whatever Seerr says; a series with seasons left stays partial.
    expect(placed(title("requestable"), held, asked).state).toBe("available")
    expect(placed(title("requested"), held, asked).state).toBe("available")
    expect(placed(title("partial"), held, asked).state).toBe("partial")
    // Not in the library: waiting for approval, or on its way as Seerr says.
    expect(placed(title("requestable", 2), held, asked).state).toBe("requested")
    expect(placed(title("requested", 3), held, asked).state).toBe("requested")
    // Only the media server has it: Seerr's word.
    expect(placed(title("available", 3), held, asked).state).toBe("available")
    expect(placed(title("requestable", 3), held, asked).state).toBe("requestable")
    // A series of the same number isn't that movie.
    expect(placed({ ...title("requestable", 2), kind: "series" as const }, held, asked).state).toBe("requestable")
    const free = title("requestable", 3)
    expect(placed(free, held, asked)).toBe(free)
  })
})

describe("Seerr lists routes", () => {
  const services = ["radarr", "sonarr", "seerr"] as const
  const iphone = { name: "iPhone de Julie", apnsEnvironment: "development" as const }

  const setUp = (options: FakeHomeOptions, at = now) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(at)
      const home = yield* makeFakeHome(options)
      yield* home.connect
      const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
      const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["seerrLists"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      return { home, api: api.seerrLists }
    })

  /** Trending's pages; every other page of titles is the route's own recording. */
  const trending = (call: Call): Answer =>
    new URLSearchParams(call.path.split("?")[1]).get("page") === "2"
      ? { json: fixture("seerr/discover-trending-page-2.json") }
      : { json: fixture("seerr/discover-trending.json") }

  // The library: Dune: Part Two, Runner, Nero; Severance, The Bear. Waiting for approval:
  // Paddington in Peru and Severance.
  const seerr = (overrides: Parameters<typeof recordedHome>[1] = {}) =>
    recordedHome({
      "radarr GET /api/v3/movie": "radarr/movies.json",
      "sonarr GET /api/v3/series": "sonarr/series.json",
      "seerr GET /api/v1/request": "seerr/requests-pending.json",
      "seerr GET /api/v1/movie/516729": "seerr/movie.json",
      "seerr GET /api/v1/tv/95396": "seerr/tv.json",
      "seerr GET /api/v1/settings/discover": "seerr/discover-settings.json",
      "seerr GET /api/v1/discover/trending": trending,
      "seerr GET /api/v1/discover/movies": "seerr/discover-movies.json",
      "seerr GET /api/v1/discover/tv": "seerr/discover-tv.json",
      "seerr GET /api/v1/discover/tv/network/49": "seerr/discover-tv.json",
      "seerr GET /api/v1/search": "seerr/discover-movies.json"
    }, overrides)

  /** The calls that read Seerr's rows and their titles. */
  const listReads = (calls: ReadonlyArray<Call>) =>
    calls.filter((call) => /^\/api\/v1\/(settings\/discover|discover\/|search)/.test(call.path)).map((call) =>
      call.path
    )

  it.effect("the lists Seerr has enabled, in its order, each with its first titles and where they stand", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerr() })
      const lists = yield* api.list({ query: {} })
      expect(lists.status).toBe("ok")
      expect(lists.items.map((list) => [list.id, list.name, list.more])).toEqual([
        ["trending", "Trending", true],
        ["popularMovies", "Popular movies", false],
        ["popularSeries", "Popular series", true],
        ["upcomingSeries", "Upcoming series", true],
        ["custom-13", "Heist movies", false],
        ["custom-14", "On HBO", true],
        ["custom-15", "Ghibli", false],
        ["custom-16", "On Netflix", false]
      ])
      // A person isn't a title. Dune: Part Two and Severance are in the library (Seerr has
      // Severance as asked for); Paddington waits for approval; Sicario is on its way, says Seerr.
      expect(lists.items[0]!.titles.map((title) => [title.title, title.kind, title.state])).toEqual([
        ["Dune: Part Two", "movie", "available"],
        ["Severance", "series", "available"],
        ["Paddington in Peru", "movie", "requested"],
        ["Arrival", "movie", "requestable"],
        ["Silo", "series", "requestable"],
        ["Sicario", "movie", "requested"],
        ["Dune: Part Three", "movie", "requestable"]
      ])
      expect(lists.items[0]!.titles[1]).toMatchObject({ tmdbId: 95396, tvdbId: 371980, year: 2022, rating: 8.4 })
      expect(lists.items[0]!.titles[6]).not.toHaveProperty("posterUrl")
      expect([lists.studios?.length, lists.networks?.length]).toEqual([11, 22])
    }).pipe(Effect.provide(TestApp)))

  it.effect("what is to come is dated from today in the home's time", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      yield* api.list({ query: {} })
      expect(home.calls.map((call) => call.path)).toContain("/api/v1/discover/tv?firstAirDateGte=2026-12-09&page=1")
    }).pipe(Effect.provide(TestApp)))

  it.effect("kept an hour: read again past it, or on a pull; a title's place is never kept", () =>
    Effect.gen(function*() {
      const requests = { pending: "seerr/requests-pending.json" as string | Answer }
      const { api, home } = yield* setUp({
        services,
        answer: (call) => seerr({ "seerr GET /api/v1/request": requests.pending })(call)
      })
      yield* api.list({ query: {} })
      const first = listReads(home.calls).length
      // The rows, then one page for each of the eight lists.
      expect(first).toBe(9)

      yield* TestClock.adjust(seerrListKeptMs - 1)
      // Paddington no longer waits (declined in Seerr): its place is today's, the titles the hour's.
      requests.pending = { json: { results: [] } }
      const again = yield* api.list({ query: {} })
      expect(listReads(home.calls)).toHaveLength(first)
      expect(again.items[0]!.titles.find((title) => title.tmdbId === 516729)?.state).toBe("requestable")

      yield* TestClock.adjust(1)
      yield* api.list({ query: {} })
      expect(listReads(home.calls)).toHaveLength(first * 2)

      yield* api.list({ query: { read: "now" } })
      expect(listReads(home.calls)).toHaveLength(first * 3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent: what was last read stays, past the hour too; a list never read is left out", () =>
    Effect.gen(function*() {
      const answers = { down: false, heist: { status: 500 } as Answer }
      const { api, home } = yield* setUp({
        services,
        answer: (call) => {
          if (call.service === "seerr" && answers.down) return { status: 503 }
          // Heist movies' own page: TMDB fails it while Seerr is fine.
          if (call.path.includes("keywords=10051")) return answers.heist
          return seerr()(call)
        }
      })
      const read = yield* api.list({ query: {} })
      expect(read.status).toBe("ok")
      expect(read.items.map((list) => list.id)).not.toContain("custom-13")
      expect(read.items).toHaveLength(7)

      answers.down = true
      yield* TestClock.adjust(seerrListKeptMs * 3)
      const before = listReads(home.calls).length
      const kept = yield* api.list({ query: {} })
      expect(kept.status).toBe("unavailable")
      // Seerr didn't list its rows: it is asked for none of their titles.
      expect(listReads(home.calls).slice(before)).toEqual(["/api/v1/settings/discover"])
      expect(kept.items.map((list) => list.id)).toEqual(read.items.map((list) => list.id))
      expect(kept.items[0]!.titles.map((title) => title.title)).toEqual(
        read.items[0]!.titles.map((title) => title.title)
      )
      // A pull changes nothing to it.
      expect((yield* api.list({ query: { read: "now" } })).items).toHaveLength(7)

      answers.down = false
      answers.heist = { json: fixture("seerr/discover-movies.json") }
      yield* TestClock.adjust(seerrListKeptMs)
      const back = yield* api.list({ query: {} })
      expect(back.status).toBe("ok")
      expect(back.items.map((list) => list.id)).toContain("custom-13")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr never read: no list, and it says so; no row enabled: none, and all is well", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/settings/discover": { status: 500 } })
      })
      expect(yield* api.list({ query: {} })).toEqual({ items: [], status: "unavailable" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("no row enabled in Seerr: no list, and all is well", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/settings/discover": { json: [] } })
      })
      expect(yield* api.list({ query: {} })).toEqual({ items: [], studios: [], networks: [], status: "ok" })
      expect(listReads(home.calls)).toEqual(["/api/v1/settings/discover"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("every list silent though Seerr lists its rows: no list, unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: (call) => /\/api\/v1\/(discover\/|search)/.test(call.path) ? { status: 500 } : seerr()(call)
      })
      expect(yield* api.list({ query: {} })).toMatchObject({ items: [], status: "unavailable" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Seerr has no list, and Seerr is never asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services: ["radarr", "sonarr"], answer: seerr() })
      expect(yield* api.list({ query: {} })).toEqual({ items: [], status: "notConfigured" })
      expect((yield* Effect.flip(api.page({ params: { id: "trending" }, query: { page: "2" } })))._tag).toBe("NotFound")
      expect(home.calls.filter((call) => call.service === "seerr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the library silent: the titles stand as Seerr says, the lists all the same", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: seerr({ "radarr GET /api/v3/movie": { status: 500 }, "sonarr GET /api/v3/series": { status: 500 } })
      })
      const lists = yield* api.list({ query: {} })
      expect(lists.status).toBe("ok")
      // Seerr has Dune: Part Two on its media server, and Severance asked for.
      expect(lists.items[0]!.titles.slice(0, 2).map((title) => title.state)).toEqual(["available", "requested"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a list's next pages, placed as the first; kept an hour too", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      const page = yield* api.page({ params: { id: "trending" }, query: { page: "2" } })
      expect(page.more).toBe(true)
      // The Bear is in the library.
      expect(page.titles.map((title) => [title.title, title.state])).toEqual([
        ["Oppenheimer", "requestable"],
        ["The Bear", "available"]
      ])
      yield* api.page({ params: { id: "trending" }, query: { page: "2" } })
      expect(listReads(home.calls)).toEqual(["/api/v1/settings/discover", "/api/v1/discover/trending?page=2"])
      // A pull reads a list anew, its next pages with it.
      yield* api.list({ query: { read: "now" } })
      yield* api.page({ params: { id: "trending" }, query: { page: "2" } })
      expect(listReads(home.calls).filter((path) => path === "/api/v1/discover/trending?page=2")).toHaveLength(2)
      // A custom list, by Seerr's number for it.
      const hbo = yield* api.page({ params: { id: "custom-14" }, query: { page: "3" } })
      expect(hbo.more).toBe(false)
      expect(home.calls.at(-1)!.path).toBe("/api/v1/discover/tv/network/49?page=3")
      const last = yield* api.page({ params: { id: "trending" }, query: { page: "5" } })
      expect(last.more).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a studio's titles from the first page, placed as a list's; read only when opened, kept an hour", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({
        services,
        answer: seerr({ "seerr GET /api/v1/discover/movies/studio/41077": trending })
      })
      yield* api.list({ query: {} })
      expect(listReads(home.calls).filter((path) => path.includes("/studio/"))).toEqual([])
      const open = (page: string) => api.page({ params: { id: "studio-41077" }, query: { page } })
      const first = yield* open("1")
      expect(first.more).toBe(true)
      expect(first.titles.slice(0, 2).map((title) => [title.title, title.state])).toEqual([
        ["Dune: Part Two", "available"],
        ["Severance", "available"]
      ])
      expect((yield* open("2")).titles.map((title) => title.title)).toEqual(["Oppenheimer", "The Bear"])
      yield* open("1")
      expect(listReads(home.calls).filter((path) => path.includes("/studio/"))).toEqual([
        "/api/v1/discover/movies/studio/41077?page=1",
        "/api/v1/discover/movies/studio/41077?page=2"
      ])
      expect((yield* Effect.flip(open("6")))._tag).toBe("NotFound")
      expect((yield* Effect.flip(open("0")))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent on a studio never read: no title", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: (call) => call.path.includes("/studio/") ? { status: 500 } : seerr()(call)
      })
      expect(yield* api.page({ params: { id: "studio-3" }, query: { page: "1" } })).toEqual({ titles: [], more: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("every list silent, the studios and the networks stay: nothing is read to show them", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: (call) => /\/api\/v1\/(discover\/|search)/.test(call.path) ? { status: 500 } : seerr()(call)
      })
      const lists = yield* api.list({ query: {} })
      expect([lists.items.length, lists.studios?.length, lists.networks?.length]).toEqual([0, 11, 22])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no page before the second or after the fifth, none of a list Seerr doesn't have", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      for (const page of ["1", "6", "0", "-2", "2.5", "two", ""]) {
        expect((yield* Effect.flip(api.page({ params: { id: "trending" }, query: { page } })))._tag).toBe("NotFound")
      }
      // Page 1 is a studio's or a network's alone: a list's came with it.
      expect(listReads(home.calls)).toEqual(["/api/v1/settings/discover"])
      // Upcoming movies is disabled in Seerr; custom-17 too; custom-99 never was.
      for (const id of ["upcomingMovies", "custom-17", "custom-99", "studio-1", "forYou"]) {
        expect((yield* Effect.flip(api.page({ params: { id }, query: { page: "2" } })))._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent on a page never read: the list ends there", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: (call) => call.path.includes("page=2") ? { status: 500 } : seerr()(call)
      })
      expect(yield* api.page({ params: { id: "trending" }, query: { page: "2" } })).toEqual({ titles: [], more: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("sorted and filtered in Seerr, over the whole catalogue, from the first page, a list's too", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      const first = yield* api.page({
        params: { id: "popularMovies" },
        query: { page: "1", sort: "rating", genre: 27, rating: 8 }
      })
      expect(first.titles.length).toBeGreaterThan(0)
      expect(first).not.toHaveProperty("unavailable")
      expect(home.calls.map((call) => call.path)).toContain(
        "/api/v1/discover/movies?genre=27&voteAverageGte=8&sortBy=vote_average.desc&voteCountGte=100&page=1"
      )
      // A network's too: Seerr's own page of it takes neither.
      yield* api.page({ params: { id: "network-213" }, query: { page: "2", sort: "releaseDate" } })
      expect(home.calls.map((call) => call.path)).toContain(
        "/api/v1/discover/tv?firstAirDateLte=2026-12-09&sortBy=first_air_date.desc&voteCountGte=10&network=213&page=2"
      )
      for (const [id, page] of [["popularMovies", "6"], ["popularMovies", "0"], ["upcomingMovies", "1"]] as const) {
        const refused = yield* Effect.flip(api.page({ params: { id }, query: { page, sort: "rating" } }))
        expect(refused._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("Trending, which Seerr only lists: sorted and filtered by Quai, over all its titles", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() })
      const best = yield* api.page({ params: { id: "trending" }, query: { page: "1", sort: "rating" } })
      // Its five pages are read, a title listed on several counted once; one nobody rated comes last.
      expect(listReads(home.calls).filter((path) => path.includes("trending"))).toHaveLength(5)
      expect(best.titles.map((title) => [title.title, title.state])).toEqual([
        ["Severance", "available"],
        ["The Bear", "available"],
        ["Dune: Part Two", "available"],
        ["Silo", "requestable"],
        ["Oppenheimer", "requestable"],
        ["Arrival", "requestable"],
        ["Sicario", "requested"],
        ["Paddington in Peru", "requested"],
        ["Dune: Part Three", "requestable"]
      ])
      expect(best.more).toBe(false)
      const good = yield* api.page({ params: { id: "trending" }, query: { page: "1", rating: 8, sort: "releaseDate" } })
      expect(good.titles.map((title) => title.title)).toEqual([
        "Dune: Part Two",
        "Oppenheimer",
        "Silo",
        "The Bear",
        "Severance"
      ])
      // Nothing passes, and that is the answer; the pages were kept.
      expect(yield* api.page({ params: { id: "trending" }, query: { page: "1", genre: 37 } })).toEqual({
        titles: [],
        more: false
      })
      expect(listReads(home.calls).filter((path) => path.includes("trending"))).toHaveLength(5)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent on a list sorted or filtered: it says so, as none might have passed", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: (call) => /\/api\/v1\/discover\//.test(call.path) ? { status: 500 } : seerr()(call)
      })
      for (const id of ["trending", "popularMovies", "studio-3"]) {
        expect(yield* api.page({ params: { id }, query: { page: "1", rating: 7 } })).toEqual({
          titles: [],
          more: false,
          unavailable: true
        })
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent on one page of Trending: no answer rather than one with titles missing unsaid", () =>
    Effect.gen(function*() {
      const answers = { down: true }
      const { api, home } = yield* setUp({
        services,
        answer: (call) => answers.down && call.path.includes("trending?page=3") ? { status: 500 } : seerr()(call)
      })
      const best = () => api.page({ params: { id: "trending" }, query: { page: "1", sort: "rating" } })
      expect(yield* best()).toEqual({ titles: [], more: false, unavailable: true })
      answers.down = false
      const again = home.calls.length
      expect((yield* best()).titles).toHaveLength(9)
      // The pages that came are kept: the missing one alone is asked.
      expect(listReads(home.calls.slice(again))).toEqual(["/api/v1/discover/trending?page=3"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the genres to filter by, each kind's, kept an hour; none Seerr doesn't name, none without Seerr", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({
        services,
        answer: seerr({
          "seerr GET /api/v1/genres/movie": "seerr/genres-movie.json",
          "seerr GET /api/v1/genres/tv": { status: 500 }
        })
      })
      const genres = yield* api.genres()
      expect(genres.movie).toContainEqual({ id: 18, name: "Drama" })
      expect(genres.series).toEqual([])
      yield* api.genres()
      expect(home.calls.filter((call) => call.path === "/api/v1/genres/movie")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  const genreFixtures = {
    "seerr GET /api/v1/genres/movie": "seerr/genres-movie.json",
    "seerr GET /api/v1/genres/tv": "seerr/genres-movie.json"
  }
  const genreRows = (movie: boolean, series: boolean) => ({
    json: [{ id: 6, type: SliderType.movieGenres, enabled: movie }, {
      id: 10,
      type: SliderType.seriesGenres,
      enabled: series
    }]
  })

  it.effect("the genres shown: a kind's only while they are enabled in Seerr, the other's not even read", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({
        services,
        answer: seerr({ ...genreFixtures, "seerr GET /api/v1/settings/discover": genreRows(true, false) })
      })
      const shown = yield* api.shownGenres()
      expect(shown.movie).toContainEqual({ id: 18, name: "Drama" })
      expect(shown.series).toEqual([])
      yield* api.shownGenres()
      expect(home.calls.map((call) => call.path).filter((path) => path.includes("/genres/"))).toEqual([
        "/api/v1/genres/movie"
      ])
      // The ones to filter by are both kinds', whatever Seerr's page shows.
      expect((yield* api.genres()).series.length).toBeGreaterThan(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no genre shown while Seerr never answered", () =>
    Effect.gen(function*() {
      const silent = yield* setUp({
        services,
        answer: seerr({ ...genreFixtures, "seerr GET /api/v1/settings/discover": { status: 500 } })
      })
      expect(yield* silent.api.shownGenres()).toEqual({ movie: [], series: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent after the hour: the genres last read stay, and it isn't asked for them", () =>
    Effect.gen(function*() {
      const answers = { down: false }
      const up = seerr({ ...genreFixtures, "seerr GET /api/v1/settings/discover": genreRows(true, true) })
      const { api, home } = yield* setUp({
        services,
        answer: (call) => answers.down && call.path.startsWith("/api/v1/") ? { status: 500 } : up(call)
      })
      const shown = yield* api.shownGenres()
      expect(shown.series.length).toBeGreaterThan(0)
      yield* TestClock.adjust(seerrListKeptMs)
      answers.down = true
      const before = home.calls.length
      expect(yield* api.shownGenres()).toEqual(shown)
      expect(home.calls.slice(before).filter((call) => call.path.includes("/genres/"))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a genre with no title isn't Seerr being silent", () =>
    Effect.gen(function*() {
      const page = { params: { id: "movieGenre-18" }, query: { page: "1" } }
      const rows = { "seerr GET /api/v1/settings/discover": genreRows(true, true) }
      const empty = yield* setUp({
        services,
        answer: seerr({ ...rows, "seerr GET /api/v1/discover/movies": { json: { totalPages: 0, results: [] } } })
      })
      expect(yield* empty.api.page(page)).toEqual({ titles: [], more: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent on a genre: its page says so", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services,
        answer: seerr({
          "seerr GET /api/v1/settings/discover": genreRows(true, true),
          "seerr GET /api/v1/discover/movies": { status: 500 }
        })
      })
      const page = yield* api.page({ params: { id: "movieGenre-18" }, query: { page: "1" } })
      expect(page).toEqual({ titles: [], more: false, unavailable: true })
    }).pipe(Effect.provide(TestApp)))

  it("every genre of the demo home opens on a title", () => {
    for (const [genres, titles] of [["genres-movie", "discover-movies"], ["genres-tv", "discover-tv"]]) {
      const named = fixture(`demo/seerr/${genres}.json`) as ReadonlyArray<{ readonly id: number }>
      const { results } = fixture(`demo/seerr/${titles}.json`) as {
        readonly results: ReadonlyArray<{ readonly genreIds: ReadonlyArray<number> }>
      }
      const held = new Set(results.flatMap((title) => title.genreIds))
      expect(named.filter((genre) => !held.has(genre.id))).toEqual([])
    }
  })

  it.effect("a genre's titles from the first page, sorted as a list's; none while its kind is disabled", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({
        services,
        answer: seerr({ ...genreFixtures, "seerr GET /api/v1/settings/discover": genreRows(true, false) })
      })
      const drama = { id: "movieGenre-18" }
      expect((yield* api.page({ params: drama, query: { page: "1" } })).titles.length).toBeGreaterThan(0)
      yield* api.page({ params: drama, query: { page: "1", sort: "rating" } })
      expect(listReads(home.calls).slice(1)).toEqual([
        "/api/v1/discover/movies?genre=18&page=1",
        "/api/v1/discover/movies?genre=18&sortBy=vote_average.desc&voteCountGte=100&page=1"
      ])
      const off = yield* Effect.flip(api.page({ params: { id: "seriesGenre-18" }, query: { page: "1" } }))
      expect(off._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Seerr has no genre", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: ["radarr", "sonarr"], answer: seerr() })
      expect(yield* api.genres()).toEqual({ movie: [], series: [] })
      expect(yield* api.shownGenres()).toEqual({ movie: [], series: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("what is to come is read anew on another day, within the hour too", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() }, Date.parse("2026-12-09T23:45:00Z"))
      yield* api.list({ query: {} })
      yield* TestClock.adjust(30 * 60_000)
      yield* api.list({ query: {} })
      // Its rows and its other lists are the hour's; yesterday's titles to come are not today's.
      expect(listReads(home.calls).slice(9)).toEqual(["/api/v1/discover/tv?firstAirDateGte=2026-12-10&page=1"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the home's day, not the server's, dates what is to come", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp({ services, answer: seerr() }, Date.parse("2026-12-31T23:30:00Z"))
      yield* api.list({ query: {} })
      // No iPhone said its time zone: UTC.
      expect(home.calls.map((call) => call.path)).toContain("/api/v1/discover/tv?firstAirDateGte=2026-12-31&page=1")
    }).pipe(Effect.provide(TestApp)))
})
