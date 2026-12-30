import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, builtInFlows, DeviceAuth, type DeviceId, type Library, QuaiApi } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import { slowAnswerKeptMs } from "@quai/domain/home/HomeReads.ts"
import { AppReads } from "@quai/domain/http/AppReads.ts"
import { isLibraryReadWithoutPull } from "@quai/domain/http/DeviceAuth.ts"
import { libraryMovie, RadarrMovies } from "@quai/domain/integrations/radarr.ts"
import { decodeSonarrWebhook, librarySeries, sonarrEvents, SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import { downloadsOf, versionOf } from "@quai/domain/library/Library.ts"
import { Effect, Exit } from "effect"
import { Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp, testAppDroppingOn } from "./testApp.ts"

const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

const routes = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/diskspace": "radarr/diskspace.json",
  "radarr GET /api/v3/rootfolder": "radarr/rootfolder.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/diskspace": "sonarr/diskspace.json",
  "sonarr GET /api/v3/rootfolder": "sonarr/rootfolder.json"
}
const recorded = recordedHome(routes)

const movies = Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))

/** Connects a fake home, pairs an iPhone, and returns its signed-in client. */
const phoneOn = (options: FakeHomeOptions & { readonly appReads?: string }) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    // As the app of today: its Library's pull says so (`appReads.libraryPull`).
    const api = yield* HttpApiTest.groups(QuaiApi, ["library"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(
          HttpClientRequest.setHeader(
            HttpClientRequest.bearerToken(request, token),
            appReadsHeader,
            options.appReads ?? appReads.libraryPull
          )
        )))
    )
    return { home, api }
  })

type LibraryApi = Effect.Success<ReturnType<typeof phoneOn>>["api"]

/** The library as the app reads it; `unless`: the version it holds. Nothing: 304, it hasn't changed. */
const readLibrary = (api: LibraryApi, unless?: string) =>
  api.library.library({ query: unless === undefined ? {} : { unless } })

/** The library, sent. */
const listed = (api: LibraryApi) =>
  Effect.map(readLibrary(api), (library): Library => {
    if (library === undefined) throw new Error("the library wasn't sent")
    return library
  })

