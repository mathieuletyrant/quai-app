import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, type EditChoices, inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import { editMovie } from "@quai/domain/integrations/radarr.ts"
import { editSeries } from "@quai/domain/integrations/sonarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { editChoices, editedText, editPlan } from "@quai/domain/library/EditTitle.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const profiles = [{ id: 1, name: "Any" }, { id: 4, name: "HD-1080p" }, { id: 5, name: "Ultra-HD" }]
const tags = [{ id: 2, label: "kids" }, { id: 1, label: "fr" }]
/** As Edit lists them: by label. */
const byLabel = [{ id: 1, label: "fr" }, { id: 2, label: "kids" }]
const movieFolders = { json: [{ path: "/downloads/movies" }, { path: "/downloads/4k" }] }
const seriesFolders = { json: [{ path: "/downloads/shows" }, { path: "/downloads/anime" }] }

const routes = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/moviefile": "radarr/moviefile.json",
  "radarr GET /api/v3/qualityprofile": "radarr/qualityprofile.json",
  "radarr GET /api/v3/rootfolder": movieFolders,
  "radarr GET /api/v3/tag": { json: tags },
  "radarr PUT /api/v3/movie/editor": { status: 202, json: [] },
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
  "sonarr GET /api/v3/episodefile": "sonarr/episodefile-severance.json",
  "sonarr GET /api/v3/qualityprofile": "sonarr/qualityprofile.json",
  "sonarr GET /api/v3/rootfolder": seriesFolders,
  "sonarr GET /api/v3/tag": { json: tags },
  "sonarr PUT /api/v3/series/editor": { status: 202, json: [] }
}
const answering = (overrides: Readonly<Record<string, Recording>> = {}) => recordedHome(routes, overrides)

/** Connects a fake home, pairs an iPhone, and returns its signed-in library client. */
const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["library", "journal"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.library, journal: api.journal }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => ({
    service: call.service,
    path: call.path,
    body: call.body
  }))

describe("what Edit offers for a title", () => {
  const dune = { title: "Dune", qualityProfileId: 4, rootFolderPath: "/downloads/movies/", tags: [2, 7, 2] }
  const offered = (folders: ReadonlyArray<string>) => ({ profiles, folders, tags })

  it("its service's profiles, folders and tags, its own among them: its folder as listed, its tags still there", () => {
    expect(editChoices(dune, offered(["/downloads/movies", "/downloads/4k"]))).toEqual({
      profiles,
      folders: ["/downloads/movies", "/downloads/4k"],
      qualityProfileId: 4,
      rootFolderPath: "/downloads/movies",
      tags: byLabel,
      tagIds: [2]
    })
  })

  it("a profile gone, a folder that is no root folder, no profile or folder at all: none of its own", () => {
    expect(editChoices({ ...dune, qualityProfileId: 9, rootFolderPath: "/elsewhere" }, offered(["/downloads/4k"])))
      .toEqual({ profiles, folders: ["/downloads/4k"], tags: byLabel, tagIds: [2] })
    expect(editChoices({ title: "Dune" }, { profiles: [], folders: [], tags: [] }))
      .toEqual({ profiles: [], folders: [], tags: [], tagIds: [] })
  })

  it("a series' type, when it is one of Sonarr's three", () => {
    expect(editChoices({ ...dune, seriesType: "anime" }, offered([])).seriesType).toBe("anime")
    expect(editChoices({ ...dune, seriesType: "mini" }, offered([]))).not.toHaveProperty("seriesType")
  })
})

