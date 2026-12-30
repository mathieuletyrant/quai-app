import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import { fileLanguages, mediaFile } from "@quai/domain/integrations/arr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const routes = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/moviefile": "radarr/moviefile.json",
  "radarr POST /api/v3/command": { json: { id: 1, name: "MoviesSearch" } },
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
  "sonarr GET /api/v3/episodefile": "sonarr/episodefile-severance.json",
  "sonarr POST /api/v3/command": { json: { id: 2, name: "EpisodeSearch" } },
  "sonarr POST /api/v3/seasonpass": { json: {} }
}
/** Radarr's movies, none of them monitored. */
const notMonitored = {
  json: (fixture("radarr/movies.json") as ReadonlyArray<object>).map((movie) => ({ ...movie, monitored: false }))
}
const answering = (overrides: Readonly<Record<string, Recording>> = {}) => recordedHome(routes, overrides)

/** The fixtures' today: Severance's S02E02 has aired, its S02E03 is to come. */
const today = Date.parse("2026-12-09T12:00:00Z")

/** Connects a fake home, pairs an iPhone, and returns its signed-in library client. */
const phoneOn = ({ reads = appReads.titleFiles, ...options }: FakeHomeOptions & { readonly reads?: string }) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(today)
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["library"]).pipe(
      Effect.provide(
        HttpApiMiddleware.layerClient(
          DeviceAuth,
          ({ request, next }) =>
            next(HttpClientRequest.setHeader(HttpClientRequest.bearerToken(request, token), appReadsHeader, reads))
        )
      )
    )
    return { home, api: api.library }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => ({
    service: call.service,
    path: call.path,
    body: call.body
  }))

describe("a file's languages", () => {
  it("ISO 639-1 when there is one, in the file's order, once each, nothing undetermined", () => {
    expect(fileLanguages("fre/eng/und")).toEqual(["fr", "en"])
    expect(fileLanguages("eng/fra/fre")).toEqual(["en", "fr"])
    expect(fileLanguages(" GER / jpn ")).toEqual(["de", "ja"])
    // A code no table knows stays as the file names it.
    expect(fileLanguages("tlh")).toEqual(["tlh"])
    expect(fileLanguages("")).toEqual([])
    expect(fileLanguages(undefined)).toEqual([])
  })
})