describe("library adapters", () => {
  it.effect("reads Radarr's movies: file or not, the public poster, never the key-bound one", () =>
    Effect.gen(function*() {
      const movies = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))
      expect(movies.map((movie) => libraryMovie(movie))).toEqual([
        {
          id: "movie:12",
          kind: "movie",
          title: "Dune: Part Two",
          year: 2024,
          tmdbId: 693134,
          posterUrl: "https://image.tmdb.org/t/p/original/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
          status: "available",
          addedAt: 1717357267,
          releaseDay: "2024-04-16",
          sizeBytes: 18734029312,
          runtimeMinutes: 167,
          genres: ["Science Fiction", "Adventure"],
          rating: 8.1
        },
        {
          id: "movie:48",
          kind: "movie",
          title: "Runner",
          year: 2026,
          tmdbId: 1084199,
          posterUrl: "https://image.tmdb.org/t/p/original/8cdWjvZQUExUUTzyp4t6EDMubfO.jpg",
          status: "wanted",
          addedAt: 1795035524,
          releaseDay: "2026-11-17",
          sizeBytes: 0,
          runtimeMinutes: 104,
          genres: ["Drama"],
          rating: 7.2
        },
        {
          id: "movie:51",
          kind: "movie",
          title: "Nero",
          year: 2027,
          tmdbId: 1311031,
          status: "notAvailable",
          addedAt: 1794298323,
          sizeBytes: 0
        }
      ])
    }))

  it.effect("reads Sonarr's series: available once every expected episode has a file", () =>
    Effect.gen(function*() {
      const series = yield* Schema.decodeUnknownEffect(SonarrSeries)(fixture("sonarr/series.json"))
      expect(
        series.map((one) => librarySeries(one)).map((
          item
        ) => [item.title, item.status, item.episodes, item.posterUrl, item.tmdbId])
      ).toEqual([
        [
          "Severance",
          "wanted",
          { have: 17, total: 19 },
          "https://artworks.thetvdb.com/banners/posters/371980-2.jpg",
          95396
        ],
        [
          "The Bear",
          "available",
          { have: 8, total: 8 },
          "https://artworks.thetvdb.com/banners/v4/series/403245/posters/62a8b2a2f2f0d.jpg",
          136315
        ]
      ])
      // Nothing on disk and nothing aired that Sonarr monitors: not available yet, coming episode or not.
      const empty = { episodeFileCount: 0, episodeCount: 0, sizeOnDisk: 0 }
      expect(librarySeries({ ...series[1]!, statistics: empty, nextAiring: "2026-12-01T02:00:00Z" }).status).toBe(
        "notAvailable"
      )
      expect(librarySeries({ ...series[1]!, statistics: empty }).status).toBe("notAvailable")
      // Nothing on disk, monitored episodes aired: Sonarr misses them.
      expect(
        librarySeries({ ...series[1]!, statistics: { episodeFileCount: 0, episodeCount: 8, sizeOnDisk: 0 } }).status
      ).toBe("wanted")
      expect(librarySeries({ ...series[1]!, statistics: empty, monitored: false }).status).toBe("notMonitored")
      // Unmonitored with its files: on disk, whatever is missing.
      expect(librarySeries({ ...series[0]!, monitored: false }).status).toBe("available")
    }))

  it.effect("a series watched, then deleted, and left unmonitored isn't wanted", () =>
    Effect.gen(function*() {
      const [reacher] = yield* Schema.decodeUnknownEffect(SonarrSeries)(fixture("sonarr/series-unmonitored.json"))
      expect(librarySeries(reacher!)).toMatchObject({
        title: "Reacher",
        status: "notMonitored",
        episodes: { have: 0, total: 0 },
        sizeBytes: 0
      })
    }))

  it.effect("an announced series, nothing aired nor dated yet, isn't available yet", () =>
    Effect.gen(function*() {
      const [announced] = yield* Schema.decodeUnknownEffect(SonarrSeries)(fixture("sonarr/series-announced.json"))
      expect(announced!.nextAiring).toBeUndefined()
      expect(librarySeries(announced!)).toMatchObject({
        title: "The Last of Us",
        status: "notAvailable",
        episodes: { have: 0, total: 0 },
        sizeBytes: 0
      })
    }))

  it.effect("a movie's release day is its first home release, digital or on disc, never the cinema", () =>
    Effect.gen(function*() {
      const [dune] = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))
      const dated = (dates: { digitalRelease?: string; physicalRelease?: string }) =>
        libraryMovie({ ...dune!, digitalRelease: undefined, physicalRelease: undefined, ...dates }).releaseDay
      expect(dated({ digitalRelease: "2026-12-09T00:00:00Z", physicalRelease: "2026-11-25T00:00:00Z" })).toBe(
        "2026-11-25"
      )
      expect(dated({ physicalRelease: "2027-01-12T00:00:00Z" })).toBe("2027-01-12")
      expect(dated({ digitalRelease: "" })).toBeUndefined()
      // Radarr's unknown date is year 1: never a release day, nor before the real one.
      expect(dated({ digitalRelease: "0001-01-01T00:00:00Z" })).toBeUndefined()
      expect(dated({ digitalRelease: "0001-01-01T00:00:00Z", physicalRelease: "2026-11-25T00:00:00Z" })).toBe(
        "2026-11-25"
      )
      // Only in cinemas so far: no release day yet.
      expect(dated({})).toBeUndefined()
    }))

  it.effect("a movie on disk names its file's quality; length and genres only when Radarr knows them", () =>
    Effect.gen(function*() {
      const [dune] = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))
      const quality = { quality: { id: 19, name: "WEBDL-2160p" }, revision: { version: 1 } }
      expect(libraryMovie({ ...dune!, movieFile: { quality } }).quality).toBe("WEBDL-2160p")
      // A file Radarr lost (deleted outside it) isn't the title's quality any more.
      expect(libraryMovie({ ...dune!, hasFile: false, movieFile: { quality } }).quality).toBeUndefined()
      const unknown = libraryMovie({ ...dune!, runtime: 0, genres: ["", " "] })
      expect(unknown.runtimeMinutes).toBeUndefined()
      expect(unknown.genres).toBeUndefined()
    }))

  it.effect("a movie's rating is TMDB's, a series' is Sonarr's, and neither has one while nobody voted", () =>
    Effect.gen(function*() {
      const [dune] = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))
      // Never another site's in its place.
      const imdbOnly = yield* Schema.decodeUnknownEffect(RadarrMovies)([
        { ...dune!, ratings: { imdb: { votes: 612000, value: 8.5, type: "user" } } }
      ])
      expect(libraryMovie(imdbOnly[0]!)).not.toHaveProperty("rating")
      expect(libraryMovie({ ...dune!, ratings: { tmdb: { votes: 3, value: 7.864 } } }).rating).toBe(7.9)
      expect(libraryMovie({ ...dune!, ratings: { tmdb: { votes: 0, value: 0 } } })).not.toHaveProperty("rating")
      expect(libraryMovie({ ...dune!, ratings: null })).not.toHaveProperty("rating")
      const series = yield* Schema.decodeUnknownEffect(SonarrSeries)(fixture("sonarr/series.json"))
      expect(series.map((one) => librarySeries(one).rating)).toEqual([8.7, 8.4])
      const [announced] = yield* Schema.decodeUnknownEffect(SonarrSeries)(fixture("sonarr/series-announced.json"))
      expect(librarySeries(announced!)).not.toHaveProperty("rating")
      expect(librarySeries({ ...series[0]!, ratings: undefined })).not.toHaveProperty("rating")
    }))

  it.effect("a movie without its file and unmonitored isn't wanted", () =>
    Effect.gen(function*() {
      const [oppenheimer] = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movie-unmonitored.json"))
      expect(libraryMovie(oppenheimer!)).toMatchObject({ title: "Oppenheimer", status: "notMonitored", sizeBytes: 0 })
      expect(libraryMovie({ ...oppenheimer!, monitored: true }).status).toBe("wanted")
      expect(libraryMovie({ ...oppenheimer!, monitored: true, isAvailable: false }).status).toBe("notAvailable")
    }))
})

