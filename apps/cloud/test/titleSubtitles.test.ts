import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import { languageOf, searchSubtitlesCall } from "@quai/domain/integrations/bazarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const routes = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/moviefile": "radarr/moviefile.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
  "sonarr GET /api/v3/episodefile": "sonarr/episodefile-severance.json",
  "bazarr GET /api/movies": "bazarr/movies.json",
  "bazarr GET /api/episodes": "bazarr/episodes.json",
  "bazarr PATCH /api/movies/subtitles": { status: 204 },
  "bazarr PATCH /api/episodes/subtitles": { status: 204 }
}

/** Connects a fake home with Bazarr, pairs an iPhone, and returns its signed-in library client. */
const phoneOn = (
  overrides: Readonly<Record<string, Recording>> = {},
  services: FakeHomeOptions["services"] = ["radarr", "sonarr", "bazarr"]
) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ services, answer: recordedHome(routes, overrides) })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["library"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.library }
  })

const searches = (home: FakeHome) => home.calls.filter((call) => call.method === "PATCH").map((call) => call.path)

const plain = { forced: false, hearingImpaired: false }

describe("what Bazarr is asked, and its languages", () => {
  it("a movie's or an episode's subtitles, its flags as it reads them", () => {
    expect(searchSubtitlesCall({ radarrId: 12 }, { code2: "fr", forced: false, hi: true })).toEqual({
      service: "bazarr",
      method: "PATCH",
      path: "/api/movies/subtitles?radarrid=12&language=fr&forced=False&hi=True"
    })
    expect(searchSubtitlesCall({ sonarrId: 3, episodeId: 3003 }, { code2: "en", forced: true, hi: false }).path).toBe(
      "/api/episodes/subtitles?seriesid=3&episodeid=3003&language=en&forced=True&hi=False"
    )
  })

  it("the codes it makes up, as an iPhone names them; any other as it is", () => {
    expect(["fr", "pb", "zt", "ea", "pt"].map(languageOf)).toEqual(["fr", "pt-BR", "zh-Hant", "es-419", "pt"])
  })
})

