import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, QuaiApi } from "@quai/api"
import type { DiskFile } from "@quai/domain/home/HomeLink.ts"
import type { ArrImports } from "@quai/domain/integrations/arr.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { importsByTorrent, libraryHoldings, titleTorrents } from "@quai/domain/library/TitleTorrents.ts"
import type { SeededFile } from "@quai/domain/storage/Copies.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const torrent = (hash: string): FinishedTorrent => ({
  hash,
  name: `${hash}-release`,
  progress: 1,
  ratio: 1.5,
  seeding_time: 3600,
  size: 100,
  state: "uploading"
})

/** A file imported from a torrent, as the history tells it. */
const imported = (hash: string | null, fileId: number, path?: string): ArrImports[number] => ({
  eventType: "downloadFolderImported",
  downloadId: hash,
  data: { fileId: String(fileId), ...(path === undefined ? {} : { droppedPath: path }) }
})

const file = (id: string, path: string): DiskFile => ({ id, links: 2, realPath: path })

/** Each torrent found, with its seasons. */
const found = (options: {
  readonly library: ReadonlyArray<{ readonly id: number; readonly seasonNumber?: number }>
  readonly history: ArrImports
  readonly torrents: ReadonlyArray<string>
  readonly disk?: Readonly<Record<string, ReadonlyArray<SeededFile>>>
  /** The library's files Quai Home sees, by their id. */
  readonly seen?: ReadonlyArray<readonly [number, DiskFile]>
}) =>
  titleTorrents({
    imports: importsByTorrent(options.library, options.history),
    library: libraryHoldings(options.library, new Map(options.seen)),
    torrents: options.torrents.map(torrent),
    files: new Map(Object.entries(options.disk ?? {}))
  }).map((one) => [one.torrent.hash, one.seasons])

