import { describe, expect, it } from "@effect/vitest"
import { inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import type { Subject } from "@quai/domain/flows/Events.ts"
import { deviceKeyOf } from "@quai/domain/home/RequestSignature.ts"
import type { ArrImports } from "@quai/domain/integrations/arr.ts"
import { deletionSpace } from "@quai/domain/library/TitleDeletion.ts"
import { nothingOnDisk, onDiskOf, type SeededFile } from "@quai/domain/storage/Copies.ts"
import { DiskReadings } from "@quai/domain/storage/DiskReadings.ts"
import { Effect } from "effect"
import { HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome, type Recording, settle } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { iPhoneAuth } from "./iphoneAuth.ts"
import { TestApp } from "./testApp.ts"

const grabbed = "98837c62eaa560c180fe34bd96c4af93cfc0c623"
const crossSeed = "c05a1d2e3f405162738495a6b7c8d9e0f1a2b3c4"
const unrelated = "1a012c3d4e5f60718293a4b5c6d7e8f901234567"

const imported = (hash: string | null, fileId: number, path?: string): ArrImports[number] => ({
  eventType: "downloadFolderImported",
  downloadId: hash,
  data: { fileId: String(fileId), ...(path === undefined ? {} : { droppedPath: path }) }
})

describe("the space a deletion gives back", () => {
  const file = (id: string, realPath: string, links: number): SeededFile => ({ id, links, realPath })
  const seen = (files: Readonly<Record<string, ReadonlyArray<SeededFile>>>) =>
    onDiskOf({ torrents: [], files: new Map(Object.entries(files)) })
  /** What is told with the library out of Quai Home's sight. */
  const unseen = { library: new Map(), torrents: ["a", "b"], allAnswered: true }
  const told = (leaveSeeding: number, withTorrents: number, copyElsewhere = false) => ({
    leaveSeeding,
    withTorrents,
    copyElsewhere
  })
  const space = (files: ReadonlyArray<SeededFile> | undefined, history = [imported("a", 1, "/data/film.mkv")]) =>
    deletionSpace({
      ...unseen,
      files: [{ id: 1, size: 100 }],
      history,
      onDisk: seen(files === undefined ? {} : { a: files })
    })

  it("hardlinked: nothing while its torrent seeds, all of it with its torrent", () => {
    expect(space([file("f", "/d/film.mkv", 2)])).toEqual(told(0, 100))
  })

  it("copied: the library's copy at once, both with its torrent", () => {
    expect(space([file("f", "/d/film.mkv", 1)])).toEqual(told(100, 200))
  })

  it("hardlinked, and somewhere else too: nothing either way", () => {
    expect(space([file("f", "/d/film.mkv", 3)])).toEqual(told(0, 0, true))
  })

  it("a cross-seed's path is a torrent's, not another copy", () => {
    expect(deletionSpace({
      ...unseen,
      files: [{ id: 1, size: 100 }],
      history: [imported("a", 1, "/data/film.mkv")],
      onDisk: seen({ a: [file("f", "/d/film.mkv", 3)], b: [file("f", "/cross/film.mkv", 3)] })
    })).toEqual(told(0, 100))
  })

  it("not sure: its torrent gone, out of sight, imported by hand, or of no known file", () => {
    expect(space(undefined)).toBeUndefined()
    expect(space([undefined])).toBeUndefined()
    expect(space([file("f", "/d/film.mkv", 2)], [imported(null, 1)])).toBeUndefined()
    expect(space([file("f", "/d/other.mkv", 2)])).toBeUndefined()
  })

  it("one file not told, and none of the title is", () => {
    expect(deletionSpace({
      ...unseen,
      files: [{ id: 1, size: 100 }, { id: 2, size: 50 }],
      history: [imported("a", 1, "/data/film.mkv")],
      onDisk: seen({ a: [file("f", "/d/film.mkv", 2)] })
    })).toBeUndefined()
  })

  it("no file: nothing back", () => {
    expect(deletionSpace({ ...unseen, files: [], history: [], onDisk: nothingOnDisk })).toEqual(told(0, 0))
  })

  describe("the library's file seen", () => {
    const own = (links: number, files: Readonly<Record<string, ReadonlyArray<SeededFile>>>, id = "f") =>
      deletionSpace({
        files: [{ id: 1, size: 100 }],
        library: new Map([[1, { id, links, realPath: "/library/film.mkv" }]]),
        history: [imported("a", 1, "/data/film.mkv")],
        torrents: ["A"],
        onDisk: seen(files),
        allAnswered: false
      })

    it("alone: all of it, whatever its torrents; a copy the torrent has goes with it", () => {
      expect(own(1, {})).toEqual(told(100, 100))
      expect(own(1, { a: [file("other", "/d/film.mkv", 1)] })).toEqual(told(100, 200))
    })

    it("linked to its torrents: with them; to another's torrent too: not at all", () => {
      expect(own(2, { a: [file("f", "/d/film.mkv", 2)] })).toEqual(told(0, 100))
      expect(own(3, { a: [file("f", "/d/film.mkv", 3)], z: [file("f", "/z/film.mkv", 3)] })).toEqual(told(0, 0, true))
    })

    it("seeded from the library itself: one path, one copy", () => {
      expect(own(1, { a: [file("f", "/library/film.mkv", 1)] })).toEqual(told(100, 100))
    })
  })
})

const torrent = (hash: string, name: string) => ({
  hash,
  name,
  progress: 1,
  ratio: 1.5,
  seeding_time: 3600,
  size: 100,
  state: "uploading",
  save_path: name === "cross" ? "/downloads/cross-seed" : "/downloads"
})

const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/moviefile": { json: [{ id: 120, movieId: 12, size: 100 }] },
  "radarr GET /api/v3/history/movie": { json: [imported(grabbed, 120, "/data/film.mkv")] },
  "radarr GET /api/v3/queue": { json: { records: [] } },
  "radarr DELETE /api/v3/movie/12": { json: {} },
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/episode": "sonarr/episodes-severance.json",
  "sonarr GET /api/v3/episodefile": {
    json: [{ id: 31, seasonNumber: 1, size: 60 }, { id: 32, seasonNumber: 2, size: 40 }]
  },
  "sonarr GET /api/v3/history/series": { json: [] },
  "sonarr GET /api/v3/queue": { json: { records: [] } },
  "sonarr DELETE /api/v3/series/3": { json: {} },
  "sonarr PUT /api/v3/series/editor": { json: {} },
  "sonarr POST /api/v3/seasonpass": { json: {} },
  "sonarr DELETE /api/v3/episodefile/bulk": { json: {} },
  "qbittorrent GET /api/v2/torrents/info": {
    json: [torrent(grabbed, "film"), torrent(crossSeed, "cross"), torrent(unrelated, "other")]
  },
  "qbittorrent GET /api/v2/torrents/files": (call) => ({
    json: [{ name: call.path.includes(unrelated) ? "other.mkv" : "film.mkv", size: 100 }]
  }),
  "qbittorrent POST /api/v2/torrents/delete": { json: {} },
  "seerr GET /api/v1/movie/693134": { json: { mediaInfo: { id: 77 } } },
  "seerr GET /api/v1/tv/95396": { json: { mediaInfo: { id: 78 } } },
  "seerr DELETE /api/v1/media/77": { status: 204 },
  "seerr DELETE /api/v1/media/78": { status: 204 }
}