describe("what an edit changes", () => {
  const has: EditChoices = {
    profiles,
    folders: ["/downloads/shows", "/downloads/anime"],
    qualityProfileId: 4,
    rootFolderPath: "/downloads/shows",
    seriesType: "standard",
    tags: byLabel,
    tagIds: [1]
  }

  it("only what differs from what the title has, a folder as its service lists it", () => {
    const asked = { qualityProfileId: 5, rootFolderPath: "/downloads/anime/", seriesType: "anime" } as const
    const plan = editPlan(asked, has, "series", "Sonarr")
    expect(plan).toMatchObject({
      changes: { qualityProfileId: 5, rootFolderPath: "/downloads/anime", seriesType: "anime" },
      said: ["quality profile Ultra-HD", "moved to /downloads/anime", "series type anime"]
    })
    expect(typeof plan === "string" ? plan : editedText("Frieren", plan))
      .toEqual("Edited Frieren: quality profile Ultra-HD, moved to /downloads/anime, series type anime")
    expect(editPlan({ ...asked, qualityProfileId: 4, rootFolderPath: "/downloads/shows/" }, has, "series", "Sonarr"))
      .toMatchObject({ changes: { seriesType: "anime" }, said: ["series type anime"] })
  })

  it("all of it already so, or nothing asked: nothing to change", () => {
    const same = { qualityProfileId: 4, rootFolderPath: "/downloads/shows", seriesType: "standard" } as const
    expect(editPlan(same, has, "series", "Sonarr")).toMatchObject({ changes: {}, said: [] })
    expect(editPlan({}, has, "series", "Sonarr")).toMatchObject({ changes: {}, said: [] })
  })

  it("a title in no listed folder, with no listed profile: what is asked is a change", () => {
    const lost = { profiles, folders: has.folders, tags: [], tagIds: [] }
    expect(editPlan({ qualityProfileId: 4, rootFolderPath: "/downloads/shows" }, lost, "series", "Sonarr"))
      .toMatchObject({ changes: { qualityProfileId: 4, rootFolderPath: "/downloads/shows" } })
  })

  it("its tags: all it keeps, each once; the same ones in any order, nothing to change; none, no tags", () => {
    expect(editPlan({ tags: [2, 1, 2] }, has, "series", "Sonarr"))
      .toMatchObject({ changes: { tags: [1, 2] }, said: ["tags fr, kids"] })
    expect(editPlan({ tags: [2] }, has, "series", "Sonarr")).toMatchObject({
      changes: { tags: [2] },
      said: ["tags kids"]
    })
    expect(editPlan({ tags: [] }, has, "series", "Sonarr")).toMatchObject({
      changes: { tags: [] },
      said: ["no tags"],
      metadata: [{ label: "Tags", value: "No tags" }]
    })
    expect(editPlan({ tags: [1] }, has, "series", "Sonarr")).toMatchObject({ changes: {}, said: [] })
    expect(editPlan({ tags: [2, 1] }, { ...has, tagIds: [1, 2] }, "series", "Sonarr")).toMatchObject({
      changes: {},
      said: []
    })
    expect(editPlan({ tags: [1, 9] }, has, "series", "Sonarr")).toEqual("Sonarr no longer has that tag")
  })

  it("a profile or a folder its service doesn't list, a movie's series type: refused in words", () => {
    expect(editPlan({ qualityProfileId: 9 }, has, "series", "Sonarr")).toEqual(
      "Sonarr no longer has that quality profile"
    )
    expect(editPlan({ rootFolderPath: "/gone" }, has, "series", "Sonarr")).toEqual("Sonarr no longer has that folder")
    expect(editPlan({ seriesType: "anime" }, has, "movie", "Radarr")).toEqual("A movie has no series type")
    // One refusal refuses all of it.
    expect(editPlan({ qualityProfileId: 5, rootFolderPath: "/gone" }, has, "series", "Sonarr"))
      .toEqual("Sonarr no longer has that folder")
  })

  it("what it says in French: each change, its labels, the journal's line and the refusals", () => {
    const asked = { qualityProfileId: 5, rootFolderPath: "/downloads/anime/", seriesType: "anime", tags: [] } as const
    const plan = editPlan(asked, has, "series", "Sonarr")
    if (typeof plan === "string") throw new Error(plan)
    expect(inLanguageDeep(plan, "fr")).toMatchObject({
      said: ["profil de qualité Ultra-HD", "déplacé vers /downloads/anime", "type de série anime", "aucun tag"],
      metadata: [
        { label: "Profil", value: "Ultra-HD" },
        { label: "Dossier", value: "/downloads/anime" },
        { label: "Type", value: "anime" },
        { label: "Tags", value: "Aucun tag" }
      ]
    })
    expect(inLanguage(editedText("Frieren", plan), "fr")).toBe(
      "Modifié\u00a0: Frieren (profil de qualité Ultra-HD, déplacé vers /downloads/anime, type de série anime, aucun tag)"
    )
    const refused = (edit: Parameters<typeof editPlan>[0], kind: "movie" | "series") =>
      inLanguageDeep(editPlan(edit, has, kind, "Sonarr"), "fr")
    expect(refused({ qualityProfileId: 9 }, "series")).toBe("Sonarr n'a plus ce profil de qualité")
    expect(refused({ rootFolderPath: "/gone" }, "series")).toBe("Sonarr n'a plus ce dossier")
    expect(refused({ tags: [1, 9] }, "series")).toBe("Sonarr n'a plus ce tag")
    expect(refused({ seriesType: "anime" }, "movie")).toBe("Un film n'a pas de type de série")
  })
})

