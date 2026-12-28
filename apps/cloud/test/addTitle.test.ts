import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { RadarrMovies } from "@quai/domain/integrations/radarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import {
  addedText,
  addPlan,
  asked,
  choicesOf,
  chosenSettings,
  lastAdded,
  looked,
  misasked,
  movieBody,
  seriesBody
} from "@quai/domain/library/AddTitle.ts"
import { Effect, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording, settle } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const now = Date.parse("2026-12-09T12:00:00Z")
const services = ["radarr", "sonarr", "seerr"] as const

const arrival = () => fixture("radarr/movie-lookup-tmdb.json") as Record<string, unknown>
const severance = () => (fixture("sonarr/series-lookup-severance.json") as Array<Record<string, unknown>>)[0]!

/** Radarr's library, with Arrival once Radarr added it: not monitored, no file. */
const radarrLibrary = (home: { added: boolean }): Recording => () => {
  const movies = fixture("radarr/movies.json") as Array<Record<string, unknown>>
  return {
    json: home.added
      ? [...movies, { ...movies[1], id: 500, title: "Arrival", tmdbId: 329865, monitored: false, hasFile: false }]
      : movies
  }
}

/** Radarr and Sonarr as recorded; Radarr's library gets Arrival once it is posted. */
const answering = (overrides: Readonly<Record<string, Recording>> = {}) => {
  const radarr = { added: false }
  return recordedHome({
    "radarr GET /api/v3/qualityprofile": "radarr/qualityprofile.json",
    "radarr GET /api/v3/rootfolder": "radarr/rootfolder.json",
    "sonarr GET /api/v3/qualityprofile": "sonarr/qualityprofile.json",
    "sonarr GET /api/v3/rootfolder": "sonarr/rootfolder.json",
    "radarr GET /api/v3/tag": { json: [] },
    "sonarr GET /api/v3/tag": { json: [] },
    "sonarr GET /api/v3/series": "sonarr/series.json",
    "radarr GET /api/v3/movie/lookup/tmdb": "radarr/movie-lookup-tmdb.json",
    "radarr POST /api/v3/movie": () => {
      radarr.added = true
      return { status: 201, json: { ...arrival(), id: 500 } }
    },
    "radarr GET /api/v3/movie": radarrLibrary(radarr),
    "radarr GET /api/v3/queue": "radarr/queue.json",
    "radarr GET /api/v3/wanted/missing": "radarr/wanted-missing.json",
    "radarr GET /api/v3/history/since": "radarr/history-since.json",
    "radarr PUT /api/v3/movie/editor": { json: {} },
    "radarr POST /api/v3/command": { status: 201, json: {} },
    "sonarr GET /api/v3/series/lookup": "sonarr/series-lookup-severance.json",
    "sonarr POST /api/v3/series": { status: 201, json: { ...severance(), id: 9 } },
    ...overrides
  })
}

const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services, ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone de Julie", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["library", "fixes", "requests"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.library, fixes: api.fixes, requests: api.requests }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => ({
    service: call.service,
    method: call.method,
    path: call.path,
    body: call.body
  }))

describe("what a title is added with", () => {
  const profiles = [{ id: 1, name: "Any" }, { id: 4, name: "HD-1080p" }]
  const movies = Schema.decodeUnknownSync(RadarrMovies)(fixture("radarr/movies.json")).map((movie) => ({
    ...movie,
    tags: [2]
  }))

  it("the profile, folder and tags of the title last added, its folder as Radarr lists it", () => {
    expect(lastAdded(movies)?.title).toBe("Runner")
    expect(choicesOf(movies, profiles, ["/downloads/movies", "/downloads/4k"]).settings).toEqual({
      qualityProfileId: 4,
      rootFolderPath: "/downloads/movies",
      tags: [2],
      minimumAvailability: "released"
    })
  })

  it("the first profile and folder with nothing added yet, or when the last title's are gone", () => {
    expect(choicesOf([], profiles, ["/downloads/movies"]).settings).toEqual({
      qualityProfileId: 1,
      rootFolderPath: "/downloads/movies",
      tags: []
    })
    expect(choicesOf(movies, [{ id: 7, name: "Ultra-HD" }], ["/elsewhere"]).settings).toMatchObject({
      qualityProfileId: 7,
      rootFolderPath: "/elsewhere"
    })
    expect(lastAdded([])).toBeUndefined()
  })

  it("nothing without a profile or a folder; the ones chosen only when the service lists them", () => {
    expect(chosenSettings(choicesOf(movies, [], ["/downloads/movies"]), {}, "Radarr"))
      .toEqual("Radarr has no quality profile or root folder")
    const choices = choicesOf(movies, profiles, ["/downloads/movies", "/downloads/4k"])
    expect(chosenSettings(choices, { qualityProfileId: 1, rootFolderPath: "/downloads/4k/" }, "Radarr"))
      .toMatchObject({ qualityProfileId: 1, rootFolderPath: "/downloads/4k", tags: [2] })
    expect(chosenSettings(choices, { qualityProfileId: 9 }, "Radarr")).toEqual(
      "Radarr no longer has that quality profile"
    )
    expect(chosenSettings(choices, { rootFolderPath: "/gone" }, "Radarr")).toEqual("Radarr no longer has that folder")
  })

  it("the tags chosen in their place, each once; none chosen: without any; one not listed: refused", () => {
    const listed = [{ id: 1, label: "fr" }, { id: 2, label: "kids" }, { id: 3, label: "4k" }]
    const choices = choicesOf(movies, profiles, ["/downloads/movies"], listed)
    const last = chosenSettings(choices, {}, "Radarr")
    expect(chosenSettings(choices, { tags: [2, 1, 2] }, "Radarr")).toMatchObject({ tags: [1, 2] })
    expect(chosenSettings(choices, { tags: [] }, "Radarr")).toMatchObject({ tags: [] })
    // Not chosen: those of the title last added, as before.
    expect(chosenSettings(choices, {}, "Radarr")).toEqual(last)
    expect(chosenSettings(choices, { tags: [9] }, "Radarr")).toEqual("Radarr no longer has that tag")
    // Radarr didn't list its tags: none can be chosen, and the last title's are kept.
    const unlisted = choicesOf(movies, profiles, ["/downloads/movies"])
    expect(chosenSettings(unlisted, { tags: [] }, "Radarr")).toEqual("Radarr didn't list its tags")
    expect(chosenSettings(unlisted, {}, "Radarr")).toMatchObject({ tags: [2] })
  })

  it("what it can't be added with, in French", () => {
    const french = (settings: ReturnType<typeof chosenSettings>) =>
      typeof settings === "string" ? inLanguage(settings, "fr") : settings
    expect(french(chosenSettings(choicesOf(movies, [], ["/downloads/movies"]), {}, "Radarr")))
      .toBe("Radarr n'a ni profil de qualité ni dossier racine")
    const choices = choicesOf(movies, profiles, ["/downloads/movies"], [{ id: 1, label: "fr" }])
    expect(french(chosenSettings(choices, { qualityProfileId: 9 }, "Radarr")))
      .toBe("Radarr n'a plus ce profil de qualité")
    expect(french(chosenSettings(choices, { rootFolderPath: "/gone" }, "Radarr"))).toBe("Radarr n'a plus ce dossier")
    expect(french(chosenSettings(choices, { tags: [9] }, "Radarr"))).toBe("Radarr n'a plus ce tag")
    const unlisted = choicesOf(movies, profiles, ["/downloads/movies"])
    expect(french(chosenSettings(unlisted, { tags: [] }, "Radarr"))).toBe("Radarr n'a pas listé ses tags")
  })
})