describe("GET /api/library/:id", () => {
  it.effect("a movie on disk: its file's name, quality, codec, audio and subtitles", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.title({ params: { id: "movie:12" } })).toEqual({
        id: "movie:12",
        overview: expect.stringContaining("Paul Atreides"),
        file: {
          name: "Dune.Part.Two.2024.MULTi.2160p.WEB.H265-GRP.mkv",
          quality: "WEBDL-2160p",
          videoCodec: "x265",
          audioLanguages: ["fr", "en"],
          subtitleLanguages: ["fr", "en"],
          sizeBytes: 18734029312
        },
        searchable: false,
        monitored: true,
        interactiveSearch: false,
        replaceable: true
      })
      expect(home.calls.map((call) => call.path)).toContain("/api/v3/moviefile?movieId=12")
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the files' names is answered without them: it would refuse the whole page", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering(), reads: appReads.restart })
      const movie = yield* api.title({ params: { id: "movie:12" } })
      expect(movie.file).toMatchObject({ quality: "WEBDL-2160p" })
      const series = yield* api.title({ params: { id: "series:3" } })
      expect(series.seasons![0]!.episodes![0]!.file).toMatchObject({ quality: "WEBDL-1080p" })
      expect(JSON.stringify([movie, series])).not.toMatch(/\.mkv|replaceable/)
    }).pipe(Effect.provide(TestApp)))

  it("a file's name is its path's last part, Windows' too; none without a path", () => {
    expect(mediaFile({ id: 1, path: "D:\\Movies\\Runner (2026)\\Runner.2026.mkv" }).name).toBe("Runner.2026.mkv")
    expect(mediaFile({ id: 1, path: "/movies/Runner.mkv" }).name).toBe("Runner.mkv")
    expect(mediaFile({ id: 1 })).not.toHaveProperty("name")
    expect(mediaFile({ id: 1, path: "" })).not.toHaveProperty("name")
  })

  it.effect("a title is read alone, never the whole library", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      const asked = (from: number) => home.calls.slice(from).map((call) => call.path)
      let before = home.calls.length
      yield* api.title({ params: { id: "movie:12" } })
      expect(asked(before)).toContain("/api/v3/movie/12")
      expect(asked(before)).not.toContain("/api/v3/movie")

      before = home.calls.length
      yield* api.title({ params: { id: "series:3" } })
      expect(asked(before)).toContain("/api/v3/series/3")
      expect(asked(before)).not.toContain("/api/v3/series")

      expect((yield* Effect.flip(api.title({ params: { id: "movie:999" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.title({ params: { id: "series:999" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("says what the title is about, a series' too; nothing when Radarr has no overview", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      expect((yield* api.title({ params: { id: "series:3" } })).overview).toEqual(expect.any(String))
      // Nero, not out yet: Radarr holds no overview of it.
      expect("overview" in (yield* api.title({ params: { id: "movie:51" } }))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the collection Radarr says a movie is part of; none without a name or an id", () =>
    Effect.gen(function*() {
      const collections: Readonly<Record<number, unknown>> = {
        12: { title: "Dune Collection", tmdbId: 726871 },
        48: { title: "Dune Collection", tmdbId: 0 },
        51: { tmdbId: 726871 }
      }
      const movies = (fixture("radarr/movies.json") as ReadonlyArray<{ readonly id: number }>).map((movie) => ({
        ...movie,
        collection: collections[movie.id] ?? null
      }))
      const answer = answering({ "radarr GET /api/v3/movie": { json: movies } })
      const { api } = yield* phoneOn({ answer, reads: `${appReads.titleFiles},${appReads.collections}` })
      const named = (id: string) => Effect.map(api.title({ params: { id } }), (title) => title.collection)
      expect(yield* named("movie:12")).toEqual({ id: 726871, name: "Dune Collection" })
      expect(yield* named("movie:48")).toBeUndefined()
      expect(yield* named("movie:51")).toBeUndefined()
      // An app from before reads its page without it.
      const { api: older } = yield* phoneOn({ answer })
      expect("collection" in (yield* older.title({ params: { id: "movie:12" } }))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie Radarr waits for: no file to read, Search now offered", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.title({ params: { id: "movie:48" } })).toEqual({
        id: "movie:48",
        overview: "A young runner chases one last race across the desert.",
        searchable: true,
        monitored: true,
        interactiveSearch: true,
        replaceable: false
      })
      expect(home.calls.some((call) => call.path.startsWith("/api/v3/moviefile"))).toBe(false)
      // Not out yet as Radarr sees it: no Search now, its releases to pick all the same.
      expect(yield* api.title({ params: { id: "movie:51" } })).toMatchObject({
        searchable: false,
        interactiveSearch: true
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored: no Search now, an interactive search all the same", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": notMonitored }) })
      expect(yield* api.title({ params: { id: "movie:48" } })).toEqual({
        id: "movie:48",
        overview: "A young runner chases one last race across the desert.",
        searchable: false,
        monitored: false,
        interactiveSearch: true,
        replaceable: false
      })
      // Not out yet: to pick all the same. On disk: nothing to pick, monitored or not.
      expect((yield* api.title({ params: { id: "movie:51" } })).interactiveSearch).toBe(true)
      expect((yield* api.title({ params: { id: "movie:12" } })).interactiveSearch).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series: its seasons, the specials last, what each misses, and the next episode", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      const detail = yield* api.title({ params: { id: "series:3" } })
      expect(detail.seasons?.map((season) => [season.id, season.monitored, season.have, season.total])).toEqual([
        ["series:3:s1", true, 2, 2],
        ["series:3:s2", true, 1, 3],
        // Sonarr lists no season 0: its episodes name it, unmonitored.
        ["series:3:s0", false, 0, 1]
      ])
      // Delete takes a season with a file and nothing to come (S02E03 is); Monitor, one Sonarr doesn't
      // monitor that misses an aired episode.
      expect(detail.seasons?.map((season) => [season.number, season.deletable, season.monitorable])).toEqual([
        [1, true, false],
        [2, false, false],
        [0, false, true]
      ])
      const [first, second, specials] = detail.seasons!
      expect(first).toMatchObject({
        sizeBytes: 4300000000,
        missing: [],
        qualities: ["WEBDL-1080p"],
        // French and English in both episodes; English subtitles only in both.
        audioLanguages: ["fr", "en"],
        subtitleLanguages: ["en"]
      })
      expect(second).toMatchObject({
        missing: [{
          season: 2,
          episode: 2,
          title: "Goodbye, Mrs. Selvig",
          airsAt: Date.parse("2025-01-24T08:00:00Z") / 1000
        }],
        qualities: ["WEBRip-1080p"],
        audioLanguages: ["en"],
        subtitleLanguages: ["fr"]
      })
      // Every episode, by number: on disk, missing, or to come.
      expect(second!.episodes).toEqual([
        {
          season: 2,
          episode: 1,
          title: "Hello, Ms. Cobel",
          airsAt: Date.parse("2025-01-17T08:00:00Z") / 1000,
          onDisk: true,
          monitored: true,
          file: expect.objectContaining({
            name: "Severance.S02E01.VOSTFR.1080p.WEB.x265-GRP.mkv",
            quality: "WEBRip-1080p",
            audioLanguages: ["en"],
            subtitleLanguages: ["fr"]
          }),
          id: "series:3:s2:e1"
        },
        {
          season: 2,
          episode: 2,
          title: "Goodbye, Mrs. Selvig",
          airsAt: Date.parse("2025-01-24T08:00:00Z") / 1000,
          onDisk: false,
          monitored: true,
          id: "series:3:s2:e2"
        },
        {
          season: 2,
          episode: 3,
          title: "Who Is Alive?",
          airsAt: Date.parse("2027-01-31T08:00:00Z") / 1000,
          onDisk: false,
          monitored: true,
          id: "series:3:s2:e3"
        }
      ])
      // Each episode has its own file, whatever the season has in common.
      expect(first!.episodes?.map((episode) => episode.file?.sizeBytes)).toEqual([2100000000, 2200000000])
      // An episode Sonarr doesn't monitor is never missing, but listed; a season without files says no language.
      expect(specials).toMatchObject({
        missing: [],
        episodes: [{ season: 0, episode: 1, onDisk: false, monitored: false }],
        qualities: [],
        audioLanguages: [],
        subtitleLanguages: []
      })
      expect(detail.next).toEqual({
        season: 2,
        episode: 3,
        title: "Who Is Alive?",
        airsAt: Date.parse("2027-01-31T08:00:00Z") / 1000
      })
      expect([detail.searchable, detail.interactiveSearch]).toEqual([true, true])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season followed for its episodes to come only: those aired are listed, not monitored", () =>
    Effect.gen(function*() {
      // Added for its next seasons: the aired episodes left as they are, not monitored.
      const episodes = fixture("sonarr/episodes-severance.json") as ReadonlyArray<Record<string, unknown>>
      const toCome = {
        json: episodes.map((one) => one["hasFile"] === true ? one : { ...one, monitored: one["episodeNumber"] === 3 })
      }
      const { api } = yield* phoneOn({ answer: answering({ "sonarr GET /api/v3/episode": toCome }) })
      const detail = yield* api.title({ params: { id: "series:3" } })
      const second = detail.seasons!.find((season) => season.number === 2)!
      // S02E02 aired without its file, not monitored: listed, never missing; S02E03 is to come.
      expect(second.missing).toEqual([])
      expect(second.episodes?.map((episode) => [episode.episode, episode.onDisk, episode.monitored])).toEqual([
        [1, true, true],
        [2, false, false],
        [3, false, true]
      ])
      expect(detail.searchable).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series Sonarr doesn't monitor has nothing to search, whatever it misses", () =>
    Effect.gen(function*() {
      const series = fixture("sonarr/series.json") as ReadonlyArray<Record<string, unknown>>
      const unmonitored = { json: series.map((one) => ({ ...one, monitored: false })) }
      const { api } = yield* phoneOn({ answer: answering({ "sonarr GET /api/v3/series": unmonitored }) })
      expect(yield* api.title({ params: { id: "series:3" } })).toMatchObject({
        searchable: false,
        monitored: false,
        interactiveSearch: false
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title Radarr or Sonarr doesn't hold, a season, or no library id at all: not found", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      for (const id of ["movie:999", "series:999", "series:3:s1", "series:3:s1:e1", "dune", "movie:12:s1"]) {
        expect((yield* Effect.flip(api.title({ params: { id } })))._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr or Sonarr not answering is said, not taken for an empty title", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/moviefile": { status: 500 },
          "sonarr GET /api/v3/episodefile": { failed: "timed out" }
        })
      })
      expect(yield* Effect.flip(api.title({ params: { id: "movie:12" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Radarr didn't answer"
      })
      expect(yield* Effect.flip(api.title({ params: { id: "series:3" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Sonarr didn't answer"
      })
      const refused = yield* Effect.flip(api.title({ params: { id: "movie:12" } }))
      expect(inLanguage(refused.message, "fr")).toBe("Radarr n'a pas répondu")
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/monitor, one season", () => {
  /** Season 1 as Delete leaves it: not monitored, its episodes aired without their files. */
  const deleted = {
    "sonarr GET /api/v3/series": {
      json: (fixture("sonarr/series.json") as ReadonlyArray<Record<string, unknown>>).map((show) => ({
        ...show,
        seasons: [{ seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }]
      }))
    },
    "sonarr GET /api/v3/episode": {
      json: (fixture("sonarr/episodes-severance.json") as ReadonlyArray<Record<string, unknown>>).map((one) =>
        one["seasonNumber"] === 1 ? { ...one, hasFile: false, monitored: false } : one
      )
    }
  }

  it.effect("a season Sonarr doesn't monitor: monitored and searched for, its series' monitoring with it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering(deleted) })
      const detail = yield* api.title({ params: { id: "series:3" } })
      expect(detail.seasons?.[0]).toMatchObject({ id: "series:3:s1", monitored: false, monitorable: true })
      yield* api.monitor({ params: { id: "series:3:s1" } })
      expect(writes(home)).toEqual([
        {
          service: "sonarr",
          path: "/api/v3/seasonpass",
          body: { series: [{ id: 3, monitored: true, seasons: [{ seasonNumber: 1, monitored: true }] }] }
        },
        { service: "sonarr", path: "/api/v3/command", body: { name: "SeasonSearch", seriesId: 3, seasonNumber: 1 } }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "sonarr",
        kind: "library.monitor",
        text: "Monitored Season 1: Severance"
      })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe("Surveillé\u00a0: Severance · Saison 1")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season Sonarr monitors, or one with nothing aired to look for: refused, nothing asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      for (const id of ["series:3:s1", "series:3:s2"]) {
        const refused = yield* Effect.flip(api.monitor({ params: { id } }))
        expect(refused._tag).toBe("NothingToSearch")
        expect(inLanguage(refused.message, "fr")).toBe("Rien à surveiller\u00a0: déjà surveillé, ou rien ne manque")
      }
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season Sonarr doesn't know, or an episode: not found", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      for (const id of ["series:3:s9", "series:3:s1:e1"]) {
        expect((yield* Effect.flip(api.monitor({ params: { id } })))._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("Sonarr refusing says why, and nothing is searched", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({ ...deleted, "sonarr POST /api/v3/seasonpass": { status: 500, json: { message: "No" } } })
      })
      expect(yield* Effect.flip(api.monitor({ params: { id: "series:3:s1" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "No"
      })
      expect(writes(home).map((call) => call.path)).toEqual(["/api/v3/seasonpass"])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/search", () => {
  it.effect("a movie Radarr waits for: searched for, in the journal", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.search({ params: { id: "movie:48" } })
      expect(writes(home)).toEqual([
        { service: "radarr", path: "/api/v3/command", body: { name: "MoviesSearch", movieIds: [48] } }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ source: "radarr", kind: "library.search", text: "Searched for: Runner" })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe("Recherché\u00a0: Runner")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series, or one season: only its missing episodes, never a season search that could upgrade", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.search({ params: { id: "series:3" } })
      yield* api.search({ params: { id: "series:3:s2" } })
      expect(writes(home)).toEqual([
        { service: "sonarr", path: "/api/v3/command", body: { name: "EpisodeSearch", episodeIds: [3004] } },
        { service: "sonarr", path: "/api/v3/command", body: { name: "EpisodeSearch", episodeIds: [3004] } }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ text: "Searched for 1 episode: Severance" })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe("1 épisode recherché\u00a0: Severance")
    }).pipe(Effect.provide(TestApp)))

  it.effect("several episodes missing: counted in the journal, in English and in French", () =>
    Effect.gen(function*() {
      const episodes = fixture("sonarr/episodes-severance.json") as ReadonlyArray<Record<string, unknown>>
      const firstSeason = episodes.filter((one) => one["seasonNumber"] === 1).length
      expect(firstSeason).toBeGreaterThan(1)
      const { api } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/episode": {
            json: episodes.map((one) => one["seasonNumber"] === 1 ? { ...one, hasFile: false, monitored: true } : one)
          }
        })
      })
      yield* api.search({ params: { id: "series:3:s1" } })
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ text: `Searched for ${firstSeason} episodes: Severance` })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe(`${firstSeason} épisodes recherchés\u00a0: Severance`)
    }).pipe(Effect.provide(TestApp)))

  it.effect("nothing missing: refused, and nothing asked of Radarr or Sonarr", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* Effect.flip(api.search({ params: { id: "movie:12" } }))).toMatchObject({
        _tag: "NothingToSearch",
        message: "It's already on disk"
      })
      expect(yield* Effect.flip(api.search({ params: { id: "movie:51" } }))).toMatchObject({
        _tag: "NothingToSearch",
        message: "Radarr isn't looking for it"
      })
      expect((yield* Effect.flip(api.search({ params: { id: "series:3:s1" } })))._tag).toBe("NothingToSearch")
      const french = (id: string) =>
        Effect.map(Effect.flip(api.search({ params: { id } })), (refused) => inLanguage(refused.message, "fr"))
      expect(yield* french("movie:12")).toBe("Il est déjà sur le disque")
      expect(yield* french("movie:51")).toBe("Radarr ne le recherche pas")
      expect(yield* french("series:3:s1")).toBe("Aucun épisode diffusé que Sonarr surveille ne manque")
      expect((yield* Effect.flip(api.search({ params: { id: "series:3:s9" } })))._tag).toBe("NothingToSearch")
      expect((yield* Effect.flip(api.search({ params: { id: "movie:999" } })))._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored: refused, Monitor or an interactive search is the way", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": notMonitored }) })
      expect(yield* Effect.flip(api.search({ params: { id: "movie:48" } }))).toMatchObject({
        _tag: "NothingToSearch",
        message: "Radarr isn't looking for it"
      })
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr refusing the search says why, in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: answering({
          "radarr POST /api/v3/command": { status: 400, json: [{ errorMessage: "Indexers unavailable" }] }
        })
      })
      expect(yield* Effect.flip(api.search({ params: { id: "movie:48" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Indexers unavailable"
      })
    }).pipe(Effect.provide(TestApp)))
})