const hardlinked: NonNullable<FakeHomeOptions["disk"]> = {
  "/downloads/film.mkv": { id: "film", links: 3 },
  "/downloads/cross-seed/film.mkv": { id: "film", links: 3 },
  "/downloads/other.mkv": { id: "other", links: 1 }
}

const key = deviceKeyOf(Uint8Array.from({ length: 32 }, (_, index) => index + 1))

/** `signs` false: an iPhone paired by an app from before, known by its token alone. */
const phoneOn = (
  overrides: Readonly<Record<string, Recording>> = {},
  { signs = true, ...options }: FakeHomeOptions & { readonly signs?: boolean } = {}
) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({
      services: ["radarr", "sonarr", "seerr", "qbittorrent"],
      disk: hardlinked,
      answer: recordedHome(routes, overrides),
      ...options
    })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: {
        name: "iPhone de Julie",
        apnsEnvironment: "development",
        code: qr.code,
        ...(signs ? { deviceKey: key.publicKey } : {})
      }
    })
    const { fixes, journal, library, storage } = yield* HttpApiTest.groups(QuaiApi, [
      "library",
      "fixes",
      "storage",
      "journal"
    ]).pipe(
      Effect.provide(iPhoneAuth(token, signs ? { privateKey: key.privateKey } : undefined))
    )
    return {
      home,
      freeUpSpace: () =>
        Effect.map(
          storage.seedingOnly({ query: { read: "now" } }),
          (list) => list.items.map((item) => item.torrents.map((one) => one.hash))
        ),
      /** The list as a screen reads it: the one kept, while it serves. */
      freeUpSpaceKept: () =>
        Effect.map(
          storage.seedingOnly({ query: {} }),
          (list) => list.items.map((item) => item.torrents.map((one) => one.hash))
        ),
      /** The app's journal, its deletions, oldest first. */
      deletionLines: () =>
        Effect.map(
          journal.recent({ query: {} }),
          (page) => page.entries.filter((entry) => entry.kind.startsWith("library.delete")).reverse()
        ),
      toFix: () => Effect.map(fixes.list({ query: {} }), (list) => list.items.map((fix) => fix.id)),
      deletion: (id: string) => library.deletion({ params: { id } }),
      remove: (id: string, torrents: ReadonlyArray<string> = [], keepForNextSeasons = false) =>
        library.delete({ params: { id }, payload: { torrents: [...torrents], keepForNextSeasons } }),
      removeKeptInSeerr: (id: string, torrents: ReadonlyArray<string> = []) =>
        library.delete({
          params: { id },
          payload: { torrents: [...torrents], keepForNextSeasons: false, keepInSeerr: true }
        }),
      /** The writes, in order. */
      writes: () =>
        home.calls.filter((call) => call.method !== "GET").map((call) => `${call.service} ${call.method} ${call.path}`)
    }
  })

const deleteMovie = "radarr DELETE /api/v3/movie/12?deleteFiles=true&addImportExclusion=false"
const deleteSeries = "sonarr DELETE /api/v3/series/3?deleteFiles=true&addImportListExclusion=false"
const deleteTorrents = "qbittorrent POST /api/v2/torrents/delete"
const series = (status: string): Recording => ({
  json: (fixture("sonarr/series.json") as ReadonlyArray<object>).map((show) => ({ ...show, status }))
})