describe("what Radarr and Sonarr are sent", () => {
  const defaults = { qualityProfileId: 9, rootFolderPath: "/downloads/shows", tags: [] }

  it("a movie not monitored, nothing searched: its lookup whole", () => {
    const body = movieBody(arrival(), {
      ...defaults,
      rootFolderPath: "/downloads/movies",
      minimumAvailability: "released"
    }, { monitor: false, search: "none" })
    expect(body).toMatchObject({
      title: "Arrival",
      tmdbId: 329865,
      youTubeTrailerId: "tFMo3UJ4B4g",
      qualityProfileId: 9,
      rootFolderPath: "/downloads/movies",
      minimumAvailability: "released",
      monitored: false,
      addOptions: { monitor: "none", searchForMovie: false }
    })
  })

  it("a new series' type: the one chosen, else its lookup's", () => {
    const series = { kind: "series", tmdbId: 95396, mode: "nextSeasons" } as const
    expect(seriesBody(severance(), defaults, series)).toMatchObject({ seriesType: "standard" })
    expect(seriesBody(severance(), defaults, { ...series, seriesType: "anime" })).toMatchObject({ seriesType: "anime" })
    expect(seriesBody(severance(), defaults, { ...series, mode: "now", seasons: [1], seriesType: "daily" }))
      .toMatchObject({ seriesType: "daily" })
  })

  it("a series for its next seasons: monitored, only what's yet to air, each new season; nothing searched", () => {
    const series = { kind: "series", tmdbId: 95396 } as const
    expect(seriesBody(severance(), defaults, { ...series, mode: "nextSeasons" })).toMatchObject({
      tvdbId: 371980,
      qualityProfileId: 9,
      seasonFolder: true,
      monitored: true,
      monitorNewItems: "all",
      addOptions: { monitor: "future", searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
    })
    expect(seriesBody(severance(), defaults, { ...series, mode: "later" })).toMatchObject({
      monitored: false,
      addOptions: { monitor: "none", searchForMissingEpisodes: false }
    })
  })

  it("a movie now: monitored and searched for", () => {
    expect(movieBody(arrival(), defaults, { monitor: true, search: "now" })).toMatchObject({
      monitored: true,
      addOptions: { monitor: "movieOnly", searchForMovie: true }
    })
  })

  it("a series now: the chosen seasons monitored and searched for; its new seasons only with the whole series", () => {
    const now = (seasons: ReadonlyArray<number>) =>
      seriesBody(severance(), defaults, { kind: "series", tmdbId: 95396, mode: "now", seasons })
    expect(now([2])).toMatchObject({
      monitored: true,
      seasons: [{ seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }],
      monitorNewItems: "none",
      addOptions: { searchForMissingEpisodes: true, searchForCutoffUnmetEpisodes: false }
    })
    expect(now([2])).not.toHaveProperty("addOptions.monitor")
    expect(now([1, 2])).toMatchObject({ monitorNewItems: "all" })
  })

  it("now, for an interactive search: monitored the same, nothing searched", () => {
    expect(movieBody(arrival(), defaults, { monitor: true, search: "interactive" })).toMatchObject({
      monitored: true,
      addOptions: { monitor: "movieOnly", searchForMovie: false }
    })
    expect(
      seriesBody(severance(), defaults, {
        kind: "series",
        tmdbId: 95396,
        mode: "now",
        seasons: [2],
        interactiveSearch: true
      })
    ).toMatchObject({
      monitored: true,
      seasons: [{ seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }],
      addOptions: { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
    })
  })

  it("an older app's mode says both settings; monitor and search, when sent, say them apart", () => {
    const movie = { kind: "movie", tmdbId: 1 } as const
    expect(asked({ ...movie, mode: "now" })).toEqual({ monitor: true, search: "now" })
    expect(asked({ ...movie, mode: "later" })).toEqual({ monitor: false, search: "none" })
    expect(asked({ ...movie, mode: "now", interactiveSearch: true })).toEqual({ monitor: true, search: "interactive" })
    expect(asked({ ...movie, mode: "later", monitor: true, search: "none" })).toEqual({ monitor: true, search: "none" })
    // A series' next seasons are an add of their own: neither setting, whatever was sent with it.
    expect(asked({ kind: "series", tvdbId: 1, mode: "nextSeasons", monitor: false, search: "none" })).toBeUndefined()
    expect(asked({ ...movie, mode: "now", monitor: false, search: "interactive" }))
      .toEqual({ monitor: false, search: "interactive" })
    // The new app says the interactive search both ways, for a Quai Home older than `search`.
    expect(asked({ ...movie, mode: "now", monitor: true, search: "interactive", interactiveSearch: true }))
      .toEqual({ monitor: true, search: "interactive" })
  })

  it("a movie not monitored, its release to pick, or monitored with nothing searched: Radarr searches nothing", () => {
    expect(movieBody(arrival(), defaults, { monitor: false, search: "interactive" })).toMatchObject({
      monitored: false,
      addOptions: { monitor: "none", searchForMovie: false }
    })
    expect(movieBody(arrival(), defaults, { monitor: true, search: "none" })).toMatchObject({
      monitored: true,
      addOptions: { monitor: "movieOnly", searchForMovie: false }
    })
  })

  it("a series' seasons monitored with nothing searched; not monitored: no season is", () => {
    const series = { kind: "series", tmdbId: 95396, mode: "now" } as const
    expect(seriesBody(severance(), defaults, { ...series, seasons: [2], monitor: true, search: "none" })).toMatchObject(
      {
        monitored: true,
        seasons: [{ seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }],
        addOptions: { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
      }
    )
    expect(seriesBody(severance(), defaults, { ...series, monitor: false, search: "none" })).toMatchObject({
      monitored: false,
      addOptions: { monitor: "none", searchForMissingEpisodes: false }
    })
  })

  it("the journal says what was left out: not monitored, its release to pick, nothing searched", () => {
    const movie = { kind: "movie", tmdbId: 1, mode: "now" } as const
    const text = (monitor: boolean, search: "now" | "interactive" | "none") =>
      addedText({ ...movie, monitor, search }, "Dune", "iPhone de Julie", false)
    expect(text(true, "now")).toEqual("Added Dune from iPhone de Julie")
    expect(text(true, "none")).toEqual("Added Dune from iPhone de Julie, nothing searched")
    expect(text(false, "interactive")).toEqual("Added Dune from iPhone de Julie, not monitored, its release to pick")
    expect(text(false, "none")).toEqual("Added Dune from iPhone de Julie, not monitored, nothing searched")
    expect(addedText({ ...movie, monitor: true, search: "none" }, "Dune", "iPhone de Julie", true))
      .toEqual("Monitored Dune from iPhone de Julie, nothing searched")
    expect(addedText({ kind: "series", tvdbId: 1, mode: "nextSeasons" }, "Severance", "iPhone de Julie", false))
      .toEqual("Added Severance for its next seasons from iPhone de Julie")
  })

  it("the journal's line in French: the title last, its seasons by one, a run or a list", () => {
    const french = (request: Parameters<typeof addedText>[0], title: string, held: boolean) =>
      inLanguage(addedText(request, title, "iPhone de Julie", held), "fr")
    const movie = { kind: "movie", tmdbId: 1, mode: "now" } as const
    expect(french({ ...movie, monitor: true, search: "now" }, "Dune", false))
      .toBe("Ajouté depuis iPhone de Julie\u00a0: Dune")
    expect(french({ ...movie, monitor: false, search: "interactive" }, "Dune", false))
      .toBe("Ajouté depuis iPhone de Julie\u00a0: Dune, non surveillé, sa release reste à choisir")
    expect(french({ ...movie, monitor: true, search: "none" }, "Dune", true))
      .toBe("Surveillé depuis iPhone de Julie\u00a0: Dune, rien de recherché")
    const series = { kind: "series", tvdbId: 1, mode: "now" } as const
    expect(french({ kind: "series", tvdbId: 1, mode: "nextSeasons" }, "Severance", false))
      .toBe("Ajouté depuis iPhone de Julie\u00a0: Severance pour ses prochaines saisons")
    expect(french({ ...series, seasons: [2] }, "Severance", true))
      .toBe("Surveillé depuis iPhone de Julie\u00a0: Severance (saison 2)")
    expect(french({ ...series, seasons: [3, 1, 2] }, "Severance", false))
      .toBe("Ajouté depuis iPhone de Julie\u00a0: Severance (saisons 1–3)")
    expect(french({ ...series, seasons: [1, 3] }, "Severance", false))
      .toBe("Ajouté depuis iPhone de Julie\u00a0: Severance (saisons 1, 3)")
  })

  it("a lookup names the title, its id once Radarr or Sonarr holds it, and a movie's file", () => {
    expect(looked(arrival())).toEqual({ title: "Arrival" })
    expect(looked({ ...arrival(), id: 12, hasFile: true })).toEqual({ title: "Arrival", id: 12, hasFile: true })
    expect(looked({ id: 0, title: "" })).toEqual({})
  })

  it("what doesn't fit the title is refused: a movie's seasons, a series now without one, a title without its id", () => {
    expect(misasked({ kind: "movie", tvdbId: 1, mode: "now" })).toEqual("A movie is added by its TMDB id")
    expect(misasked({ kind: "series", mode: "later" })).toEqual("A series is added by its TVDB id")
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", seasons: [1] })).toBeUndefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "nextSeasons" })).toEqual("A movie has no seasons")
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", seasons: [1] })).toEqual("A movie has no seasons")
    expect(misasked({ kind: "series", tmdbId: 1, mode: "now" })).toEqual("Choose at least one season")
    expect(misasked({ kind: "series", tmdbId: 1, mode: "later", seasons: [1] })).toBeDefined()
    expect(misasked({ kind: "series", tmdbId: 1, mode: "now", seasons: [1] })).toBeUndefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now" })).toBeUndefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", interactiveSearch: true })).toBeUndefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", interactiveSearch: false })).toBeUndefined()
    // Neither Radarr nor Sonarr searches a title it doesn't monitor.
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", monitor: false, search: "now" }))
      .toEqual("Search now is for a monitored title")
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", monitor: false, search: "interactive" })).toBeUndefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "now", monitor: true, search: "none" })).toBeUndefined()
    // Sonarr's releases are for the seasons it monitors.
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", seasons: [1], monitor: false, search: "interactive" }))
      .toEqual("An interactive search of a series is for the seasons Sonarr monitors")
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", monitor: true, search: "none" }))
      .toEqual("Choose at least one season")
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", seasons: [1], monitor: true, search: "none" }))
      .toBeUndefined()
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", monitor: false, search: "none" })).toBeUndefined()
    expect(misasked({ kind: "series", tvdbId: 1, mode: "now", seasons: [1], monitor: false, search: "none" }))
      .toBeDefined()
    expect(misasked({ kind: "movie", tmdbId: 1, mode: "later", interactiveSearch: true }))
      .toEqual("An interactive search is for a title added now")
    expect(misasked({ kind: "series", tvdbId: 1, mode: "nextSeasons", interactiveSearch: true }))
      .toEqual("An interactive search is for a title added now")
  })

  it("what doesn't fit the title, in French", () => {
    const french = (request: Parameters<typeof misasked>[0]) => inLanguage(misasked(request) ?? "", "fr")
    expect(french({ kind: "movie", tvdbId: 1, mode: "now" })).toBe("Un film s'ajoute par son id TMDB")
    expect(french({ kind: "series", mode: "later" })).toBe("Une série s'ajoute par son id TVDB")
    expect(french({ kind: "movie", tmdbId: 1, mode: "nextSeasons" })).toBe("Un film n'a pas de saisons")
    expect(french({ kind: "series", tmdbId: 1, mode: "now" })).toBe("Choisissez au moins une saison")
    expect(french({ kind: "series", tmdbId: 1, mode: "later", seasons: [1] }))
      .toBe("Les saisons ne se choisissent que pour les surveiller ou les rechercher")
    expect(french({ kind: "movie", tmdbId: 1, mode: "now", monitor: false, search: "now" }))
      .toBe("Rechercher maintenant est réservé à un titre surveillé")
    expect(french({ kind: "series", tvdbId: 1, mode: "now", monitor: false, search: "interactive", seasons: [1] }))
      .toBe("La recherche interactive d'une série porte sur les saisons que Sonarr surveille")
    expect(french({ kind: "movie", tmdbId: 1, mode: "later", interactiveSearch: true }))
      .toBe("Une recherche interactive est réservée à un titre ajouté maintenant")
  })
})