describe("what Radarr and Sonarr are sent", () => {
  it("their editor, for the one title: its files moved only with a new root folder", () => {
    expect(editMovie(12, { qualityProfileId: 5 }).body).toEqual({ movieIds: [12], qualityProfileId: 5 })
    expect(editMovie(12, { rootFolderPath: "/downloads/4k" })).toEqual({
      service: "radarr",
      method: "PUT",
      path: "/api/v3/movie/editor",
      body: { movieIds: [12], rootFolderPath: "/downloads/4k", moveFiles: true }
    })
    expect(editSeries(3, { seriesType: "daily" }).body).toEqual({ seriesIds: [3], seriesType: "daily" })
    // Replaced, not added to those it has: so a tag can be taken off, and all of them.
    expect(editMovie(12, { tags: [1, 2] }).body).toEqual({ movieIds: [12], tags: [1, 2], applyTags: "replace" })
    expect(editSeries(3, { tags: [] }).body).toEqual({ seriesIds: [3], tags: [], applyTags: "replace" })
    expect(editSeries(3, { rootFolderPath: "/downloads/anime", seriesType: "anime" })).toEqual({
      service: "sonarr",
      method: "PUT",
      path: "/api/v3/series/editor",
      body: { seriesIds: [3], rootFolderPath: "/downloads/anime", seriesType: "anime", moveFiles: true }
    })
  })
})

