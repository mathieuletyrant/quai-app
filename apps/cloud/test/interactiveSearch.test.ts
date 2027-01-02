import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { FoundReleases, offered } from "@quai/domain/releases/InteractiveSearch.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const today = Date.parse("2026-12-09T12:00:00Z")

/** Severance's second season, as `sonarr/release.json` names its episodes: the first eight on disk, the last two missing. */
const episode = (number: number, changes: Readonly<Record<string, unknown>> = {}) => ({
  id: 300 + number,
  seriesId: 3,
  seasonNumber: 2,
  episodeNumber: number,
  title: `Episode ${number}`,
  airDateUtc: "2026-11-20T02:00:00Z",
  hasFile: number <= 8,
  monitored: true,
  ...changes
})
const numbers = Array.from({ length: 10 }, (_, index) => index + 1)
const season = (changes: (number: number) => Readonly<Record<string, unknown>> = () => ({})) => ({
  json: numbers.map((number) => episode(number, changes(number)))
})

const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/queue": "radarr/queue.json",
  "radarr GET /api/v3/release": "radarr/release.json",
  "radarr GET /api/v3/wanted/missing": "radarr/wanted-missing.json",
  "radarr GET /api/v3/history/since": "radarr/history-since.json",
  "radarr POST /api/v3/release": { json: {} },
  "radarr PUT /api/v3/movie/editor": { json: [] },
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/episode": season(),
  "sonarr GET /api/v3/episodefile": { json: [] },
  "sonarr GET /api/v3/queue": "sonarr/queue.json",
  "sonarr GET /api/v3/release": "sonarr/release.json",
  "sonarr GET /api/v3/wanted/missing": "sonarr/wanted-missing.json",
  "sonarr GET /api/v3/history/since": "sonarr/history-since.json",
  "sonarr POST /api/v3/release": { json: {} },
  "sonarr POST /api/v3/command": { json: {} }
}

/** An iPhone paired with a fake home, and its clients. */
const phone = (overrides: Readonly<Record<string, Recording>> = {}, reads: string = appReads.titleFiles) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(today)
    const home = yield* makeFakeHome({ answer: recordedHome(routes, overrides) })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const { fixes, library } = yield* HttpApiTest.groups(QuaiApi, ["library", "fixes"]).pipe(
      Effect.provide(
        HttpApiMiddleware.layerClient(
          DeviceAuth,
          ({ request, next }) =>
            next(HttpClientRequest.setHeader(HttpClientRequest.bearerToken(request, token), appReadsHeader, reads))
        )
      )
    )
    return { home, library, fixes }
  })

const searched = (home: FakeHome) =>
  home.calls.filter((call) => call.method === "GET" && call.path.startsWith("/api/v3/release")).map((call) => call.path)
const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map(({ body, path, service }) => ({ service, path, body }))

/** Radarr's movies, none of them monitored. */
const notMonitored = {
  json: (fixture("radarr/movies.json") as ReadonlyArray<object>).map((movie) => ({ ...movie, monitored: false }))
}

/** The ninth episode's release, as Radarr or Sonarr is asked to grab it. */
const grabbed = { guid: "https://eztv.example/2", indexerId: 2 }
const e09 = "Severance.S02E09.1080p.ATVP.WEB-DL.DDP5.1.H.264-NTb"
const e09e10 = "Severance.S02E09E10.720p.ATVP.WEB-DL.DDP5.1.H.264-NTb"

/** That release as the app picks it: found by an interactive search first. */
const pickE09 = (library: Effect.Success<ReturnType<typeof phone>>["library"]) =>
  Effect.map(library.releases({ params: { id: "series:3:s2:e9" } }), ({ items }) => {
    const { guid, indexerId } = items.find(({ title }) => title === e09)!
    return { guid, indexerId }
  })