describe("a title Radarr or Sonarr already holds", () => {
  const defaults = { qualityProfileId: 9, rootFolderPath: "/downloads", tags: [] }

  it("a movie now: monitored and searched for, unless its file is there; never added again with nothing asked", () => {
    expect(addPlan({ ...arrival(), id: 500 }, defaults, { kind: "movie", tmdbId: 329865, mode: "now" })).toEqual({
      _tag: "Change",
      id: 500,
      calls: [
        { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [500], monitored: true } },
        { service: "radarr", method: "POST", path: "/api/v3/command", body: { name: "MoviesSearch", movieIds: [500] } }
      ]
    })
    expect(addPlan({ ...arrival(), id: 500, hasFile: true }, defaults, { kind: "movie", tmdbId: 1, mode: "now" }))
      .toEqual({ _tag: "Refused", message: "It's already on disk" })
    expect(addPlan({ ...arrival(), id: 500 }, defaults, { kind: "movie", tmdbId: 1, mode: "later" }))
      .toEqual({ _tag: "Refused", message: "Radarr already has it" })
  })

  it("a title Radarr or Sonarr holds, refused in French", () => {
    const refusal = (plan: ReturnType<typeof addPlan>) => plan._tag === "Refused" ? inLanguage(plan.message, "fr") : ""
    expect(
      refusal(addPlan({ ...arrival(), id: 500, hasFile: true }, defaults, { kind: "movie", tmdbId: 1, mode: "now" }))
    )
      .toBe("Il est déjà sur le disque")
    expect(refusal(addPlan({ ...arrival(), id: 500 }, defaults, { kind: "movie", tmdbId: 1, mode: "later" })))
      .toBe("Radarr l'a déjà")
    expect(refusal(addPlan({ ...arrival(), id: 500 }, defaults, { kind: "movie", tmdbId: 1, mode: "nextSeasons" })))
      .toBe("Un film n'a pas de saisons")
    expect(
      refusal(addPlan({ ...severance(), id: 7 }, defaults, {
        kind: "series",
        tvdbId: 371980,
        mode: "now",
        monitor: false,
        search: "none"
      }))
    ).toBe("Sonarr l'a déjà")
  })

  it("a movie Radarr holds: only what is asked; not monitored, its release to pick: nothing to change", () => {
    const held = { ...arrival(), id: 500 }
    const movie = { kind: "movie", tmdbId: 329865, mode: "now" } as const
    const monitoring = {
      service: "radarr",
      method: "PUT",
      path: "/api/v3/movie/editor",
      body: { movieIds: [500], monitored: true }
    }
    expect(addPlan(held, defaults, { ...movie, monitor: true, search: "none" }))
      .toEqual({ _tag: "Change", id: 500, calls: [monitoring] })
    expect(addPlan(held, defaults, { ...movie, monitor: false, search: "interactive" }))
      .toEqual({ _tag: "Change", id: 500, calls: [] })
    expect(addPlan(held, defaults, { ...movie, monitor: false, search: "none" }))
      .toEqual({ _tag: "Refused", message: "Radarr already has it" })
  })

  it("a series Sonarr holds, its seasons monitored with nothing searched: no search asked", () => {
    const plan = addPlan({ ...severance(), id: 3 }, defaults, {
      kind: "series",
      tmdbId: 95396,
      mode: "now",
      seasons: [2],
      monitor: true,
      search: "none"
    })
    expect(plan._tag === "Change" ? plan.calls.map((call) => call.path) : plan).toEqual(["/api/v3/seasonpass"])
  })

  it("now, for an interactive search: monitored, no search of Radarr's or Sonarr's own", () => {
    const movie = { kind: "movie", tmdbId: 329865, mode: "now", interactiveSearch: true } as const
    expect(addPlan({ ...arrival(), id: 500 }, defaults, movie)).toEqual({
      _tag: "Change",
      id: 500,
      calls: [
        { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [500], monitored: true } }
      ]
    })
    expect(addPlan({ ...arrival(), id: 500, hasFile: true }, defaults, movie))
      .toEqual({ _tag: "Refused", message: "It's already on disk" })
    const series = { kind: "series", tmdbId: 95396, mode: "now", seasons: [2], interactiveSearch: true } as const
    const plan = addPlan({ ...severance(), id: 3 }, defaults, series)
    expect(plan._tag === "Change" ? plan.calls.map((call) => call.path) : plan).toEqual(["/api/v3/seasonpass"])
  })

  it("a series now: more seasons, monitored and searched for; next seasons: followed", () => {
    const held = { ...severance(), id: 3 }
    expect(addPlan(held, defaults, { kind: "series", tmdbId: 95396, mode: "now", seasons: [3, 2, 3] })).toEqual({
      _tag: "Change",
      id: 3,
      calls: [
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/seasonpass",
          body: {
            series: [{
              id: 3,
              monitored: true,
              seasons: [{ seasonNumber: 2, monitored: true }, { seasonNumber: 3, monitored: true }]
            }]
          }
        },
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/command",
          body: { name: "SeasonSearch", seriesId: 3, seasonNumber: 2 }
        },
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/command",
          body: { name: "SeasonSearch", seriesId: 3, seasonNumber: 3 }
        }
      ]
    })
    expect(addPlan(held, defaults, { kind: "series", tmdbId: 95396, mode: "nextSeasons" })).toEqual({
      _tag: "Change",
      id: 3,
      calls: [{
        service: "sonarr",
        method: "PUT",
        path: "/api/v3/series/editor",
        body: { seriesIds: [3], monitored: true, monitorNewItems: "all" }
      }]
    })
    expect(addPlan(held, defaults, { kind: "series", tmdbId: 95396, mode: "later" }))
      .toEqual({ _tag: "Refused", message: "Sonarr already has it" })
  })
})