describe("GET /api/library/:id, what Edit offers", () => {
  it.effect("a movie: Radarr's profiles and folders, its own; no series type", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      expect((yield* api.title({ params: { id: "movie:12" } })).edit).toEqual({
        profiles,
        folders: ["/downloads/movies", "/downloads/4k"],
        qualityProfileId: 4,
        rootFolderPath: "/downloads/movies",
        tags: byLabel,
        tagIds: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series: Sonarr's, with its type", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering() })
      expect((yield* api.title({ params: { id: "series:3" } })).edit).toEqual({
        profiles,
        folders: ["/downloads/shows", "/downloads/anime"],
        qualityProfileId: 4,
        rootFolderPath: "/downloads/shows",
        seriesType: "standard",
        tags: byLabel,
        tagIds: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("tags not listed: Edit without them", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: answering({ "radarr GET /api/v3/tag": { status: 500 } }) })
      expect((yield* api.title({ params: { id: "movie:12" } })).edit).toMatchObject({
        qualityProfileId: 4,
        tags: [],
        tagIds: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("profiles or folders not listed: the page without Edit, the rest as it is", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/qualityprofile": { status: 500 },
          "sonarr GET /api/v3/rootfolder": { failed: "timed out" }
        })
      })
      const movie = yield* api.title({ params: { id: "movie:12" } })
      expect(movie).not.toHaveProperty("edit")
      expect(movie.file).toBeDefined()
      const series = yield* api.title({ params: { id: "series:3" } })
      expect(series).not.toHaveProperty("edit")
      expect(series.seasons).not.toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("PUT /api/library/:id/edit", () => {
  it.effect("a movie's profile: Radarr's editor, only it, and a journal line", () =>
    Effect.gen(function*() {
      const { api, home, journal } = yield* phoneOn({ answer: answering() })
      yield* api.edit({ params: { id: "movie:12" }, payload: { qualityProfileId: 5 } })
      expect(writes(home)).toEqual([
        { service: "radarr", path: "/api/v3/movie/editor", body: { movieIds: [12], qualityProfileId: 5 } }
      ])
      const { entries } = yield* journal.recent({ query: {} })
      expect(entries[0]).toMatchObject({
        source: "radarr",
        kind: "library.edit",
        title: "Dune: Part Two",
        text: "Edited Dune: Part Two: quality profile Ultra-HD",
        headline: "Dune: Part Two",
        subline: "Edited",
        metadata: [{ label: "Profile", value: "Ultra-HD" }]
      })
      expect(inLanguageDeep(entries[0], "fr")).toMatchObject({
        text: "Modifié\u00a0: Dune: Part Two (profil de qualité Ultra-HD)",
        subline: "Modifié",
        metadata: [{ label: "Profil", value: "Ultra-HD" }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series' folder and type, its profile as it is: one call, its files moved", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.edit({
        params: { id: "series:3" },
        payload: { qualityProfileId: 4, rootFolderPath: "/downloads/anime", seriesType: "anime" }
      })
      expect(writes(home)).toEqual([{
        service: "sonarr",
        path: "/api/v3/series/editor",
        body: { seriesIds: [3], rootFolderPath: "/downloads/anime", seriesType: "anime", moveFiles: true }
      }])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "sonarr",
        text: "Edited Severance: moved to /downloads/anime, series type anime",
        metadata: [{ label: "Folder", value: "/downloads/anime" }, { label: "Type", value: "anime" }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("its tags: replaced by those asked; one its service doesn't list refused", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.edit({ params: { id: "movie:12" }, payload: { tags: [2, 1] } })
      expect(yield* Effect.flip(api.edit({ params: { id: "movie:12" }, payload: { tags: [9] } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Radarr no longer has that tag" })
      expect(writes(home)).toEqual([
        {
          service: "radarr",
          path: "/api/v3/movie/editor",
          body: { movieIds: [12], tags: [1, 2], applyTags: "replace" }
        }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ text: "Edited Dune: Part Two: tags fr, kids" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("all of it already so, or nothing asked: nothing written, nothing in the journal", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* api.edit({
        params: { id: "series:3" },
        payload: { qualityProfileId: 4, rootFolderPath: "/downloads/shows/", seriesType: "standard", tags: [] }
      })
      yield* api.edit({ params: { id: "movie:12" }, payload: {} })
      expect(writes(home)).toEqual([])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "library.edit")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a profile or a folder gone, a movie's series type: refused, nothing written", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      expect(yield* Effect.flip(api.edit({ params: { id: "movie:12" }, payload: { qualityProfileId: 9 } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Radarr no longer has that quality profile" })
      expect(yield* Effect.flip(api.edit({ params: { id: "series:3" }, payload: { rootFolderPath: "/gone" } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "Sonarr no longer has that folder" })
      expect(yield* Effect.flip(api.edit({ params: { id: "movie:12" }, payload: { seriesType: "anime" } })))
        .toMatchObject({ _tag: "LibraryFailed", message: "A movie has no series type" })
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no such title, a season, an episode: not found", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      for (const id of ["movie:999", "series:999", "series:3:s1", "series:3:s1:e1", "nothing"]) {
        expect((yield* Effect.flip(api.edit({ params: { id }, payload: { qualityProfileId: 5 } })))._tag)
          .toBe("NotFound")
      }
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the list of what is asked not read: said in words, nothing written; the other lists aren't needed", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: answering({
          "radarr GET /api/v3/qualityprofile": { failed: "timed out" },
          "radarr GET /api/v3/tag": { status: 500 }
        })
      })
      const edit = (payload: { readonly qualityProfileId?: number; readonly tags?: ReadonlyArray<number> }) =>
        Effect.flip(api.edit({ params: { id: "movie:12" }, payload }))
      expect(yield* edit({ qualityProfileId: 5 })).toMatchObject({
        _tag: "LibraryFailed",
        message: "Radarr didn't answer"
      })
      // Never "no longer has that tag": Radarr didn't say.
      expect(yield* edit({ tags: [1] })).toMatchObject({ _tag: "LibraryFailed", message: "Radarr didn't answer" })
      expect(writes(home)).toEqual([])
      // Its folders answer: a new folder is written, profiles and tags silent or not.
      yield* api.edit({ params: { id: "movie:12" }, payload: { rootFolderPath: "/downloads/4k" } })
      expect(writes(home)).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the lists the edit asks for are read: the root folders for a new folder alone", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      const read = () => home.calls.filter((call) => call.method === "GET").map((call) => call.path)
      yield* api.edit({ params: { id: "series:3" }, payload: { tags: [1], seriesType: "anime" } })
      expect(read()).toContain("/api/v3/tag")
      expect(read()).not.toContain("/api/v3/rootfolder")
      expect(read()).not.toContain("/api/v3/qualityprofile")
      yield* api.edit({ params: { id: "series:3" }, payload: { rootFolderPath: "/downloads/anime" } })
      expect(read()).toContain("/api/v3/rootfolder")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr refusing: in its words, and the journal says it failed", () =>
    Effect.gen(function*() {
      const { api, journal } = yield* phoneOn({
        answer: answering({
          "radarr PUT /api/v3/movie/editor": { status: 500, json: { message: "Database is locked" } }
        })
      })
      const error = yield* Effect.flip(api.edit({ params: { id: "movie:12" }, payload: { qualityProfileId: 5 } }))
      expect(error).toMatchObject({ _tag: "LibraryFailed", message: expect.stringContaining("Database is locked") })
      const { entries } = yield* journal.recent({ query: {} })
      expect(entries[0]).toMatchObject({
        kind: "library.edit.failed",
        level: "warn",
        title: "Dune: Part Two",
        text: expect.stringContaining("Database is locked")
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: said so", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: answering() })
      yield* home.disconnect
      expect((yield* Effect.flip(api.edit({ params: { id: "movie:12" }, payload: { qualityProfileId: 5 } })))._tag)
        .toBe("HomeOffline")
    }).pipe(Effect.provide(TestApp)))
})