describe("GET /api/library/:id/deletion", () => {
  it.effect("a movie's torrents, its cross-seed with them, and the space each choice gives back", () =>
    Effect.gen(function*() {
      const { deletion, writes } = yield* phoneOn()
      const { torrents, ...rest } = yield* deletion("movie:12")
      expect(torrents.map((one) => one.torrent.hash)).toEqual([grabbed, crossSeed])
      expect(rest).toMatchObject({
        kind: "movie",
        sizeBytes: 100,
        torrentsCanGo: true,
        spaceBack: { leaveSeeding: 0, withTorrents: 100 },
        othersMaySeed: false,
        nextSeasons: false,
        seerr: true
      })
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no space said, and others may seed, when a client doesn't answer", () =>
    Effect.gen(function*() {
      const { deletion } = yield* phoneOn({}, { services: ["radarr", "qbittorrent", "deluge"] })
      const found = yield* deletion("movie:12")
      expect([found.spaceBack, found.othersMaySeed]).toEqual([undefined, true])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no other torrent to speak of without a download client", () =>
    Effect.gen(function*() {
      const { deletion } = yield* phoneOn({}, { services: ["radarr"] })
      expect(yield* deletion("movie:12")).toMatchObject({
        torrents: [],
        torrentsCanGo: false,
        othersMaySeed: false,
        seerr: false
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series can stay for its next seasons unless it's over", () =>
    Effect.gen(function*() {
      const going = yield* phoneOn({ "sonarr GET /api/v3/series": series("continuing") })
      expect((yield* going.deletion("series:3")).nextSeasons).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series that ended has none", () =>
    Effect.gen(function*() {
      const over = yield* phoneOn({ "sonarr GET /api/v3/series": series("ended") })
      expect((yield* over.deletion("series:3")).nextSeasons).toBe(false)
      const refused = yield* Effect.flip(over.remove("series:3", [], true))
      expect(refused).toMatchObject({ _tag: "CantDelete", message: "It's over: no season will come" })
      expect(inLanguage(refused.message, "fr")).toBe("Elle est terminée\u00a0: aucune saison ne viendra")
      const movie = yield* Effect.flip(over.remove("movie:12", [], true))
      expect(movie).toMatchObject({ _tag: "CantDelete", message: "A movie has no seasons" })
      expect(inLanguage(movie.message, "fr")).toBe("Un film n'a pas de saisons")
      expect(over.writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused while it downloads; another title's download doesn't count", () =>
    Effect.gen(function*() {
      const { deletion, remove, writes } = yield* phoneOn({
        "radarr GET /api/v3/queue": {
          json: { records: [{ id: 1, movieId: 12, trackedDownloadState: "downloading" }] }
        },
        "sonarr GET /api/v3/queue": { json: { records: [{ id: 2, seriesId: 99 }] } }
      })
      const refused = yield* Effect.flip(deletion("movie:12"))
      expect(refused).toMatchObject({
        _tag: "CantDelete",
        message: "Radarr still has a download of it in its queue: wait for it, or remove it first"
      })
      expect(inLanguage(refused.message, "fr")).toBe(
        "Radarr a encore un téléchargement de ce titre dans sa file\u00a0: attendez-le, ou retirez-le d'abord"
      )
      expect(yield* Effect.flip(remove("movie:12"))).toMatchObject({ _tag: "CantDelete" })
      expect(writes()).toEqual([])
      yield* deletion("series:3")
    }).pipe(Effect.provide(TestApp)))

  it.effect("not found: a title the library hasn't, a season Sonarr doesn't know, or an episode", () =>
    Effect.gen(function*() {
      const { deletion, remove } = yield* phoneOn()
      for (const id of ["movie:999", "series:3:s9", "series:3:s1:e1", "nonsense"]) {
        expect(yield* Effect.flip(deletion(id))).toMatchObject({ _tag: "NotFound" })
        expect(yield* Effect.flip(remove(id))).toMatchObject({ _tag: "NotFound" })
      }
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/library/:id/delete", () => {
  it.effect("leaving its torrents: out of Radarr, then Seerr; no torrent is touched", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn()
      expect(yield* remove("movie:12")).toEqual({ spaceBack: 0, notFollowed: [] })
      expect(writes()).toEqual([deleteMovie, "seerr DELETE /api/v1/media/77"])
      const marks = yield* (yield* DiskReadings).marks
      expect(marks[0]).toMatchObject({ kind: "gone", service: "radarr", detail: "Deleted · 2 torrents left" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("with its torrents: Radarr first, then only the title's, then Seerr", () =>
    Effect.gen(function*() {
      const { home, remove, writes } = yield* phoneOn()
      const chosen = [grabbed.toUpperCase(), crossSeed, unrelated]
      expect(yield* remove("movie:12", chosen)).toEqual({ spaceBack: 100, notFollowed: [] })
      expect(writes()).toEqual([deleteMovie, deleteTorrents, "seerr DELETE /api/v1/media/77"])
      const sent = JSON.stringify(home.calls.find((call) => call.path === "/api/v2/torrents/delete")!.body)
      expect([sent.includes(grabbed), sent.includes(crossSeed), sent.includes(unrelated)]).toEqual([true, true, false])
      const marks = yield* (yield* DiskReadings).marks
      expect(marks[0]).toMatchObject({ detail: "Deleted", bytes: 100 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the torrents the confirmation showed: one seen since stays, and no space is promised", () =>
    Effect.gen(function*() {
      const { home, remove } = yield* phoneOn()
      expect(yield* remove("movie:12", [grabbed])).toEqual({ notFollowed: [] })
      const sent = JSON.stringify(home.calls.find((call) => call.path === "/api/v2/torrents/delete")!.body)
      expect(sent.includes(crossSeed)).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  describe("the space back told by the library's own file", () => {
    const path = "/downloads/movies/Dune/film.mkv"
    const library = { "radarr GET /api/v3/moviefile": { json: [{ id: 120, movieId: 12, size: 100, path }] } }
    const noImport = { ...library, "radarr GET /api/v3/history/movie": { json: [] } }
    const lastMark = Effect.flatMap(DiskReadings, (readings) => Effect.map(readings.marks, (marks) => marks[0]))

    it.effect("no torrent, no other copy: all of it, on the confirmation, the answer and the mark", () =>
      Effect.gen(function*() {
        const { deletion, remove } = yield* phoneOn(noImport, { disk: { [path]: { id: "film", links: 1 } } })
        expect(yield* deletion("movie:12")).toMatchObject({
          torrents: [],
          spaceBack: { leaveSeeding: 100, withTorrents: 100 },
          othersMaySeed: false
        })
        expect(yield* remove("movie:12")).toEqual({ spaceBack: 100, notFollowed: [] })
        expect(yield* lastMark).toMatchObject({ kind: "gone", detail: "Deleted", bytes: 100 })
      }).pipe(Effect.provide(TestApp)))

    it.effect("its torrent gone from the download client: all of it too", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn(
          { ...library, "qbittorrent GET /api/v2/torrents/info": { json: [] } },
          { disk: { [path]: { id: "film", links: 1 } } }
        )
        expect(yield* remove("movie:12")).toEqual({ spaceBack: 100, notFollowed: [] })
      }).pipe(Effect.provide(TestApp)))

    it.effect("no other copy is sure even when a download client doesn't answer", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn(noImport, {
          services: ["radarr", "qbittorrent", "deluge"],
          disk: { [path]: { id: "film", links: 1 } }
        })
        expect(yield* remove("movie:12")).toEqual({ spaceBack: 100, notFollowed: [] })
      }).pipe(Effect.provide(TestApp)))

    it.effect("a copy no torrent of the title has: nothing back, and the mark says why", () =>
      Effect.gen(function*() {
        const { deletion, remove } = yield* phoneOn(noImport, { disk: { [path]: { id: "film", links: 2 } } })
        expect(yield* deletion("movie:12")).toMatchObject({
          spaceBack: { leaveSeeding: 0, withTorrents: 0 },
          othersMaySeed: true
        })
        expect(yield* remove("movie:12")).toEqual({ spaceBack: 0, notFollowed: [] })
        const mark = yield* lastMark
        expect(mark).toMatchObject({ detail: "Deleted · a copy left" })
        expect(mark).not.toHaveProperty("bytes")
      }).pipe(Effect.provide(TestApp)))

    it.effect("the torrent it was grabbed as gone, its cross-seeds found by the file they share", () =>
      Effect.gen(function*() {
        const { deletion, remove } = yield* phoneOn({
          ...library,
          "qbittorrent GET /api/v2/torrents/info": { json: [torrent(crossSeed, "cross"), torrent(unrelated, "other")] }
        }, {
          disk: {
            "/downloads/cross-seed/film.mkv": { id: "film", links: 2 },
            "/downloads/other.mkv": { id: "other", links: 1 },
            [path]: { id: "film", links: 2 }
          }
        })
        const found = yield* deletion("movie:12")
        expect(found.torrents.map((one) => one.torrent.hash)).toEqual([crossSeed])
        expect(found).toMatchObject({
          torrentsCanGo: true,
          spaceBack: { leaveSeeding: 0, withTorrents: 100 },
          othersMaySeed: false
        })
        expect(yield* remove("movie:12")).toEqual({ spaceBack: 0, notFollowed: [] })
        expect(yield* lastMark).toMatchObject({ detail: "Deleted · 1 torrent left" })
      }).pipe(Effect.provide(TestApp)))

    it.effect("imported by hand from a torrent: the torrent found, and the space back with it", () =>
      Effect.gen(function*() {
        const { deletion, remove } = yield* phoneOn(noImport, {
          disk: { ...hardlinked, [path]: { id: "film", links: 3 } }
        })
        expect((yield* deletion("movie:12")).torrents.map((one) => one.torrent.hash)).toEqual([grabbed, crossSeed])
        expect(yield* remove("movie:12", [grabbed, crossSeed])).toEqual({ spaceBack: 100, notFollowed: [] })
        expect(yield* lastMark).toMatchObject({ detail: "Deleted", bytes: 100 })
      }).pipe(Effect.provide(TestApp)))

    it.effect("hardlinked to its torrents: as they tell it", () =>
      Effect.gen(function*() {
        const { deletion, remove } = yield* phoneOn(library, {
          disk: { ...hardlinked, [path]: { id: "film", links: 3 } }
        })
        expect((yield* deletion("movie:12")).spaceBack).toEqual({ leaveSeeding: 0, withTorrents: 100 })
        expect(yield* remove("movie:12", [grabbed, crossSeed])).toEqual({ spaceBack: 100, notFollowed: [] })
      }).pipe(Effect.provide(TestApp)))

    it.effect("copied, and its torrents refused to go: the library's copy is back all the same", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn(
          { ...library, "qbittorrent POST /api/v2/torrents/delete": { status: 403, body: "Forbidden" } },
          {
            disk: {
              "/downloads/film.mkv": { id: "film", links: 2 },
              "/downloads/cross-seed/film.mkv": { id: "film", links: 2 },
              [path]: { id: "copy", links: 1 }
            }
          }
        )
        expect(yield* remove("movie:12", [grabbed, crossSeed])).toMatchObject({ spaceBack: 100 })
        expect(yield* lastMark).toMatchObject({ bytes: 100 })
      }).pipe(Effect.provide(TestApp)))

    it.effect("a library out of Quai Home's sight, and no torrent: no space said", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn(noImport)
        expect(yield* remove("movie:12")).toEqual({ notFollowed: [] })
        expect(yield* lastMark).not.toHaveProperty("bytes")
      }).pipe(Effect.provide(TestApp)))

    it.effect("a series: every file told, or none is", () =>
      Effect.gen(function*() {
        const files = {
          "sonarr GET /api/v3/episodefile": {
            json: [
              { id: 31, seasonNumber: 1, size: 60, path: "/downloads/shows/e1.mkv" },
              { id: 32, seasonNumber: 2, size: 40, path: "/downloads/shows/e2.mkv" }
            ]
          }
        }
        const seen = { "/downloads/shows/e1.mkv": { id: "e1", links: 1 } }
        const part = yield* phoneOn(files, { disk: seen })
        expect((yield* part.deletion("series:3")).spaceBack).toBeUndefined()
      }).pipe(Effect.provide(TestApp)))

    it.effect("a series whose files are the last copies: all of it", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn({
          "sonarr GET /api/v3/episodefile": {
            json: [
              { id: 31, seasonNumber: 1, size: 60, path: "/downloads/shows/e1.mkv" },
              { id: 32, seasonNumber: 2, size: 40, path: "/downloads/shows/e2.mkv" }
            ]
          }
        }, {
          disk: { "/downloads/shows/e1.mkv": { id: "e1", links: 1 }, "/downloads/shows/e2.mkv": { id: "e2", links: 1 } }
        })
        expect(yield* remove("series:3")).toEqual({ spaceBack: 100, notFollowed: [] })
      }).pipe(Effect.provide(TestApp)))
  })

  it.effect("refused by Radarr: nothing else goes", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn({
        "radarr DELETE /api/v3/movie/12": { status: 500, json: { message: "Database is locked" } }
      })
      expect(yield* Effect.flip(remove("movie:12", [grabbed, crossSeed]))).toMatchObject({
        _tag: "LibraryFailed",
        message: "Database is locked"
      })
      expect(writes()).toEqual([deleteMovie])
    }).pipe(Effect.provide(TestApp)))

  it.effect("says what didn't follow, and goes on", () =>
    Effect.gen(function*() {
      const { deletionLines, remove, writes } = yield* phoneOn({
        "qbittorrent POST /api/v2/torrents/delete": { status: 403, body: "Forbidden" },
        "seerr DELETE /api/v1/media/77": { status: 500, json: { message: "Failed to delete media" } }
      })
      const deleted = yield* remove("movie:12", [grabbed, crossSeed])
      expect(deleted).toEqual({
        notFollowed: [
          "qBittorrent still has 2 torrents: Forbidden",
          "Seerr still has its requests: Failed to delete media"
        ]
      })
      expect(inLanguageDeep(deleted, "fr").notFollowed).toEqual([
        "qBittorrent a encore 2 torrents\u00a0: Forbidden",
        "Seerr a encore ses demandes\u00a0: Failed to delete media"
      ])
      expect(writes()).toHaveLength(3)
      // Which of them went isn't sure: the mark doesn't count any.
      expect((yield* (yield* DiskReadings).marks)[0]).toMatchObject({ detail: "Deleted" })
      expect((yield* deletionLines()).filter((entry) => entry.source === "seerr")).toMatchObject([{
        kind: "library.delete.failed",
        deviceName: "iPhone de Julie",
        text: "Removed with its requests: Dune: Part Two: failed, Failed to delete media"
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused to an iPhone that doesn't sign its requests, from its confirmation on: nothing goes", () =>
    Effect.gen(function*() {
      const { deletion, remove, writes } = yield* phoneOn({}, { signs: false })
      const refused = {
        _tag: "CantDelete",
        message: "This iPhone was paired before its requests were signed. Pair it again to delete from it."
      }
      expect(yield* Effect.flip(deletion("movie:12"))).toMatchObject(refused)
      expect(yield* Effect.flip(remove("movie:12", [grabbed]))).toMatchObject(refused)
      expect(inLanguage((yield* Effect.flip(deletion("movie:12"))).message, "fr")).toBe(
        "Cet iPhone a été associé avant que ses requêtes soient signées. Associez-le de nouveau pour supprimer depuis celui-ci."
      )
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the app's Journal shows each step, and names the iPhone", () =>
    Effect.gen(function*() {
      const { deletionLines, remove } = yield* phoneOn()
      yield* remove("movie:12", [grabbed, crossSeed])
      const lines = yield* deletionLines()
      expect(lines.map((entry) => [entry.kind, entry.source, entry.deviceName])).toEqual([
        ["library.delete", "radarr", "iPhone de Julie"],
        ["library.delete", "qbittorrent", "iPhone de Julie"],
        ["library.delete", "seerr", "iPhone de Julie"]
      ])
      expect(lines.map((entry) => [entry.headline, entry.subline])).toEqual([
        ["Dune: Part Two", "Deleted with its files"],
        ["Dune: Part Two", "Removed 2 torrents"],
        ["Dune: Part Two", "Removed with its requests"]
      ])
      expect(lines.map((entry) => entry.text)).toEqual([
        "Deleted Dune: Part Two with its files from iPhone de Julie",
        "Removed 2 torrents with their files: Dune: Part Two",
        "Removed with its requests: Dune: Part Two"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("each step in French, its torrents counted", () =>
    Effect.gen(function*() {
      const { deletionLines, remove } = yield* phoneOn()
      yield* remove("movie:12", [grabbed, crossSeed])
      const lines = inLanguageDeep(yield* deletionLines(), "fr")
      expect(lines.map((entry) => [entry.text, entry.subline])).toEqual([
        ["Supprimé avec ses fichiers depuis iPhone de Julie\u00a0: Dune: Part Two", "Supprimé avec ses fichiers"],
        ["2 torrents retirés avec leurs fichiers\u00a0: Dune: Part Two", "2 torrents retirés"],
        ["Retiré avec ses demandes\u00a0: Dune: Part Two", "Retiré avec ses demandes"]
      ])
      const mark = (yield* (yield* DiskReadings).marks)[0]!
      expect(inLanguage(mark.detail, "fr")).toBe("Supprimé")
    }).pipe(Effect.provide(TestApp)))

  it.effect("one torrent alone is said in the singular, in English and in French", () =>
    Effect.gen(function*() {
      const { deletionLines, remove } = yield* phoneOn()
      yield* remove("movie:12", [grabbed])
      const [torrents] = (yield* deletionLines()).filter((entry) => entry.source === "qbittorrent")
      expect(torrents).toMatchObject({
        text: "Removed 1 torrent with their files: Dune: Part Two",
        subline: "Removed 1 torrent"
      })
      expect(inLanguageDeep(torrents, "fr")).toMatchObject({
        text: "1 torrent retiré avec ses fichiers\u00a0: Dune: Part Two",
        subline: "1 torrent retiré"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("left seeding, its torrents are in Free up space", () =>
    Effect.gen(function*() {
      const disk = { ...hardlinked }
      const { freeUpSpace, remove } = yield* phoneOn({
        "radarr DELETE /api/v3/movie/12": () => {
          // The library's link goes: the torrents' two are left.
          for (const path of ["/downloads/film.mkv", "/downloads/cross-seed/film.mkv"]) {
            disk[path] = { id: "film", links: 2 }
          }
          return { json: {} }
        }
      }, { disk })
      expect(yield* freeUpSpace()).toEqual([[unrelated]])
      yield* remove("movie:12")
      expect(yield* freeUpSpace()).toContainEqual([grabbed, crossSeed])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Free up space is outdated by the delete: nothing read for it until its next reader, who gets it", () =>
    Effect.gen(function*() {
      const disk = { ...hardlinked }
      const { freeUpSpaceKept, home, remove } = yield* phoneOn({
        "radarr DELETE /api/v3/movie/12": () => {
          for (const path of ["/downloads/film.mkv", "/downloads/cross-seed/film.mkv"]) {
            disk[path] = { id: "film", links: 2 }
          }
          return { json: {} }
        }
      }, { disk })
      expect(yield* freeUpSpaceKept()).toEqual([[unrelated]])
      yield* remove("movie:12")
      yield* settle
      const reads = home.calls.length
      yield* TestClock.adjust("1 minute")
      expect(home.calls.length).toBe(reads)
      // Within its 15 minutes, and not a pull: the list kept is from before the delete, never served.
      expect(yield* freeUpSpaceKept()).toContainEqual([grabbed, crossSeed])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its fix is gone from To fix as soon as it is deleted", () =>
    Effect.gen(function*() {
      const [movie] = fixture("radarr/movies.json") as ReadonlyArray<object>
      let held = true
      const { remove, toFix } = yield* phoneOn({
        "radarr GET /api/v3/movie": () => ({ json: held ? [{ ...movie, monitored: false, hasFile: false }] : [] }),
        "radarr GET /api/v3/wanted/missing": { json: { records: [] } },
        "radarr GET /api/v3/history/since": { json: [] },
        "radarr DELETE /api/v3/movie/12": () => {
          held = false
          return { json: {} }
        }
      }, { services: ["radarr"] })
      expect(yield* toFix()).toHaveLength(1)
      yield* remove("movie:12")
      expect(yield* toFix()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("kept in Seerr: out of the library with its torrents, Seerr neither read nor written", () =>
    Effect.gen(function*() {
      const { home, removeKeptInSeerr, writes } = yield* phoneOn()
      expect(yield* removeKeptInSeerr("movie:12", [grabbed, crossSeed])).toEqual({ spaceBack: 100, notFollowed: [] })
      expect(writes()).toEqual([deleteMovie, deleteTorrents])
      expect(home.calls.filter((call) => call.path === "/api/v1/movie/693134")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a whole series kept in Seerr leaves Sonarr all the same", () =>
    Effect.gen(function*() {
      const kept = yield* phoneOn()
      expect((yield* kept.removeKeptInSeerr("series:3")).notFollowed).toEqual([])
      expect(kept.writes()).toEqual([deleteSeries])
    }).pipe(Effect.provide(TestApp)))

  it.effect("without files, refused to stay in Seerr, which would never mark it as deleted: nothing goes", () =>
    Effect.gen(function*() {
      const { removeKeptInSeerr, writes } = yield* phoneOn({ "radarr GET /api/v3/moviefile": { json: [] } })
      const refused = yield* Effect.flip(removeKeptInSeerr("movie:12"))
      expect(refused).toMatchObject({
        _tag: "CantDelete",
        message: "It has no file any more: kept in Seerr, it would stay requested"
      })
      expect(inLanguage(refused.message, "fr")).toBe(
        "Ce titre n'a plus de fichier\u00a0: gardé dans Seerr, il y resterait demandé"
      )
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("kept in Seerr, in a home without one: nothing to say", () =>
    Effect.gen(function*() {
      const { removeKeptInSeerr, writes } = yield* phoneOn({}, { services: ["radarr", "qbittorrent"] })
      expect((yield* removeKeptInSeerr("movie:12")).notFollowed).toEqual([])
      expect(writes()).toEqual([deleteMovie])
    }).pipe(Effect.provide(TestApp)))

  it.effect("nothing to drop in Seerr, or no Seerr: nothing to say", () =>
    Effect.gen(function*() {
      const unknown = yield* phoneOn({ "seerr GET /api/v1/movie/693134": { json: { mediaInfo: null } } })
      expect((yield* unknown.remove("movie:12")).notFollowed).toEqual([])
      expect(unknown.writes()).toEqual([deleteMovie])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series whole, with its files", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn()
      expect(yield* remove("series:3")).toEqual({ notFollowed: [] })
      expect(writes()).toEqual([deleteSeries, "seerr DELETE /api/v1/media/78"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("kept for its next seasons: nothing aired monitored before its files go, and Seerr keeps it", () =>
    Effect.gen(function*() {
      const { deletionLines, home, remove, writes } = yield* phoneOn({
        "sonarr GET /api/v3/series": series("continuing")
      })
      expect(yield* remove("series:3", [], true)).toEqual({ notFollowed: [] })
      const lines = yield* deletionLines()
      expect(lines).toMatchObject([{
        text: "Deleted the files of Severance, kept for its next seasons, from iPhone de Julie",
        subline: "Files deleted",
        metadata: [{ label: "Kept", value: "For its next seasons" }]
      }])
      expect(inLanguageDeep(lines, "fr")).toMatchObject([{
        text: "Fichiers supprimés depuis iPhone de Julie, gardé pour ses prochaines saisons\u00a0: Severance",
        subline: "Fichiers supprimés",
        metadata: [{ label: "Gardé", value: "Pour ses prochaines saisons" }]
      }])
      expect(writes()).toEqual([
        "sonarr PUT /api/v3/series/editor",
        "sonarr POST /api/v3/seasonpass",
        "sonarr DELETE /api/v3/episodefile/bulk"
      ])
      expect(home.calls.filter((call) => call.method !== "GET").map((call) => call.body)).toEqual([
        { seriesIds: [3], monitored: true, monitorNewItems: "all" },
        { series: [{ id: 3, monitored: true }], monitoringOptions: { monitor: "future" } },
        { episodeFileIds: [31, 32] }
      ])
    }).pipe(Effect.provide(TestApp)))

  describe("its activities", () => {
    const media = (key: string, mediaType: "movie" | "series"): Subject => ({
      kind: "media",
      key,
      title: "On its way",
      mediaType
    })
    const running = Effect.map(
      Effect.flatMap(Activities, (engine) => engine.snapshot),
      (state) => [...state.activities.values()].map((activity) => activity.subjectKey)
    )

    it.effect("a movie searched for: its activity ends with it, another title's goes on", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn()
        const engine = yield* Activities
        yield* engine.handle({ type: "media.added", subject: media("movie:tmdb:693134", "movie") })
        yield* engine.handle({ type: "media.added", subject: media("movie:tmdb:1", "movie") })
        expect(yield* running).toEqual(["movie:tmdb:693134", "movie:tmdb:1"])
        yield* remove("movie:12")
        expect(yield* running).toEqual(["movie:tmdb:1"])
      }).pipe(Effect.provide(TestApp)))

    it.effect("a series kept for its next seasons: what its torrents brought ends too", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn({ "sonarr GET /api/v3/series": series("continuing") })
        const engine = yield* Activities
        yield* engine.handle({ type: "media.imported", subject: media("series:tvdb:371980:dl:abc", "series") })
        yield* remove("series:3", [], true)
        expect(yield* running).toEqual([])
      }).pipe(Effect.provide(TestApp)))

    it.effect("refused by Radarr: its activity goes on", () =>
      Effect.gen(function*() {
        const { remove } = yield* phoneOn({
          "radarr DELETE /api/v3/movie/12": { status: 500, json: { message: "No" } }
        })
        const engine = yield* Activities
        yield* engine.handle({ type: "media.added", subject: media("movie:tmdb:693134", "movie") })
        yield* Effect.flip(remove("movie:12"))
        expect(yield* running).toEqual(["movie:tmdb:693134"])
      }).pipe(Effect.provide(TestApp)))
  })

  it.effect("its files stay when Sonarr refuses to stop monitoring them", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn({
        "sonarr GET /api/v3/series": series("continuing"),
        "sonarr POST /api/v3/seasonpass": { status: 500, json: { message: "No" } }
      })
      yield* Effect.flip(remove("series:3", [], true))
      expect(writes().some((call) => call.includes("episodefile"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))
})

describe("one season of a series", () => {
  const stopMonitoring = "sonarr POST /api/v3/seasonpass"
  const deleteFiles = "sonarr DELETE /api/v3/episodefile/bulk"
  /** Season 1 in two files, one grabbed alone and one from a pack that brought season 2 too. */
  const withPack = {
    "sonarr GET /api/v3/episodefile": {
      json: [{ id: 31, seasonNumber: 1, size: 60 }, { id: 33, seasonNumber: 1, size: 20 }, {
        id: 32,
        seasonNumber: 2,
        size: 40
      }]
    },
    "sonarr GET /api/v3/history/series": {
      json: [
        imported(grabbed, 33, "/data/film.mkv"),
        imported(crossSeed, 31, "/data/s1.mkv"),
        imported(crossSeed, 32, "/data/s2.mkv")
      ]
    }
  }

  it.effect("its confirmation: its files alone, its series staying in Sonarr and in Seerr", () =>
    Effect.gen(function*() {
      const { deletion, writes } = yield* phoneOn({ "sonarr GET /api/v3/series": series("continuing") })
      expect(yield* deletion("series:3:s1")).toMatchObject({
        title: "Severance",
        kind: "series",
        season: 1,
        sizeBytes: 60,
        torrents: [],
        staying: [],
        nextSeasons: false,
        seerr: false
      })
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Sonarr stops monitoring it, then its files go: the series, its other season and Seerr untouched", () =>
    Effect.gen(function*() {
      const { deletionLines, home, remove, writes } = yield* phoneOn()
      expect(yield* remove("series:3:s1")).toEqual({ notFollowed: [] })
      expect(writes()).toEqual([stopMonitoring, deleteFiles])
      expect(home.calls.filter((call) => call.method !== "GET").map((call) => call.body)).toEqual([
        { series: [{ id: 3, seasons: [{ seasonNumber: 1, monitored: false }] }] },
        { episodeFileIds: [31] }
      ])
      expect(yield* deletionLines()).toMatchObject([{
        source: "sonarr",
        title: "Severance",
        text: "Deleted Severance · Season 1 with its files from iPhone de Julie"
      }])
      expect(inLanguageDeep(yield* deletionLines(), "fr")).toMatchObject([{
        headline: "Severance · Saison 1",
        text: "Supprimé avec ses fichiers depuis iPhone de Julie\u00a0: Severance · Saison 1"
      }])
      expect((yield* (yield* DiskReadings).marks)[0]).toMatchObject({
        kind: "gone",
        service: "sonarr",
        title: "Severance · Season 1"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the torrents that hold no other season may go: a pack keeps seeding, even when chosen", () =>
    Effect.gen(function*() {
      const { deletion, home, remove, writes } = yield* phoneOn(withPack)
      const found = yield* deletion("series:3:s1")
      expect(found.torrents.map((one) => [one.torrent.hash, one.seasons])).toEqual([[grabbed, [1]]])
      expect(found.staying?.map((one) => [one.torrent.hash, one.seasons])).toEqual([[crossSeed, [1, 2]]])
      expect([found.sizeBytes, found.torrentsCanGo]).toEqual([80, true])
      yield* remove("series:3:s1", [grabbed, crossSeed])
      expect(writes()).toEqual([stopMonitoring, deleteFiles, deleteTorrents])
      const sent = JSON.stringify(home.calls.find((call) => call.path === "/api/v2/torrents/delete")!.body)
      expect([sent.includes(grabbed), sent.includes(crossSeed)]).toEqual([true, false])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the space back is its own files': all of it when they are the last copies", () =>
    Effect.gen(function*() {
      const { deletion, remove } = yield* phoneOn({
        "sonarr GET /api/v3/episodefile": {
          json: [
            { id: 31, seasonNumber: 1, size: 60, path: "/downloads/shows/e1.mkv" },
            // Out of Quai Home's sight: another season's file doesn't make this one's unsure.
            { id: 32, seasonNumber: 2, size: 40, path: "/downloads/shows/e2.mkv" }
          ]
        }
      }, { disk: { "/downloads/shows/e1.mkv": { id: "e1", links: 1 } } })
      expect((yield* deletion("series:3:s1")).spaceBack).toEqual({ leaveSeeding: 60, withTorrents: 60 })
      expect(yield* remove("series:3:s1")).toEqual({ spaceBack: 60, notFollowed: [] })
      expect((yield* (yield* DiskReadings).marks)[0]).toMatchObject({ detail: "Deleted", bytes: 60 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the specials go the same way", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn({
        "sonarr GET /api/v3/episodefile": { json: [{ id: 30, seasonNumber: 0, size: 10 }] }
      })
      yield* remove("series:3:s0")
      expect(writes()).toEqual([stopMonitoring, deleteFiles])
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused while Sonarr still has episodes of it to download as they air", () =>
    Effect.gen(function*() {
      // Severance's S02E03 airs in 2027.
      yield* TestClock.setTime(Date.parse("2026-12-09T12:00:00Z"))
      const { deletion, remove, writes } = yield* phoneOn()
      const refused = {
        _tag: "CantDelete",
        message: "Season 2 isn't over: Sonarr would stop downloading its episodes to air"
      }
      expect(yield* Effect.flip(deletion("series:3:s2"))).toMatchObject(refused)
      expect(yield* Effect.flip(remove("series:3:s2"))).toMatchObject(refused)
      expect(inLanguage((yield* Effect.flip(deletion("series:3:s2"))).message, "fr")).toBe(
        "Saison 2\u00a0: tout n'est pas encore diffusé, Sonarr cesserait de télécharger ses épisodes à venir"
      )
      yield* deletion("series:3:s1")
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its episodes to air that Sonarr doesn't monitor are no reason to keep it", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2026-12-09T12:00:00Z"))
      const episodes = fixture("sonarr/episodes-severance.json") as ReadonlyArray<Record<string, unknown>>
      const { deletion } = yield* phoneOn({
        "sonarr GET /api/v3/episode": {
          json: episodes.map((one) => one["hasFile"] === true ? one : { ...one, monitored: false })
        }
      })
      expect((yield* deletion("series:3:s2")).sizeBytes).toBe(40)
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused without a file on disk, and with the choice to stay for its next seasons", () =>
    Effect.gen(function*() {
      const { deletion, remove, writes } = yield* phoneOn({ "sonarr GET /api/v3/series": series("continuing") })
      expect(yield* Effect.flip(deletion("series:3:s0"))).toMatchObject({
        _tag: "CantDelete",
        message: "Specials has no file on disk"
      })
      expect(yield* Effect.flip(remove("series:3:s1", [], true))).toMatchObject({
        _tag: "CantDelete",
        message: "A season's series stays in Sonarr as it is"
      })
      expect(inLanguage((yield* Effect.flip(deletion("series:3:s0"))).message, "fr"))
        .toBe("Épisodes spéciaux\u00a0: aucun fichier sur le disque")
      expect(inLanguage((yield* Effect.flip(remove("series:3:s1", [], true))).message, "fr"))
        .toBe("La série d'une saison reste dans Sonarr telle qu'elle est")
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  const downloading = (seasonNumber: number) => ({
    "sonarr GET /api/v3/queue": {
      json: { records: [{ id: 2, seriesId: 3, seasonNumber, trackedDownloadState: "downloading" }] }
    }
  })

  it.effect("refused while it downloads", () =>
    Effect.gen(function*() {
      const { deletion, remove, writes } = yield* phoneOn(downloading(1))
      expect(yield* Effect.flip(deletion("series:3:s1"))).toMatchObject({ _tag: "CantDelete" })
      expect(yield* Effect.flip(remove("series:3:s1"))).toMatchObject({ _tag: "CantDelete" })
      expect(writes()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("another season's download isn't in its way", () =>
    Effect.gen(function*() {
      const { deletion } = yield* phoneOn(downloading(2))
      expect((yield* deletion("series:3:s1")).season).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("its files stay when Sonarr refuses to stop monitoring it", () =>
    Effect.gen(function*() {
      const { remove, writes } = yield* phoneOn({ [stopMonitoring]: { status: 500, json: { message: "No" } } })
      expect(yield* Effect.flip(remove("series:3:s1"))).toMatchObject({ _tag: "LibraryFailed", message: "No" })
      expect(writes()).toEqual([stopMonitoring])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its series' activities go on", () =>
    Effect.gen(function*() {
      const { remove } = yield* phoneOn()
      const engine = yield* Activities
      const subject: Subject = { kind: "media", key: "series:tvdb:371980:dl:abc", title: "S2", mediaType: "series" }
      yield* engine.handle({ type: "media.imported", subject })
      yield* remove("series:3:s1")
      expect([...(yield* engine.snapshot).activities.values()].map((activity) => activity.subjectKey)).toEqual([
        "series:tvdb:371980:dl:abc"
      ])
    }).pipe(Effect.provide(TestApp)))
})