describe("POST /api/library", () => {
  it.effect("the tags and a series' type chosen: posted with it; a tag Sonarr doesn't list: refused, nothing posted", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({ "sonarr GET /api/v3/tag": { json: [{ id: 1, label: "fr" }, { id: 2, label: "kids" }] } })
      })
      const series = { kind: "series", tvdbId: 371980, mode: "now", seasons: [1] } as const
      expect(yield* Effect.flip(api.add({ payload: { ...series, tags: [3] } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Sonarr no longer has that tag" })
      expect(writes(home)).toEqual([])
      yield* api.add({ payload: { ...series, tags: [2, 1], seriesType: "anime" } })
      expect(writes(home)[0]).toMatchObject({
        service: "sonarr",
        path: "/api/v3/series",
        body: { tags: [1, 2], seriesType: "anime" }
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored, nothing searched (an older app's later): its fix let go before anyone sees it", () =>
    Effect.gen(function*() {
      const { api, fixes, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } })).toEqual({ id: "movie:500" })
      const [post] = writes(home)
      expect(post).toMatchObject({
        service: "radarr",
        method: "POST",
        path: "/api/v3/movie",
        // Runner's, the movie last added: its profile, and its folder as Radarr lists it.
        body: {
          tmdbId: 329865,
          qualityProfileId: 4,
          rootFolderPath: "/downloads/movies",
          tags: [],
          minimumAvailability: "released",
          monitored: false
        }
      })
      expect(home.calls.map((call) => call.path)).toContain("/api/v3/movie/lookup/tmdb?tmdbId=329865")
      expect(home.documents.get("fixes/dismissed/unmonitored-movie-500")).toEqual({ at: now })
      const list = yield* fixes.list({ query: {} })
      expect(list.items.map((fix) => fix.id)).not.toContain("unmonitored-movie-500")
      expect(list.hidden).toBe(1)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.map((entry) => entry.text)).toContainEqual(
        "Added Arrival from iPhone de Julie, not monitored, nothing searched"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series for its next seasons: monitored in Sonarr from its TVDB id, no fix to let go", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.add({ payload: { kind: "series", tvdbId: 371980, mode: "nextSeasons" } })).toEqual({
        id: "series:9"
      })
      expect(home.calls.map((call) => call.path)).toContain("/api/v3/series/lookup?term=tvdb%3A371980")
      expect(writes(home)).toMatchObject([{
        service: "sonarr",
        path: "/api/v3/series",
        body: {
          tvdbId: 371980,
          qualityProfileId: 4,
          rootFolderPath: "/downloads/shows",
          monitored: true,
          languageProfileId: 1,
          seasonFolder: true,
          addOptions: { monitor: "future" }
        }
      }])
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-500")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie now: monitored and searched for, no fix let go", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now" } })).toEqual({ id: "movie:500" })
      expect(writes(home)).toMatchObject([{
        path: "/api/v3/movie",
        body: { monitored: true, addOptions: { searchForMovie: true } }
      }])
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-500")).toBe(false)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.map((entry) => entry.text)).toContainEqual("Added Arrival from iPhone de Julie")
    }).pipe(Effect.provide(TestApp)))

  it.effect("now, for an interactive search: monitored, nothing searched, no fix let go; later with one: refused", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now", interactiveSearch: true } }))
        .toEqual({ id: "movie:500" })
      expect(writes(home)).toMatchObject([{
        path: "/api/v3/movie",
        body: { monitored: true, addOptions: { monitor: "movieOnly", searchForMovie: false } }
      }])
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-500")).toBe(false)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.map((entry) => entry.text)).toContainEqual(
        "Added Arrival from iPhone de Julie, its release to pick"
      )
      const refused = yield* Effect.flip(
        api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later", interactiveSearch: true } })
      )
      expect(refused).toMatchObject({ message: "An interactive search is for a title added now" })
      expect(writes(home)).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie added for an interactive search: no Download in Searching, its grab starts it", () =>
    Effect.gen(function*() {
      // Radarr's own answer wouldn't stop the Download: out, and monitored.
      const arrived = { json: [{ ...arrival(), id: 500, monitored: true, hasFile: false, isAvailable: true }] }
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": arrived }) })
      const told = (name: string) => {
        const payload = fixture(`radarr/${name}.json`) as { readonly movie: object }
        return home.webhook("radarr", { ...payload, movie: { ...payload.movie, tmdbId: 329865, title: "Arrival" } })
      }
      const downloads = Effect.map((yield* Activities).snapshot, ({ activities }) => activities.size)
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now", interactiveSearch: true } })
      yield* told("movie-added")
      expect(yield* downloads).toBe(0)
      yield* told("grab")
      expect(yield* downloads).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored, its release to pick: Radarr searches nothing, its fix let go", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      const payload = { kind: "movie", tmdbId: 329865, mode: "now", monitor: false, search: "interactive" } as const
      expect(yield* api.add({ payload })).toEqual({ id: "movie:500" })
      expect(writes(home)).toMatchObject([{
        path: "/api/v3/movie",
        body: { monitored: false, addOptions: { monitor: "none", searchForMovie: false } }
      }])
      expect(home.documents.get("fixes/dismissed/unmonitored-movie-500")).toEqual({ at: now })
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.map((entry) => entry.text))
        .toContainEqual("Added Arrival from iPhone de Julie, not monitored, its release to pick")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie Radarr holds, not monitored, its release to pick: nothing written, nothing in the journal", () =>
    Effect.gen(function*() {
      const held = { json: { ...arrival(), id: 500, monitored: false, hasFile: false } }
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie/lookup/tmdb": held }) })
      const payload = { kind: "movie", tmdbId: 329865, mode: "now", monitor: false, search: "interactive" } as const
      expect(yield* api.add({ payload })).toEqual({ id: "movie:500" })
      expect(writes(home)).toEqual([])
      expect([...home.documents.keys()].filter((key) => key.startsWith("fixes/dismissed/"))).toEqual([])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind.startsWith("library."))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie monitored, nothing searched: no Download in Searching; Search now not monitored: refused", () =>
    Effect.gen(function*() {
      const arrived = { json: [{ ...arrival(), id: 500, monitored: true, hasFile: false, isAvailable: true }] }
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": arrived }) })
      const movie = { kind: "movie", tmdbId: 329865, mode: "now" } as const
      const refused = yield* Effect.flip(api.add({ payload: { ...movie, monitor: false, search: "now" } }))
      expect(refused).toMatchObject({ message: "Search now is for a monitored title" })
      expect(writes(home)).toEqual([])
      yield* api.add({ payload: { ...movie, monitor: true, search: "none" } })
      expect(writes(home)).toMatchObject([{
        path: "/api/v3/movie",
        body: { monitored: true, addOptions: { monitor: "movieOnly", searchForMovie: false } }
      }])
      const payload = fixture("radarr/movie-added.json") as { readonly movie: object }
      yield* home.webhook("radarr", { ...payload, movie: { ...payload.movie, tmdbId: 329865, title: "Arrival" } })
      expect((yield* (yield* Activities).snapshot).activities.size).toBe(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie added now, searched for: its Download starts in Searching", () =>
    Effect.gen(function*() {
      const arrived = { json: [{ ...arrival(), id: 500, monitored: true, hasFile: false, isAvailable: true }] }
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": arrived }) })
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now" } })
      const payload = fixture("radarr/movie-added.json") as { readonly movie: object }
      yield* home.webhook("radarr", { ...payload, movie: { ...payload.movie, tmdbId: 329865, title: "Arrival" } })
      expect((yield* (yield* Activities).snapshot).activities.size).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("more seasons of a series Sonarr has: monitored and searched for, nothing added again", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/series/lookup": { json: [{ ...severance(), id: 3 }] },
          "sonarr POST /api/v3/seasonpass": { json: {} },
          "sonarr POST /api/v3/command": { status: 201, json: {} }
        })
      })
      expect(yield* api.add({ payload: { kind: "series", tmdbId: 95396, mode: "now", seasons: [2] } })).toEqual({
        id: "series:3"
      })
      expect(writes(home).map((call) => call.path)).toEqual(["/api/v3/seasonpass", "/api/v3/command"])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.map((entry) => entry.text)).toContainEqual("Monitored Severance (season 2) from iPhone de Julie")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series not monitored, nothing searched: its fix let go too", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.add({ payload: { kind: "series", tmdbId: 95396, mode: "later" } })).toEqual({ id: "series:9" })
      expect(writes(home)).toMatchObject([{
        path: "/api/v3/series",
        body: { monitored: false, addOptions: { monitor: "none" } }
      }])
      expect(home.documents.has("fixes/dismissed/unmonitored-series-9")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series known only by its TMDB id (For you, a person's page): looked up in Sonarr by it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.add({ payload: { kind: "series", tmdbId: 95396, mode: "later" } })
      expect(home.calls.map((call) => call.path)).toContain("/api/v3/series/lookup?term=tmdb%3A95396")
      expect(writes(home)).toMatchObject([{ path: "/api/v3/series", body: { tvdbId: 371980 } }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("with the profile and folder chosen, when Radarr lists them", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.add({
        payload: {
          kind: "movie",
          tmdbId: 329865,
          mode: "now",
          qualityProfileId: 5,
          rootFolderPath: "/downloads/movies"
        }
      })
      expect(writes(home)).toMatchObject([{ body: { qualityProfileId: 5, rootFolderPath: "/downloads/movies" } }])
      const gone = yield* Effect.flip(
        api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now", qualityProfileId: 9 } })
      )
      expect(gone).toMatchObject({ _tag: "LibraryFailed", message: "Radarr no longer has that quality profile" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("refuses before writing: a movie's next seasons, a title already there, no root folder", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/series/lookup": { json: [{ ...severance(), id: 3 }] },
          "radarr GET /api/v3/rootfolder": { json: [] }
        })
      })
      const movieSeasons = yield* Effect.flip(
        api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "nextSeasons" } })
      )
      expect(movieSeasons).toMatchObject({ _tag: "LibraryFailed", message: "A movie has no seasons" })
      const there = yield* Effect.flip(api.add({ payload: { kind: "series", tvdbId: 371980, mode: "later" } }))
      expect(there).toMatchObject({ _tag: "LibraryFailed", message: "Sonarr already has it" })
      const noServer = yield* Effect.flip(api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } }))
      expect(noServer).toMatchObject({ _tag: "LibraryFailed", message: "Radarr has no quality profile or root folder" })
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title TMDB, Radarr or Sonarr doesn't know: not found", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/movie/lookup/tmdb": { status: 404 },
          "sonarr GET /api/v3/series/lookup": { json: [] }
        })
      })
      // Radarr's lookup answers 404 for a TMDB id it doesn't know, Sonarr's an empty list.
      expect((yield* Effect.flip(api.add({ payload: { kind: "movie", tmdbId: 1, mode: "later" } })))._tag).toBe(
        "NotFound"
      )
      expect((yield* Effect.flip(api.add({ payload: { kind: "series", tvdbId: 1, mode: "later" } })))._tag).toBe(
        "NotFound"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("Sonarr silent: said", () =>
    Effect.gen(function*() {
      const silent = yield* phoneOn({
        answer: answering({ "sonarr GET /api/v3/qualityprofile": () => ({ failed: "unreachable" }) })
      })
      expect(yield* Effect.flip(silent.api.add({ payload: { kind: "series", tvdbId: 371980, mode: "later" } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Sonarr didn't answer" })
      const refused = yield* Effect.flip(
        silent.api.add({ payload: { kind: "series", tvdbId: 371980, mode: "later" } })
      )
      expect(inLanguage(refused.message, "fr")).toBe("Sonarr n'a pas répondu")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr refusing the movie: in its words", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "radarr POST /api/v3/movie": {
            status: 400,
            json: [{ propertyName: "Path", errorMessage: "Path is already configured for an existing movie" }]
          }
        })
      })
      const refused = yield* Effect.flip(api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } }))
      expect(refused._tag).toBe("LibraryFailed")
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-500")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Seerr: added all the same; without Sonarr, a series: not found", () =>
    Effect.gen(function*() {
      const withoutSeerr = yield* phoneOn({ services: ["radarr"], answer: answering() })
      expect(yield* withoutSeerr.api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now" } })).toEqual({
        id: "movie:500"
      })
      expect(withoutSeerr.home.calls.filter((call) => call.service === "seerr")).toEqual([])
      const { api } = yield* phoneOn({ services: ["radarr", "seerr"], answer: answering() })
      expect((yield* Effect.flip(api.add({ payload: { kind: "series", tvdbId: 371980, mode: "later" } })))._tag).toBe(
        "NotFound"
      )
    }).pipe(Effect.provide(TestApp)))
})