describe("GET /api/library/:id/releases", () => {
  it.effect("a movie's: every release, accepted first, and nothing downloading", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const found = yield* library.releases({ params: { id: "movie:48" } })
      expect(found.items.map((release) => release.rejected)).toEqual([false, false, true])
      expect(found).toMatchObject({ packsLeftOut: 0, downloading: false })
      expect(searched(home)).toEqual(["/api/v3/release?movieId=48"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("in the order Radarr ranks them, the rejected last, with what it scores them on", () =>
    Effect.gen(function*() {
      const one = { indexerId: 1, qualityWeight: 1401 }
      const { library } = yield* phone({
        "radarr GET /api/v3/release": {
          json: [
            {
              ...one,
              guid: "seeded",
              title: "seeded",
              releaseWeight: 2,
              seeders: 900,
              customFormatScore: -10,
              customFormats: null
            },
            {
              ...one,
              guid: "rejected",
              title: "rejected",
              releaseWeight: 0,
              rejected: true,
              rejections: ["Too small"]
            },
            {
              ...one,
              guid: "preferred",
              title: "preferred",
              releaseWeight: 1,
              seeders: 3,
              customFormatScore: 1500,
              customFormats: [{ id: 1, name: "MULTi" }, { id: 2 }]
            }
          ]
        }
      })
      const { items } = yield* library.releases({ params: { id: "movie:48" } })
      expect(items.map((release) => release.title)).toEqual(["preferred", "seeded", "rejected"])
      expect(items[0]).toMatchObject({ customFormatScore: 1500, customFormats: ["MULTi"], qualityWeight: 1401 })
      expect(items[1]).toMatchObject({ customFormatScore: -10, customFormats: [] })
      // Not said: not made up.
      expect(items[2]).not.toHaveProperty("customFormatScore")
      expect(items[2]).not.toHaveProperty("customFormats")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a season's: a pack holding episodes on disk is left out, and counted", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const found = yield* library.releases({ params: { id: "series:3:s2" } })
      // The extras, which Sonarr matched to no episode, are neither offered nor counted.
      expect(found.items.map((release) => release.title)).toEqual([e09, e09e10])
      expect(found).toMatchObject({ packsLeftOut: 1, downloading: false })
      expect(searched(home)).toEqual(["/api/v3/release?seriesId=3&seasonNumber=2"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an episode's: those that bring it, with another missing one too", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const ninth = yield* library.releases({ params: { id: "series:3:s2:e9" } })
      expect(ninth.items.map((release) => release.title)).toEqual([e09, e09e10])
      const tenth = yield* library.releases({ params: { id: "series:3:s2:e10" } })
      expect(tenth.items.map((release) => release.title)).toEqual([e09e10])
      expect(tenth.packsLeftOut).toBe(1)
      expect(searched(home)).toEqual(["/api/v3/release?episodeId=309", "/api/v3/release?episodeId=310"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("nothing of the season on disk: the whole pack is offered", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({ "sonarr GET /api/v3/episode": season(() => ({ hasFile: false })) })
      const found = yield* library.releases({ params: { id: "series:3:s2" } })
      expect(found.items).toHaveLength(3)
      expect(found.packsLeftOut).toBe(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pack with an episode Sonarr doesn't monitor is left out and counted, even with nothing on disk", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({
        "sonarr GET /api/v3/episode": season((number) => ({ hasFile: false, monitored: number !== 4 }))
      })
      const found = yield* library.releases({ params: { id: "series:3:s2" } })
      expect(found.items.map((release) => release.title)).toEqual([e09, e09e10])
      expect(found.packsLeftOut).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("only packs left out, or nothing at all: an empty list that says which", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({ "radarr GET /api/v3/release": { json: [] } })
      expect(yield* library.releases({ params: { id: "movie:48" } })).toEqual({
        items: [],
        packsLeftOut: 0,
        downloading: false
      })
      const pack = { guid: "pack", indexerId: 2, mappedEpisodeInfo: numbers.map((number) => ({ id: 300 + number })) }
      const packs = yield* phone({ "sonarr GET /api/v3/release": { json: [pack, { ...pack, guid: "other" }] } })
      expect(yield* packs.library.releases({ params: { id: "series:3:s2" } })).toMatchObject({
        items: [],
        packsLeftOut: 2
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("already in the queue: said for that movie or those episodes only", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({
        "radarr GET /api/v3/queue": { json: { records: [{ id: 1, movieId: 48 }] } },
        "sonarr GET /api/v3/queue": { json: { records: [{ id: 2, seriesId: 3, episodeId: 310 }] } }
      })
      expect((yield* library.releases({ params: { id: "movie:48" } })).downloading).toBe(true)
      expect((yield* library.releases({ params: { id: "series:3:s2" } })).downloading).toBe(true)
      expect((yield* library.releases({ params: { id: "series:3:s2:e10" } })).downloading).toBe(true)
      // Another episode of its series downloads: not this one.
      expect((yield* library.releases({ params: { id: "series:3:s2:e9" } })).downloading).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  // Episodes 1 and 2 are one file: a download of either would replace it, one of episode 3 wouldn't.
  for (const [episodeId, downloading] of [[302, true], [303, false]] as const) {
    it.effect(`replacing a file of two episodes, ${episodeId} in the queue: downloading ${downloading}`, () =>
      Effect.gen(function*() {
        const { library } = yield* phone({
          "sonarr GET /api/v3/episode": season((number) => number <= 2 ? { episodeFileId: 77 } : {}),
          "sonarr GET /api/v3/queue": { json: { records: [{ id: 2, seriesId: 3, episodeId }] } }
        })
        expect((yield* library.releases({ params: { id: "series:3:s2:e1" } })).downloading).toBe(downloading)
      }).pipe(Effect.provide(TestApp)))
  }

  it.effect("imported, its row still in the queue: not downloading any more", () =>
    Effect.gen(function*() {
      const row = { id: 1, movieId: 48, trackedDownloadState: "imported" }
      const queue = { page: 1, pageSize: 1000, totalRecords: 1, records: [row] }
      const { library } = yield* phone({ "radarr GET /api/v3/queue": { json: queue } })
      expect((yield* library.releases({ params: { id: "movie:48" } })).downloading).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the queue silent: the releases are listed all the same, without saying what downloads", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({ "radarr GET /api/v3/queue": { status: 500 } })
      const found = yield* library.releases({ params: { id: "movie:48" } })
      expect(found.items).toHaveLength(3)
      expect(found).not.toHaveProperty("downloading")
    }).pipe(Effect.provide(TestApp)))

  it.effect("nothing to look for, or no such title: the indexers aren't asked", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({
        "sonarr GET /api/v3/episode": season((number) =>
          number === 9 ? { airDateUtc: "2027-01-31T02:00:00Z" } : number === 10 ? { monitored: false } : {}
        )
      })
      // An episode to air, not monitored; a season missing nothing.
      for (const id of ["series:3:s2:e9", "series:3:s2:e10", "series:3:s2"]) {
        expect([id, (yield* Effect.flip(library.releases({ params: { id } })))._tag]).toEqual([id, "NothingToSearch"])
      }
      for (const id of ["movie:999", "series:999:s1", "nothing"]) {
        expect([id, (yield* Effect.flip(library.releases({ params: { id } })))._tag]).toEqual([id, "NotFound"])
      }
      expect(searched(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("on disk: the releases that would replace the file, said so", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      expect(yield* library.releases({ params: { id: "movie:12" } })).toMatchObject({ replaces: true })
      // The whole season's pack holds seven other files: left out, as ever.
      expect(yield* library.releases({ params: { id: "series:3:s2:e1" } })).toMatchObject({
        items: [],
        packsLeftOut: 1,
        replaces: true
      })
      expect(searched(home)).toEqual(["/api/v3/release?movieId=12", "/api/v3/release?episodeId=301"])
      // One that misses its file replaces nothing.
      expect(yield* library.releases({ params: { id: "movie:48" } })).not.toHaveProperty("replaces")
    }).pipe(Effect.provide(TestApp)))

  it.effect("on disk and not monitored: its releases to replace it all the same", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({ "radarr GET /api/v3/movie": notMonitored })
      expect((yield* library.releases({ params: { id: "movie:12" } })).replaces).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("on disk, an app from before replacing: refused, it couldn't ask first", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({}, appReads.restart)
      for (const id of ["movie:12", "series:3:s2:e1"]) {
        expect([id, (yield* Effect.flip(library.releases({ params: { id } })))._tag]).toEqual([id, "NothingToSearch"])
      }
      expect(searched(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored: its releases all the same", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({ "radarr GET /api/v3/movie": notMonitored })
      expect((yield* library.releases({ params: { id: "movie:48" } })).items).toHaveLength(3)
      expect(searched(home)).toEqual(["/api/v3/release?movieId=48"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie Radarr doesn't see out yet: its releases all the same, Radarr may be wrong about it", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      yield* library.releases({ params: { id: "movie:51" } })
      expect(searched(home)).toEqual(["/api/v3/release?movieId=51"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a whole series isn't found: the app asks season by season", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      expect((yield* Effect.flip(library.releases({ params: { id: "series:3" } })))._tag).toBe("NotFound")
      expect(searched(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the search failing is said, in the service's words when it has some", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({
        "radarr GET /api/v3/release": { status: 400, json: { message: "All indexers are unavailable" } },
        "sonarr GET /api/v3/release": { json: { not: "a list" } }
      })
      expect(yield* Effect.flip(library.releases({ params: { id: "movie:48" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "All indexers are unavailable"
      })
      expect(yield* Effect.flip(library.releases({ params: { id: "series:3:s2" } }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Sonarr answered something Quai can't read"
      })
      const unread = yield* Effect.flip(library.releases({ params: { id: "series:3:s2" } }))
      expect(inLanguage(unread.message, "fr")).toBe("Sonarr a répondu quelque chose que Quai ne sait pas lire")
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/grab", () => {
  it.effect("a movie's, an episode's: sent to Radarr or Sonarr, in the journal", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const picked = yield* pickE09(library)
      yield* library.grab({ params: { id: "movie:48" }, payload: picked })
      yield* library.grab({ params: { id: "series:3:s2:e9" }, payload: picked })
      expect(writes(home)).toEqual([
        { service: "radarr", path: "/api/v3/release", body: grabbed },
        { service: "sonarr", path: "/api/v3/release", body: grabbed }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter(({ kind }) => kind === "library.grab")).toMatchObject([
        { source: "radarr", text: "Grabbed a release: Runner" },
        { source: "sonarr", text: "Grabbed a release: Severance · S02E09" }
      ])
      expect(entries.filter(({ kind }) => kind === "library.grab").map((entry) => inLanguage(entry.text, "fr")))
        .toEqual(["Release récupérée\u00a0: Runner", "Release récupérée\u00a0: Severance · S02E09"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored: grabbed, and left not monitored", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({ "radarr GET /api/v3/movie": notMonitored })
      const picked = yield* pickE09(library)
      yield* library.grab({ params: { id: "movie:48" }, payload: picked })
      expect(writes(home)).toEqual([{ service: "radarr", path: "/api/v3/release", body: grabbed }])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter(({ kind }) => kind.startsWith("library."))).toMatchObject([
        { kind: "library.grab", text: "Grabbed a release: Runner" }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a movie not monitored, its grab refused: said, nothing else asked", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({
        "radarr GET /api/v3/movie": notMonitored,
        "radarr POST /api/v3/release": { status: 404, json: { message: "Couldn't find requested release in cache" } }
      })
      const picked = yield* pickE09(library)
      expect(yield* Effect.flip(library.grab({ params: { id: "movie:48" }, payload: picked }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Couldn't find requested release in cache"
      })
      expect(writes(home).map(({ path }) => path)).toEqual(["/api/v3/release"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its file arrived since the search: refused, nothing grabbed over it", () =>
    Effect.gen(function*() {
      let arrived = false
      const { home, library } = yield* phone({
        "sonarr GET /api/v3/episode": () => season((number) => ({ hasFile: arrived || number <= 8 }))
      })
      const picked = yield* pickE09(library)
      arrived = true
      yield* TestClock.adjust("30 seconds")
      const error = yield* Effect.flip(library.grab({ params: { id: "series:3:s2:e9" }, payload: picked }))
      expect(error._tag).toBe("NothingToSearch")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("over a file: only when asked to replace it, and Radarr or Sonarr isn't told of it", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const picked = yield* pickE09(library)
      for (const id of ["movie:12", "series:3:s2:e1"]) {
        expect((yield* Effect.flip(library.grab({ params: { id }, payload: picked })))._tag).toBe("NothingToSearch")
      }
      expect(writes(home)).toEqual([])
      yield* library.grab({ params: { id: "movie:12" }, payload: { ...picked, replace: true } })
      yield* library.grab({ params: { id: "series:3:s2:e1" }, payload: { ...picked, replace: true } })
      expect(writes(home)).toEqual([
        { service: "radarr", path: "/api/v3/release", body: grabbed },
        { service: "sonarr", path: "/api/v3/release", body: grabbed }
      ])
      // A whole season is never replaced at once.
      const season = yield* Effect.flip(
        library.grab({ params: { id: "series:3:s1" }, payload: { ...picked, replace: true } })
      )
      expect(season._tag).toBe("NothingToSearch")
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused by Radarr: why, in its words", () =>
    Effect.gen(function*() {
      const { library } = yield* phone({
        "radarr POST /api/v3/release": { status: 404, json: { message: "Couldn't find requested release in cache" } }
      })
      const picked = yield* pickE09(library)
      expect(yield* Effect.flip(library.grab({ params: { id: "movie:48" }, payload: picked }))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Couldn't find requested release in cache"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("its No source leaves the To fix list at once", () =>
    Effect.gen(function*() {
      let grabbed = false
      const { fixes, library } = yield* phone({
        "radarr GET /api/v3/queue": () => ({ json: { records: grabbed ? [{ id: 1, movieId: 48 }] : [] } }),
        "radarr POST /api/v3/release": () => {
          grabbed = true
          return { json: {} }
        }
      })
      const picked = yield* pickE09(library)
      const ids = Effect.map(fixes.list({ query: {} }), ({ items }) => items.map((fix) => fix.id))
      expect(yield* ids).toContain("missing-movie-48")
      yield* library.grab({ params: { id: "movie:48" }, payload: picked })
      expect(yield* ids).not.toContain("missing-movie-48")
    }).pipe(Effect.provide(TestApp)))
})

describe("a release whose address carries the tracker's key", () => {
  const keyed = (key: string) => ({
    guid: `https://tracker.example/download?id=7&apikey=${key}`,
    indexerId: 1,
    title: "Runner.2026.1080p"
  })

  it.effect("the app is never sent the address, and grabs it all the same", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone({ "radarr GET /api/v3/release": { json: [keyed("secret")] } })
      const found = yield* library.releases({ params: { id: "movie:48" } })
      expect(JSON.stringify(found)).not.toMatch(/secret|tracker\.example/)
      const { guid, indexerId } = found.items[0]!
      yield* library.grab({ params: { id: "movie:48" }, payload: { guid, indexerId } })
      expect(writes(home).map(({ body }) => body)).toEqual([{ guid: keyed("secret").guid, indexerId: 1 }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its page on the site is linked without the key, from Radarr and from Sonarr", () =>
    Effect.gen(function*() {
      const infoUrl = "https://tracker.example/details.php?id=7&passkey=secret7secret7"
      const { library } = yield* phone({
        "radarr GET /api/v3/release": { json: [{ ...keyed("secret"), infoUrl, indexerFlags: ["G_Halfleech"] }] },
        "sonarr GET /api/v3/release": {
          json: [{ ...keyed("secret"), infoUrl, indexerFlags: 9, mappedEpisodeInfo: [{ id: 309 }] }]
        }
      }, `${appReads.titleFiles},${appReads.releasePage}`)
      const pageUrl = "https://tracker.example/details.php?id=7"
      const movie = yield* library.releases({ params: { id: "movie:48" } })
      const episode = yield* library.releases({ params: { id: "series:3:s2:e9" } })
      expect(movie.items).toMatchObject([{ pageUrl, freeleechPercent: 50 }])
      expect(episode.items).toMatchObject([{ pageUrl, freeleechPercent: 100, internal: true }])
      expect(JSON.stringify([movie, episode])).not.toContain("secret")
    }).pipe(Effect.provide(TestApp)))

  // Temporary (docs/temporary-code.md): `releasePage`.
  it.effect("an app from before a release's page gets none of its fields, from a title's page and from a fix", () =>
    Effect.gen(function*() {
      const release = {
        ...keyed("secret"),
        infoUrl: "https://tracker.example/torrents/7",
        indexerFlags: ["G_Freeleech", "G_Internal"],
        releaseGroup: "NTb",
        edition: "Director's Cut"
      }
      const routes = { "radarr GET /api/v3/release": { json: [release] } }
      const added = ["edition", "freeleechPercent", "internal", "pageUrl", "releaseGroup"]
      const addedTo = ({ items }: { readonly items: ReadonlyArray<object> }) =>
        added.filter((name) => name in items[0]!)
      const fields = (reads: string) =>
        Effect.gen(function*() {
          const { fixes, library } = yield* phone(routes, reads)
          const answers = [
            yield* library.releases({ params: { id: "movie:48" } }),
            yield* fixes.releases({ params: { id: "missing-movie-48" } })
          ]
          return answers.map(addedTo)
        })
      expect(yield* fields(Object.values(appReads).filter((name) => name !== appReads.releasePage).join(",")))
        .toEqual([[], []])
      expect(yield* fields(Object.values(appReads).join(","))).toEqual([added, added])
    }).pipe(Effect.provide(TestApp)))

  it.effect("from a fix too", () =>
    Effect.gen(function*() {
      const { fixes, home } = yield* phone({ "radarr GET /api/v3/release": { json: [keyed("secret")] } })
      const found = yield* fixes.releases({ params: { id: "missing-movie-48" } })
      expect(JSON.stringify(found)).not.toMatch(/secret|tracker\.example/)
      const { guid, indexerId } = found.items[0]!
      yield* fixes.grab({ params: { id: "missing-movie-48" }, payload: { guid, indexerId } })
      expect(writes(home).map(({ body }) => body)).toEqual([{ guid: keyed("secret").guid, indexerId: 1 }])
    }).pipe(Effect.provide(TestApp)))

  for (
    const [quoted, said] of [
      ["Failed to parse magnetlink: 'magnet:?xt=urn:btih:1&tr=https://t.example/k3y/announce'", "'magnet'"],
      ["No answer from https://tracker.example/k3y/download?id=7.", "tracker.example."],
      ["No answer from http://[::1]:9696/1/api?q=[a]&passkey=k3y", "[::1]:9696"]
    ] as const
  ) {
    it.effect(`a refusal that quotes an address says ${said} of it, in the journal too`, () =>
      Effect.gen(function*() {
        const { library } = yield* phone({
          "sonarr POST /api/v3/release": { status: 409, json: { message: quoted } }
        })
        const payload = yield* pickE09(library)
        const { message } = (yield* Effect.flip(
          library.grab({ params: { id: "series:3:s2:e9" }, payload })
        )) as { readonly message: string }
        expect(message.endsWith(said)).toBe(true)
        expect(JSON.stringify(yield* (yield* Journal).since(undefined))).not.toContain("k3y")
      }).pipe(Effect.provide(TestApp)))
  }

  it("only the last ones found are kept, however many searches", () => {
    const found = new FoundReleases()
    const search = (guids: ReadonlyArray<string>, nowMs: number) =>
      found.forApp(
        guids.map((guid) => ({
          guid,
          indexerId: 1,
          indexer: "",
          title: guid,
          sizeBytes: 0,
          protocol: "torrent",
          quality: "",
          languages: [],
          ageHours: 0,
          rejected: false,
          rejections: []
        })),
        nowMs
      ).map(({ guid }) => guid)
    const [first, again] = search(["first", "again"], 0)
    search(Array.from({ length: 4_998 }, (_, index) => `more ${index}`), 1)
    expect(found.guidOf(first!, 1)).toBe("first")
    search(["again", "last"], 2)
    expect(found.guidOf(first!, 2)).toBeUndefined()
    expect(found.guidOf(again!, 2)).toBe("again")
  })

  it.effect("searched again: the release keeps its id, the one picked before is still grabbed", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const picked = yield* pickE09(library)
      yield* TestClock.adjust("5 minutes")
      expect(yield* pickE09(library)).toEqual(picked)
      yield* library.grab({ params: { id: "series:3:s2:e9" }, payload: picked })
      expect(writes(home).map(({ body }) => body)).toEqual([grabbed])
    }).pipe(Effect.provide(TestApp)))

  it.effect("not found by a search, or too long ago: said, nothing asked to Radarr or Sonarr", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      const picked = yield* pickE09(library)
      yield* TestClock.adjust("31 minutes")
      for (const payload of [picked, { guid: "https://tracker.example/1", indexerId: 1 }]) {
        const error = yield* Effect.flip(library.grab({ params: { id: "series:3:s2:e9" }, payload }))
        expect(error).toMatchObject({
          _tag: "LibraryFailed",
          message: "Quai no longer knows this release: search again"
        })
      }
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/search, for one episode", () => {
  it.effect("looks for that episode, not its whole season", () =>
    Effect.gen(function*() {
      const { home, library } = yield* phone()
      yield* library.search({ params: { id: "series:3:s2:e10" } })
      expect(writes(home)).toEqual([
        { service: "sonarr", path: "/api/v3/command", body: { name: "EpisodeSearch", episodeIds: [310] } }
      ])
    }).pipe(Effect.provide(TestApp)))
})

describe("the releases offered", () => {
  const wanted = { kind: "series", seriesId: 3, seasonNumber: 2, episodeIds: [309] } as const
  const bringing = (...ids: ReadonlyArray<number | undefined>) => ({
    guid: "x",
    indexerId: 1,
    mappedEpisodeInfo: ids.map((id) => id === undefined ? {} : { id })
  })

  it("never one with an episode not known to be missing: counted, when it brings one searched for", () => {
    const other = [bringing(308), bringing(), { guid: "y", indexerId: 1 }]
    expect(offered(wanted, other)).toEqual({ items: [], packsLeftOut: 0 })
    expect(offered(wanted, [bringing(309), bringing(308, 309), bringing(309, undefined), ...other])).toEqual({
      items: [bringing(309)],
      packsLeftOut: 2
    })
    expect(offered({ ...wanted, missingIds: [309, 310] }, [bringing(309, 310)]).packsLeftOut).toBe(0)
  })
  it("replacing a file of two episodes: only one that brings both, else the other would lose its file", () => {
    const replacing = { ...wanted, missingIds: [310], replacedIds: [308, 309] }
    const both = [bringing(308, 309), bringing(308, 309, 310)]
    expect(offered(replacing, [bringing(309), bringing(309, 310), ...both, bringing(307, 308, 309)])).toEqual({
      items: both,
      packsLeftOut: 1
    })
  })
})