describe("a title's torrents", () => {
  it("a movie's: the one its file was imported from, whatever the hash's case, then its cross-seed", () => {
    expect(found({
      library: [{ id: 7 }],
      history: [imported("AAA", 7, "/data/Film/film.mkv")],
      torrents: ["ccc", "aaa", "other"],
      disk: {
        aaa: [file("film", "/downloads/Film/film.mkv")],
        ccc: [file("film", "/cross-seed/Film.mkv")],
        other: [file("other", "/downloads/other.mkv")]
      }
    })).toEqual([["aaa", []], ["ccc", []]])
  })

  it("with the library in sight: every torrent sharing its file, the one imported from gone or not known", () => {
    const disk = { x: [file("film", "/c/x.mkv")], y: [file("film", "/c/y.mkv")], other: [file("other", "/d/o.mkv")] }
    const seen = [[7, file("film", "/library/film.mkv")]] as const
    const torrents = ["x", "other", "y"]
    expect(found({ library: [{ id: 7 }], history: [imported("gone", 7)], torrents, disk, seen }))
      .toEqual([["x", []], ["y", []]])
    expect(found({ library: [{ id: 7 }], history: [], torrents, disk, seen })).toEqual([["x", []], ["y", []]])
  })

  it("with the library in sight: a pack's cross-seed is placed in the seasons whose files it shares", () => {
    expect(found({
      library: [{ id: 1, seasonNumber: 1 }, { id: 2, seasonNumber: 2 }],
      history: [],
      torrents: ["first", "pack"],
      disk: { first: [file("one", "/c/a.mkv")], pack: [file("one", "/d/a.mkv"), file("two", "/d/b.mkv")] },
      seen: [[1, file("one", "/library/a.mkv")], [2, file("two", "/library/b.mkv")]]
    })).toEqual([["first", [1]], ["pack", [1, 2]]])
  })

  it("leaves out the torrent of a file replaced since, and its cross-seed", () => {
    expect(found({
      library: [{ id: 8 }],
      history: [imported("old", 7), imported("new", 8)],
      torrents: ["old", "oldcross", "new"],
      disk: {
        old: [file("old", "/d/old.mkv")],
        oldcross: [file("old", "/c/old.mkv")],
        new: [file("new", "/d/new.mkv")]
      }
    })).toEqual([["new", []]])
  })

  it("without the downloads in sight, only the one imported from: a size says nothing sure", () => {
    expect(found({
      library: [{ id: 7 }],
      history: [imported("aaa", 7)],
      torrents: ["aaa", "samesize"],
      disk: { aaa: [undefined], samesize: [undefined] }
    })).toEqual([["aaa", []]])
  })

  it("none for a file imported by hand, a torrent gone from the client, or no file", () => {
    expect(found({ library: [{ id: 7 }], history: [imported(null, 7)], torrents: ["aaa"] })).toEqual([])
    expect(found({ library: [{ id: 7 }], history: [imported("gone", 7)], torrents: ["aaa"] })).toEqual([])
    expect(found({ library: [], history: [imported("aaa", 7)], torrents: ["aaa"] })).toEqual([])
  })

  it("ignores the history's other events and an import that names no file", () => {
    expect(found({
      library: [{ id: 7 }],
      history: [{ ...imported("aaa", 7), eventType: "grabbed" }, { downloadId: "bbb", data: {} }, {
        downloadId: "ccc"
      }],
      torrents: ["aaa", "bbb", "ccc"]
    })).toEqual([])
  })

  it("lists once a torrent two clients have", () => {
    expect(found({ library: [{ id: 7 }], history: [imported("aaa", 7)], torrents: ["aaa", "AAA"] }))
      .toEqual([["aaa", []]])
  })

  it("a pack holds each of its seasons; a season's cross-seed of it, only its own", () => {
    expect(found({
      library: [{ id: 1, seasonNumber: 1 }, { id: 2, seasonNumber: 2 }, { id: 3, seasonNumber: 0 }],
      history: [
        imported("pack", 2, "/data/Pack/S02E01.mkv"),
        imported("pack", 1, "/data/Pack/S01E01.mkv"),
        imported("extra", 3, "/data/Extra/S00E01.mkv")
      ],
      torrents: ["pack", "first", "extra"],
      disk: {
        pack: [file("one", "/d/Pack/S01E01.mkv"), file("two", "/d/Pack/S02E01.mkv")],
        first: [file("one", "/c/First/S01E01.mkv")],
        extra: [file("zero", "/d/Extra/S00E01.mkv")]
      }
    })).toEqual([["pack", [1, 2]], ["extra", [0]], ["first", [1]]])
  })

  it("a pack of several seasons whose files no import names: its cross-seeds can't be placed", () => {
    expect(found({
      library: [{ id: 1, seasonNumber: 1 }, { id: 2, seasonNumber: 2 }],
      history: [imported("pack", 1), imported("pack", 2)],
      torrents: ["pack", "first"],
      disk: { pack: [file("one", "/d/a.mkv"), file("two", "/d/b.mkv")], first: [file("one", "/c/a.mkv")] }
    })).toEqual([["pack", [1, 2]]])
  })

  it("a name two seasons share places no cross-seed", () => {
    expect(found({
      library: [{ id: 1, seasonNumber: 1 }, { id: 2, seasonNumber: 2 }],
      history: [imported("pack", 1, "/data/S01/E01.mkv"), imported("pack", 2, "/data/S02/E01.mkv")],
      torrents: ["pack", "first"],
      disk: { pack: [file("one", "/d/S01/E01.mkv"), file("two", "/d/S02/E01.mkv")], first: [file("one", "/c/E01.mkv")] }
    })).toEqual([["pack", [1, 2]]])
  })

  it("a torrent sharing only a file that wasn't imported (a sample) isn't a cross-seed of it", () => {
    expect(found({
      library: [{ id: 7 }],
      history: [imported("aaa", 7, "/data/film.mkv")],
      torrents: ["aaa", "bbb"],
      disk: { aaa: [file("film", "/d/film.mkv"), file("nfo", "/d/a.nfo")], bbb: [file("nfo", "/c/a.nfo")] }
    })).toEqual([["aaa", []]])
  })

  it("a torrent grabbed for one season that also holds another's files of now: both", () => {
    expect(found({
      library: [{ id: 1, seasonNumber: 1 }, { id: 2, seasonNumber: 2 }],
      history: [imported("first", 1, "/data/S01E01.mkv"), imported("pack", 2, "/data/S02E01.mkv")],
      torrents: ["first", "pack"],
      disk: {
        first: [file("one", "/d/S01E01.mkv")],
        pack: [file("one", "/d/Pack/S01E01.mkv"), file("two", "/d/Pack/S02E01.mkv")]
      }
    })).toEqual([["first", [1]], ["pack", [1, 2]]])
  })
})

const film = "98837c62eaa560c180fe34bd96c4af93cfc0c623"
const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/moviefile": { json: [{ id: 120, movieId: 12 }] },
  "radarr GET /api/v3/history/movie": { json: [imported(film.toUpperCase(), 120, "/downloads/film.mkv")] },
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "qbittorrent GET /api/v2/torrents/info": {
    json: [{ ...torrent(film), save_path: "/downloads", tracker: "https://tracker.example/announce/secret" }]
  },
  "qbittorrent GET /api/v2/torrents/files": { json: [{ name: "film.mkv", size: 100 }] }
}