describe("GET /api/library/add-choices", () => {
  it.effect("a series: Sonarr's profiles and folders, the last series' chosen, its seasons as Sonarr lists them", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      expect(yield* api.addChoices({ query: { kind: "series", tvdbId: 371980 } })).toEqual({
        profiles: [{ id: 1, name: "Any" }, { id: 4, name: "HD-1080p" }, { id: 5, name: "Ultra-HD" }],
        folders: ["/downloads/shows"],
        qualityProfileId: 4,
        rootFolderPath: "/downloads/shows",
        seasons: [{ number: 1, state: "requestable" }, { number: 2, state: "requestable" }],
        interactiveSearch: true,
        monitor: true,
        seriesType: "standard",
        tags: [],
        tagIds: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the service's tags by label, those of the title last added chosen", () =>
    Effect.gen(function*() {
      const movies = fixture("radarr/movies.json") as ReadonlyArray<{ readonly added: string }>
      const newest = [...movies].sort((left, right) => right.added.localeCompare(left.added))[0]
      const { api } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/tag": { json: [{ id: 2, label: "kids" }, { id: 1, label: "fr" }] },
          // One of its tags is gone from Radarr: not offered.
          "radarr GET /api/v3/movie": {
            json: movies.map((movie) => movie === newest ? { ...movie, tags: [2, 7] } : movie)
          }
        })
      })
      expect(yield* api.addChoices({ query: { kind: "movie", tmdbId: 329865 } })).toMatchObject({
        tags: [{ id: 1, label: "fr" }, { id: 2, label: "kids" }],
        tagIds: [2]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("its tags not listed: none offered, and a title added then keeps those of the title last added", () =>
    Effect.gen(function*() {
      const movies = fixture("radarr/movies.json") as ReadonlyArray<object>
      const { api, home } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/tag": { failed: "timed out" },
          "radarr GET /api/v3/movie": { json: movies.map((movie) => ({ ...movie, tags: [2] })) }
        })
      })
      const choices = yield* api.addChoices({ query: { kind: "movie", tmdbId: 329865 } })
      expect(choices).not.toHaveProperty("tags")
      expect(choices).not.toHaveProperty("tagIds")
      // As the app then sends it: no tags named.
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "now" } })
      expect(writes(home)[0]).toMatchObject({ path: "/api/v3/movie", body: { tags: [2] } })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie: Radarr's, no seasons and no lookup; nothing added yet: the first ones", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/movie": { json: [] } }) })
      expect(yield* api.addChoices({ query: { kind: "movie", tmdbId: 329865 } })).toMatchObject({
        qualityProfileId: 1,
        rootFolderPath: "/downloads/movies",
        seasons: []
      })
      expect(yield* api.addChoices({ query: { kind: "movie", tmdbId: 329865 } })).not.toHaveProperty("seriesType")
      expect(home.calls.map((call) => call.path).some((path) => path.includes("lookup"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no Sonarr, or a series without an id: not found", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["radarr"], answer: answering() })
      expect((yield* Effect.flip(api.addChoices({ query: { kind: "series", tvdbId: 371980 } })))._tag).toBe("NotFound")
      const sonarr = yield* phoneOn({ answer: answering() })
      expect((yield* Effect.flip(sonarr.api.addChoices({ query: { kind: "series" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/monitor", () => {
  it.effect("a movie added not monitored: monitored and searched for, as To fix's Monitor", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } })
      yield* api.monitor({ params: { id: "movie:500" } })
      expect(writes(home).slice(1)).toEqual([
        {
          service: "radarr",
          method: "PUT",
          path: "/api/v3/movie/editor",
          body: { movieIds: [500], monitored: true }
        },
        { service: "radarr", method: "POST", path: "/api/v3/command", body: { name: "MoviesSearch", movieIds: [500] } }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series added not monitored: every season with aired episodes missing, monitored and searched for", () =>
    Effect.gen(function*() {
      const shows = fixture("sonarr/series.json") as Array<Record<string, unknown>>
      const theBear = {
        ...shows.find((show) => show.id === 7),
        monitored: false,
        seasons: [
          { seasonNumber: 1, monitored: false, statistics: { episodeFileCount: 0, totalEpisodeCount: 1 } },
          { seasonNumber: 2, monitored: false, statistics: { episodeFileCount: 0, totalEpisodeCount: 1 } }
        ]
      }
      const episode = (id: number, seasonNumber: number) => ({
        id,
        seriesId: 7,
        seasonNumber,
        episodeNumber: 1,
        hasFile: false,
        airDateUtc: `202${seasonNumber + 1}-06-23T04:00:00Z`
      })
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/series": { json: [theBear] },
          "sonarr GET /api/v3/episode": { json: [episode(701, 1), episode(801, 2)] },
          "sonarr GET /api/v3/queue": "sonarr/queue.json",
          "sonarr GET /api/v3/wanted/missing": { json: { records: [] } },
          "sonarr GET /api/v3/history/since": { json: [] },
          "sonarr POST /api/v3/seasonpass": { json: {} },
          "sonarr POST /api/v3/command": { status: 201, json: {} }
        })
      })
      yield* api.monitor({ params: { id: "series:7" } })
      expect(writes(home)).toEqual([
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/seasonpass",
          body: {
            series: [{
              id: 7,
              monitored: true,
              seasons: [{ seasonNumber: 1, monitored: true }, { seasonNumber: 2, monitored: true }]
            }]
          }
        },
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/command",
          body: { name: "SeasonSearch", seriesId: 7, seasonNumber: 1 }
        },
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/command",
          body: { name: "SeasonSearch", seriesId: 7, seasonNumber: 2 }
        }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie already monitored: nothing to monitor; no such title, its season, or an episode: not found", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect((yield* Effect.flip(api.monitor({ params: { id: "movie:48" } })))._tag).toBe("NothingToSearch")
      expect((yield* Effect.flip(api.monitor({ params: { id: "movie:999" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.monitor({ params: { id: "series:999:s1" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.monitor({ params: { id: "series:7:s1:e1" } })))._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("PUT /api/library/:id/monitor, the Title page's Monitor switch", () => {
  it.effect("a movie turned off: Radarr stops monitoring it, nothing searched, its Not monitored fix let go", () =>
    Effect.gen(function*() {
      // Radarr's library says Runner as its editor last left it.
      const runner = { monitored: true }
      const { api, home } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/movie": () => ({
            json: (fixture("radarr/movies.json") as Array<Record<string, unknown>>).map((movie) =>
              movie["id"] === 48 ? { ...movie, monitored: runner.monitored } : movie
            )
          }),
          "radarr PUT /api/v3/movie/editor": () => {
            runner.monitored = false
            return { json: {} }
          }
        })
      })
      expect(yield* api.title({ params: { id: "movie:48" } })).toMatchObject({ monitored: true })
      yield* api.setMonitored({ params: { id: "movie:48" }, payload: { monitored: false } })
      expect(writes(home)).toEqual([
        { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [48], monitored: false } }
      ])
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-48")).toBe(true)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "radarr",
        kind: "library.monitor",
        text: "Stopped monitoring: Runner"
      })
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe("Plus surveillé\u00a0: Runner")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie added for later turned on: monitored, nothing searched, no fix let go", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } })
      expect(yield* api.title({ params: { id: "movie:500" } })).toMatchObject({ monitored: false })
      home.documents.delete("fixes/dismissed/unmonitored-movie-500")
      yield* api.setMonitored({ params: { id: "movie:500" }, payload: { monitored: true } })
      expect(writes(home).slice(1)).toEqual([
        { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [500], monitored: true } }
      ])
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-500")).toBe(false)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ kind: "library.monitor", text: "Monitored: Arrival" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series: Sonarr's own monitoring of it, off then on, its seasons left as they are", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
          "sonarr GET /api/v3/episodefile": { json: [] },
          "sonarr PUT /api/v3/series/editor": { json: {} }
        })
      })
      expect(yield* api.title({ params: { id: "series:3" } })).toMatchObject({ monitored: true })
      yield* api.setMonitored({ params: { id: "series:3" }, payload: { monitored: false } })
      yield* api.setMonitored({ params: { id: "series:3" }, payload: { monitored: true } })
      expect(writes(home)).toEqual([
        { service: "sonarr", method: "PUT", path: "/api/v3/series/editor", body: { seriesIds: [3], monitored: false } },
        { service: "sonarr", method: "PUT", path: "/api/v3/series/editor", body: { seriesIds: [3], monitored: true } }
      ])
      expect(home.documents.has("fixes/dismissed/unmonitored-series-3")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series' next seasons: Sonarr's monitoring of its seasons to come, off then on, the series as it is", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
          "sonarr GET /api/v3/episodefile": { json: [] },
          "sonarr PUT /api/v3/series/editor": { json: {} }
        })
      })
      expect(yield* api.title({ params: { id: "series:3" } })).toMatchObject({ nextSeasons: true })
      yield* api.setNextSeasons({ params: { id: "series:3" }, payload: { monitored: false } })
      yield* api.setNextSeasons({ params: { id: "series:3" }, payload: { monitored: true } })
      const editor = (monitorNewItems: string) => ({
        service: "sonarr",
        method: "PUT",
        path: "/api/v3/series/editor",
        body: { seriesIds: [3], monitorNewItems }
      })
      expect(writes(home)).toEqual([editor("none"), editor("all")])
      expect([...home.documents.keys()].filter((key) => key.startsWith("fixes/dismissed/"))).toEqual([])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.slice(-2)).toMatchObject([
        { source: "sonarr", kind: "library.monitor", text: "Next seasons no longer monitored: Severance" },
        { source: "sonarr", kind: "library.monitor", text: "Next seasons monitored: Severance" }
      ])
      expect(entries.slice(-2).map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Prochaines saisons désormais non surveillées\u00a0: Severance",
        "Prochaines saisons surveillées\u00a0: Severance"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series Sonarr follows no further, or that doesn't say: its next seasons are off", () =>
    Effect.gen(function*() {
      const series = fixture("sonarr/series.json") as ReadonlyArray<{ readonly monitorNewItems?: string }>
      for (const monitorNewItems of ["none", undefined]) {
        const { api } = yield* phoneOn({
          answer: answering({
            "sonarr GET /api/v3/series": { json: series.map((one) => ({ ...one, monitorNewItems })) },
            "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
            "sonarr GET /api/v3/episodefile": { json: [] }
          })
        })
        expect(yield* api.title({ params: { id: "series:3" } })).toMatchObject({ nextSeasons: false })
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("next seasons are a series': a movie, a season, an episode or no such series is not found, nothing asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* api.title({ params: { id: "movie:48" } })).not.toHaveProperty("nextSeasons")
      for (const id of ["movie:48", "series:3:s2", "series:3:s2:e2", "series:999", "nothing"]) {
        const exit = yield* Effect.exit(api.setNextSeasons({ params: { id }, payload: { monitored: false } }))
        expect(exit._tag, id).toBe("Failure")
      }
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season: Sonarr's monitoring of it, then of each of its episodes; the series and its fix left as they are", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
          "sonarr POST /api/v3/seasonpass": { json: {} },
          "sonarr PUT /api/v3/episode/monitor": { status: 202, json: [] }
        })
      })
      yield* api.setMonitored({ params: { id: "series:3:s2" }, payload: { monitored: false } })
      yield* api.setMonitored({ params: { id: "series:3:s2" }, payload: { monitored: true } })
      const pass = (monitored: boolean) => ({
        service: "sonarr",
        method: "POST",
        path: "/api/v3/seasonpass",
        body: { series: [{ id: 3, seasons: [{ seasonNumber: 2, monitored }] }] }
      })
      // Sonarr's season pass alone leaves the episodes as they were: they are sent too.
      const episodes = (monitored: boolean) => ({
        service: "sonarr",
        method: "PUT",
        path: "/api/v3/episode/monitor",
        body: { episodeIds: [3003, 3004, 3005], monitored }
      })
      expect(writes(home)).toEqual([pass(false), episodes(false), pass(true), episodes(true)])
      expect([...home.documents.keys()].filter((key) => key.startsWith("fixes/dismissed/"))).toEqual([])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.slice(-2)).toMatchObject([
        { source: "sonarr", kind: "library.monitor", text: "Stopped monitoring: Severance · Season 2" },
        { source: "sonarr", kind: "library.monitor", text: "Monitored: Severance · Season 2" }
      ])
      expect(entries.slice(-2).map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Plus surveillé\u00a0: Severance · Saison 2",
        "Surveillé\u00a0: Severance · Saison 2"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an episode: Sonarr's monitoring of it alone, by Sonarr's id of it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
          "sonarr PUT /api/v3/episode/monitor": { status: 202, json: [] }
        })
      })
      yield* api.setMonitored({ params: { id: "series:3:s2:e2" }, payload: { monitored: false } })
      expect(writes(home)).toEqual([
        {
          service: "sonarr",
          method: "PUT",
          path: "/api/v3/episode/monitor",
          body: { episodeIds: [3004], monitored: false }
        }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ kind: "library.monitor", text: "Stopped monitoring: Severance · S02E02" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("no such title, season or episode: not found, nothing asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({ "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json" })
      })
      for (const id of ["movie:999", "series:999", "series:3:s9", "series:3:s2:e9", "nothing"]) {
        expect((yield* Effect.flip(api.setMonitored({ params: { id }, payload: { monitored: false } })))._tag)
          .toBe("NotFound")
      }
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr refusing says why, and no fix is let go", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "radarr PUT /api/v3/movie/editor": { status: 500, json: { message: "Database is locked" } }
        })
      })
      expect(yield* Effect.flip(api.setMonitored({ params: { id: "movie:48" }, payload: { monitored: false } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Database is locked" })
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-48")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: said so", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* home.disconnect
      expect((yield* Effect.flip(api.setMonitored({ params: { id: "movie:48" }, payload: { monitored: false } })))._tag)
        .toBe("HomeOffline")
    }).pipe(Effect.provide(TestApp)))
})