describe("GET /api/library", () => {
  it.effect("lists movies and series newest first, with the fullest media disk, and what downloads now", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({ answer: recorded })
      // Sonarr grabbed an episode of Severance: its download activity runs.
      const grab = yield* decodeSonarrWebhook(fixture("sonarr/grab.json"))
      for (const event of sonarrEvents(grab)) yield* (yield* Activities).handle(event)

      const library = yield* listed(api)
      expect(library.items.map((item) => [item.id, item.status])).toEqual([
        ["movie:48", "wanted"],
        ["movie:51", "notAvailable"],
        ["series:3", "downloading"],
        ["series:7", "available"],
        ["movie:12", "available"]
      ])
      expect(library.disk).toEqual({ freeBytes: 759102349312, totalBytes: 1800360124416 })
      expect(library.unavailable).toEqual([])
      expect(home.calls.map((call) => `${call.service} ${call.method} ${call.path}`).sort()).toEqual([
        "radarr GET /api/v3/diskspace",
        "radarr GET /api/v3/movie",
        "radarr GET /api/v3/rootfolder",
        "sonarr GET /api/v3/diskspace",
        "sonarr GET /api/v3/rootfolder",
        "sonarr GET /api/v3/series"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("links each title to its page in Radarr or Sonarr, at home first, when Quai Home gave their addresses", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recorded,
        webUrls: {
          radarr: ["http://umbrel.local:7878", "https://radarr.example.com"],
          sonarr: ["https://sonarr.example.com"]
        }
      })
      const items = (yield* listed(api)).items
      expect(items.find((item) => item.id === "movie:12")?.webUrls).toEqual([
        "http://umbrel.local:7878/movie/693134",
        "https://radarr.example.com/movie/693134"
      ])
      expect(items.find((item) => item.id === "series:3")?.webUrls).toEqual([
        "https://sonarr.example.com/series/severance"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no link for a title without its slug, and the slug is escaped", () =>
    Effect.gen(function*() {
      const [dune] = yield* Schema.decodeUnknownEffect(RadarrMovies)(fixture("radarr/movies.json"))
      const { titleSlug: _, ...noSlug } = dune!
      expect(libraryMovie(noSlug, ["http://radarr"]).webUrls).toBeUndefined()
      expect(libraryMovie({ ...dune!, titleSlug: "a b/c" }, ["http://radarr"]).webUrls).toEqual([
        "http://radarr/movie/a%20b%2Fc"
      ])
    }))

  it.effect("no link when Quai Home gave no address", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recorded })
      expect((yield* listed(api)).items.every((item) => item.webUrls === undefined)).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no title carries its overview: it is its page's", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recorded })
      expect((yield* listed(api)).items.every((item) => !("overview" in item))).toBe(true)
      expect(libraryMovie({ ...(yield* movies)[0]!, overview: "A story" })).not.toHaveProperty("overview")
    }).pipe(Effect.provide(TestApp)))

  it.effect("the library that hasn't changed isn't sent again; one that has, or another version, is", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({ answer: recorded })
      const first = yield* listed(api)
      expect(first.version).toMatch(/^[0-9a-f]{16}$/)
      expect(yield* readLibrary(api, first.version)).toBeUndefined()
      expect(yield* readLibrary(api, "another")).toEqual(first)
      expect(yield* readLibrary(api, "")).toEqual(first)

      // Sonarr grabbed an episode of Severance: the library changed.
      const grab = yield* decodeSonarrWebhook(fixture("sonarr/grab.json"))
      for (const event of sonarrEvents(grab)) yield* (yield* Activities).handle(event)
      const changed = yield* readLibrary(api, first.version)
      expect(changed?.version).not.toBe(first.version)
      expect(changed?.items.find((item) => item.id === "series:3")?.status).toBe("downloading")
      expect(home.calls.length).toBeGreaterThan(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr's and Sonarr's lists serve for 10 minutes, the disks a minute; a pull reads them all anew", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({ answer: recorded })
      const asked = (path: string) => home.calls.filter((call) => call.path === path).length
      yield* listed(api)
      yield* TestClock.adjust(slowAnswerKeptMs - 1)
      yield* listed(api)
      expect([asked("/api/v3/movie"), asked("/api/v3/series")]).toEqual([1, 1])
      // The disks' free space moves by itself: read again within the minute.
      expect(asked("/api/v3/diskspace")).toBeGreaterThan(2)
      yield* api.library.library({ query: { read: "now" } })
      expect([asked("/api/v3/movie"), asked("/api/v3/series")]).toEqual([2, 2])
      yield* TestClock.adjust(slowAnswerKeptMs)
      yield* listed(api)
      expect([asked("/api/v3/movie"), asked("/api/v3/series")]).toEqual([3, 3])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the Library's pull: each of its reads has Radarr and Sonarr read anew", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({ answer: recorded, appReads: "downloadClients,spotarr" })
      yield* listed(api)
      yield* listed(api)
      expect(home.calls.filter((call) => call.path === "/api/v3/movie")).toHaveLength(2)
      expect(isLibraryReadWithoutPull("/api/library?unless=abc", AppReads.ofHeader(undefined))).toBe(true)
      expect(isLibraryReadWithoutPull("/api/library", AppReads.ofHeader("spotarr,libraryPull"))).toBe(false)
      // Only the Library: a title's page, what was downloaded are read as kept.
      expect(isLibraryReadWithoutPull("/api/library/movie:1", AppReads.ofHeader(undefined))).toBe(false)
      expect(isLibraryReadWithoutPull("/api/library/downloaded", AppReads.ofHeader(undefined))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the same library has the same version; one with a service that didn't answer, its own", () =>
    Effect.gen(function*() {
      const library = { items: [libraryMovie((yield* movies)[0]!)], unavailable: [] }
      expect(versionOf(library)).toBe(versionOf({ ...library }))
      // Read again with the whole library's version, its titles come back.
      expect(versionOf({ ...library, unavailable: ["sonarr"] })).not.toBe(versionOf(library))
      expect(versionOf({ items: [], unavailable: [] })).not.toBe(versionOf(library))
    }))

  it.effect("a service that doesn't answer is unavailable; the others still show", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "sonarr GET /api/v3/series": { failed: "sonarr is not configured" } })
      })
      const library = yield* listed(api)
      expect(library.unavailable).toEqual(["sonarr"])
      expect(library.items.map((item) => item.kind)).toEqual(["movie", "movie", "movie"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home dropping while the library is read is 503 HomeOffline, not a service unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recorded })
      expect((yield* Effect.flip(listed(api)))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(testAppDroppingOn("sonarr GET /api/v3/series"))))

  it.effect("only asks the services Quai Home reaches; the disk falls back to Sonarr", () =>
    Effect.gen(function*() {
      const { home, api } = yield* phoneOn({
        services: ["sonarr", "qbittorrent"],
        answer: recordedHome(routes, { "sonarr GET /api/v3/diskspace": "radarr/diskspace.json" })
      })
      const library = yield* listed(api)
      expect(library.items.map((item) => item.id)).toEqual(["series:3", "series:7"])
      expect(library.disk?.totalBytes).toBe(1800360124416)
      expect(home.calls.every((call) => call.service === "sonarr")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("needs the iPhone's token", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ answer: recorded })
      yield* home.connect
      const anonymous = yield* HttpApiTest.groups(QuaiApi, ["library"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.library.library({ query: {} })))).toBe(true)
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("what downloads, as one iPhone sees it", () => {
  const download = builtInFlows.find((flow) => flow.id === "download")!
  const grabbed = download.steps.findIndex((step) => step.on === "media.grabbed")
  const running = (flowId: string, progress: number) =>
    ({
      flowId,
      subjectKey: "movie:tmdb:1",
      stepIndex: grabbed,
      values: { progress },
      endedAt: null
    }) as unknown as Activity
  const mine = { ...download, id: "iphone-a:download" }
  const theirs = { ...download, id: "iphone-b:download" }

  it("follows its own flows' activities, and those of no iPhone's; never another iPhone's", () => {
    const iphoneA = "iphone-a" as DeviceId
    expect([...downloadsOf([running("iphone-b:download", 0.9)], [mine, theirs], iphoneA)]).toEqual([])
    expect([...downloadsOf([running("iphone-a:download", 0.4)], [mine, theirs], iphoneA)]).toEqual([[
      "movie:tmdb:1",
      0.4
    ]])
    expect([...downloadsOf([running("download", 0.2)], [mine, theirs], iphoneA)]).toEqual([["movie:tmdb:1", 0.2]])
  })
})