const phoneOn = (options: FakeHomeOptions, overrides: Readonly<Record<string, Recording>> = {}, reads = "") =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ answer: recordedHome(routes, overrides), ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const { library } = yield* HttpApiTest.groups(QuaiApi, ["library"]).pipe(
      Effect.provide(
        HttpApiMiddleware.layerClient(
          DeviceAuth,
          ({ request, next }) =>
            next(request.pipe(HttpClientRequest.bearerToken(token), HttpClientRequest.setHeader(appReadsHeader, reads)))
        )
      )
    )
    return { home, torrents: (id: string) => library.torrents({ params: { id } }) }
  })

describe("GET /api/library/:id/torrents", () => {
  it.effect("a movie's, with its ratio, its seed time and its tracker without the passkey", () =>
    Effect.gen(function*() {
      const { torrents } = yield* phoneOn({ disk: { "/downloads/film.mkv": { id: "film", links: 2 } } })
      expect(yield* torrents("movie:12")).toEqual({
        torrents: [{
          torrent: {
            hash: film,
            name: `${film}-release`,
            ratio: 1.5,
            tracker: "tracker.example",
            seedingSeconds: 3600
          },
          seasons: []
        }],
        unavailable: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("says which download client didn't answer, and still lists the other's", () =>
    Effect.gen(function*() {
      const { torrents } = yield* phoneOn({ services: ["radarr", "qbittorrent", "deluge"] })
      const answer = yield* torrents("movie:12")
      expect([answer.torrents.length, answer.unavailable]).toEqual([1, ["deluge"]])
    }).pipe(Effect.provide(TestApp)))

  describe("with a second qBittorrent, its files on another server", () => {
    const home = {
      services: ["radarr", "qbittorrent", "qbittorrent-2"],
      instances: { "qbittorrent-2": { name: "Seedbox", filesOnAnotherServer: true } }
    } satisfies FakeHomeOptions
    const listed = { json: [{ ...torrent(film), save_path: "/seedbox" }] }

    it.effect("the torrent it alone seeds is the title's too: never said to be none", () =>
      Effect.gen(function*() {
        const { home: asked, torrents } = yield* phoneOn(home, {
          "qbittorrent GET /api/v2/torrents/info": { json: [] },
          "qbittorrent-2 GET /api/v2/torrents/info": listed
        })
        const answer = yield* torrents("movie:12")
        expect([answer.torrents.map((one) => one.torrent.hash), answer.unavailable]).toEqual([[film], []])
        // Its files are no file of this server's: not looked for here.
        expect(asked.calls.some((call) => call.service === "qbittorrent-2" && call.path.includes("files"))).toBe(false)
      }).pipe(Effect.provide(TestApp)))

    it.effect("one both have is listed once", () =>
      Effect.gen(function*() {
        const { torrents } = yield* phoneOn(home, { "qbittorrent-2 GET /api/v2/torrents/info": listed })
        expect((yield* torrents("movie:12")).torrents).toHaveLength(1)
      }).pipe(Effect.provide(TestApp)))

    it.effect("silent, it is said by its name", () =>
      Effect.gen(function*() {
        const { torrents } = yield* phoneOn(home, {}, appReads.instances)
        const answer = yield* torrents("movie:12")
        expect([answer.unavailable, answer.unavailableNames]).toEqual([["qbittorrent"], ["Seedbox"]])
      }).pipe(Effect.provide(TestApp)))

    it.effect("silent, an app from before is given no name it can't read", () =>
      Effect.gen(function*() {
        const { torrents } = yield* phoneOn(home)
        const answer = yield* torrents("movie:12")
        expect(answer.unavailable).toEqual(["qbittorrent"])
        expect(answer).not.toHaveProperty("unavailableNames")
      }).pipe(Effect.provide(TestApp)))
  })

  it.effect("nothing without a download client", () =>
    Effect.gen(function*() {
      const { torrents } = yield* phoneOn({ services: ["radarr"] })
      expect(yield* torrents("movie:12")).toEqual({ torrents: [], unavailable: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("fails in words when the history doesn't answer, rather than saying there's none", () =>
    Effect.gen(function*() {
      const { torrents } = yield* phoneOn({}, { "radarr GET /api/v3/history/movie": { status: 500 } })
      const error = yield* Effect.flip(torrents("movie:12"))
      expect(error).toMatchObject({ _tag: "LibraryFailed", message: "Radarr didn't answer" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("not found: a title the library hasn't, or a season", () =>
    Effect.gen(function*() {
      const { torrents } = yield* phoneOn({})
      for (const id of ["movie:999", "series:3:s1", "nonsense"]) {
        expect(yield* Effect.flip(torrents(id))).toMatchObject({ _tag: "NotFound" })
      }
    }).pipe(Effect.provide(TestApp)))
})