describe("a fix let go ahead", () => {
  it.effect("isn't forgotten by a working out that began before it, only by the next", () =>
    Effect.gen(function*() {
      const { fixes, home } = yield* phoneOn({ answer: answering() })
      yield* fixes.list({ query: {} })
      yield* TestClock.adjust("1 second")
      home.documents.set("fixes/dismissed/unmonitored-movie-77", { at: now + 1000 })
      // Served from the working out of a second ago, which couldn't have seen the title yet.
      yield* fixes.list({ query: {} })
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-77")).toBe(true)
      yield* TestClock.adjust("3 minutes")
      yield* fixes.list({ query: {} })
      expect(home.documents.has("fixes/dismissed/unmonitored-movie-77")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title added: For you is worked out again for its next reader, not before, and leaves it out", () =>
    Effect.gen(function*() {
      const { api, home, requests } = yield* phoneOn({
        answer: answering({
          "seerr GET /api/v1/movie/1084199/recommendations": "seerr/movie-runner-recommendations.json"
        })
      })
      const ideas = Effect.map(
        requests.suggestions({ query: {} }),
        (list) => list.items.map((idea) => idea.title.tmdbId)
      )
      expect(yield* ideas).toContain(329865)
      const recommendations = () => home.calls.filter((call) => call.path.includes("/recommendations")).length
      const asked = recommendations()
      yield* api.add({ payload: { kind: "movie", tmdbId: 329865, mode: "later" } })
      yield* settle
      // Nobody reads For you: Seerr is asked nothing for it.
      expect(asked).toBeGreaterThan(0)
      expect(recommendations()).toBe(asked)
      expect(yield* ideas).not.toContain(329865)
      expect(recommendations()).toBeGreaterThan(asked)
    }).pipe(Effect.provide(TestApp)))
})