describe("GET /api/library/:id/subtitles", () => {
  it.effect("a movie: the languages inside its file and beside it, once each, and those missing", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      expect(yield* api.subtitles({ params: { id: "movie:12" } })).toEqual({
        items: [{
          id: "movie:12",
          languages: ["fr", "en", "es"],
          // The Spanish beside it is for the hearing impaired.
          hearingImpaired: ["es"],
          episodes: [],
          missing: [{ ...plain, language: "pt-BR", episodes: [] }]
        }]
      })
      expect(home.calls.map((call) => call.path)).toContain("/api/movies?radarrid%5B%5D=12")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series: each season with an episode on disk, what every episode has and which ones miss a language", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      expect(yield* api.subtitles({ params: { id: "series:3" } })).toEqual({
        items: [
          {
            id: "series:3:s1",
            // Beside S01E02, French is in every episode now.
            languages: ["fr", "en"],
            // English for the hearing impaired in both; French in S01E02 alone, so not the season's.
            hearingImpaired: ["en"],
            episodes: [
              { episode: 1, languages: ["fr", "en"], hearingImpaired: ["en"] },
              { episode: 2, languages: ["en", "fr"], hearingImpaired: ["en", "fr"] }
            ],
            missing: [{ ...plain, language: "es", episodes: [1, 2] }]
          },
          {
            id: "series:3:s2",
            // English is there forced only: it doesn't count, for the hearing impaired or not, and is missing.
            languages: ["fr"],
            hearingImpaired: [],
            episodes: [{ episode: 1, languages: ["fr"], hearingImpaired: [] }],
            missing: [
              { ...plain, language: "en", episodes: [1] },
              { language: "es", forced: false, hearingImpaired: true, episodes: [1] }
              // S02E02 has no file: whatever Bazarr still says of it, nothing is missing.
            ]
          }
        ]
      })
      expect(home.calls.map((call) => call.path)).toContain("/api/episodes?seriesid%5B%5D=3")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title Bazarr hasn't taken yet: the subtitles inside its files, nothing missing", () =>
    Effect.gen(function*() {
      const none = { json: { data: [], total: 0 } }
      const { api } = yield* phoneOn({ "bazarr GET /api/movies": none, "bazarr GET /api/episodes": none })
      expect((yield* api.subtitles({ params: { id: "movie:12" } })).items).toEqual([
        { id: "movie:12", languages: ["fr", "en"], hearingImpaired: [], episodes: [], missing: [] }
      ])
      expect((yield* api.subtitles({ params: { id: "series:3" } })).items.map((one) => [one.id, one.languages]))
        .toEqual(
          [["series:3:s1", ["en"]], ["series:3:s2", ["fr"]]]
        )
    }).pipe(Effect.provide(TestApp)))

  it.effect("a language Bazarr doesn't know, or lists it leaves out: skipped, the rest is read", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        "bazarr GET /api/movies": {
          json: { data: [{ radarrId: 12, subtitles: null, missing_subtitles: [{ code2: null }, { code2: "de" }] }] }
        }
      })
      expect((yield* api.subtitles({ params: { id: "movie:12" } })).items[0]).toEqual({
        id: "movie:12",
        languages: ["fr", "en"],
        hearingImpaired: [],
        episodes: [],
        missing: [{ ...plain, language: "de", episodes: [] }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie without its file has no subtitles to show, and Bazarr isn't asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      expect(yield* api.subtitles({ params: { id: "movie:48" } })).toEqual({ items: [] })
      expect(home.calls.some((call) => call.service === "bazarr")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no Bazarr, an unknown title, a season, or no library id: not found", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn()
      for (const id of ["movie:999", "series:999", "series:3:s1", "dune"]) {
        expect((yield* Effect.flip(api.subtitles({ params: { id } })))._tag).toBe("NotFound")
      }
      const without = yield* phoneOn({}, ["radarr", "sonarr"])
      expect((yield* Effect.flip(without.api.subtitles({ params: { id: "movie:12" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Bazarr not answering is said, and the title's page is read all the same", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        "bazarr GET /api/movies": { status: 500 },
        "bazarr GET /api/episodes": { failed: "timed out" }
      })
      for (const id of ["movie:12", "series:3"]) {
        expect(yield* Effect.flip(api.subtitles({ params: { id } }))).toMatchObject({
          _tag: "LibraryFailed",
          message: "Bazarr didn't answer"
        })
        expect((yield* api.title({ params: { id } })).id).toBe(id)
      }
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/search-subtitles", () => {
  it.effect("a movie: each language it misses, in Bazarr's own code, in the journal", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.searchSubtitles({ params: { id: "movie:12" } })
      expect(searches(home)).toEqual(["/api/movies/subtitles?radarrid=12&language=pb&forced=False&hi=False"])
      const { entries } = yield* (yield* Journal).since(undefined)
      const title = (fixture("radarr/movies.json") as ReadonlyArray<{ id: number; title: string }>)
        .find((movie) => movie.id === 12)!.title
      expect(entries.at(-1)).toMatchObject({
        source: "bazarr",
        kind: "library.searchSubtitles",
        text: `Searched for subtitles: ${title}`
      })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe(`Sous-titres recherchés\u00a0: ${title}`)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season: its episodes on disk only, every language each misses", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.searchSubtitles({ params: { id: "series:3:s2" } })
      expect(searches(home)).toEqual([
        "/api/episodes/subtitles?seriesid=3&episodeid=3003&language=en&forced=False&hi=False",
        "/api/episodes/subtitles?seriesid=3&episodeid=3003&language=es&forced=False&hi=True"
      ])
      const one = (yield* (yield* Journal).since(undefined)).entries.at(-1)!
      expect(one).toMatchObject({ text: "Searched for subtitles of 1 episode: Severance" })
      expect(inLanguage(one.text, "fr")).toBe("Sous-titres recherchés pour 1 épisode\u00a0: Severance")
      yield* api.searchSubtitles({ params: { id: "series:3:s1" } })
      expect(searches(home)).toHaveLength(4)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ text: "Searched for subtitles of 2 episodes: Severance" })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe("Sous-titres recherchés pour 2 épisodes\u00a0: Severance")
    }).pipe(Effect.provide(TestApp)))

  it.effect("nothing missing, or nothing on disk: refused, and nothing asked of Bazarr", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ "bazarr GET /api/movies": { json: { data: [], total: 0 } } })
      for (const id of ["movie:12", "movie:48", "series:3:s0", "series:3:s9"]) {
        const refused = yield* Effect.flip(api.searchSubtitles({ params: { id } }))
        expect(refused).toMatchObject({ _tag: "NothingToSearch", message: "Bazarr says no subtitles are missing" })
        expect(inLanguage(refused.message, "fr")).toBe("Bazarr dit qu'aucun sous-titre ne manque")
      }
      // A whole series is asked season by season.
      for (const id of ["series:3", "movie:999", "dune"]) {
        expect((yield* Effect.flip(api.searchSubtitles({ params: { id } })))._tag).toBe("NotFound")
      }
      expect(searches(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Bazarr refusing the search is said", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ "bazarr PATCH /api/movies/subtitles": { status: 500 } })
      expect(yield* Effect.flip(api.searchSubtitles({ params: { id: "movie:12" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "HTTP 500"
      })
    }).pipe(Effect.provide(TestApp)))
})
