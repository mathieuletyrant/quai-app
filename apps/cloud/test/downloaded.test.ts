import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import type { DeletedFiles, LibraryImports } from "@quai/domain/integrations/arr.ts"
import { downloadedSince, downloadedTitles } from "@quai/domain/library/Downloaded.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { historySince, makeFakeHome, recordedHome } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const seconds = (date: string) => Date.parse(date) / 1000

const movie = (movieId: number, date: string): LibraryImports[number] => ({ movieId, date })
const episode = (episodeId: number, date: string, seriesId = 7, seasonNumber = 2): LibraryImports[number] => ({
  seriesId,
  episodeId,
  date,
  episode: { seasonNumber, episodeNumber: episodeId }
})
const deleted = (ids: { readonly movieId?: number; readonly episodeId?: number }, date: string, reason: string) => ({
  ...ids,
  date,
  data: { reason }
})
const titles = (imports: LibraryImports, gone: DeletedFiles = []) => downloadedTitles(imports, gone)

describe("the titles downloaded", () => {
  it("a movie, at the date its file arrived", () => {
    expect(titles([movie(12, "2026-11-20T10:00:00Z")])).toEqual([{
      id: "movie:12",
      at: seconds("2026-11-20T10:00:00Z")
    }])
    expect(titles([])).toEqual([])
  })

  it("a series once, with the episode that arrived last", () => {
    expect(titles([episode(4, "2026-11-13T10:00:00Z"), episode(5, "2026-11-20T10:00:00Z")])).toEqual([
      { id: "series:7", at: seconds("2026-11-20T10:00:00Z"), episodes: { count: 1, only: { season: 2, episode: 5 } } }
    ])
  })

  it("counts the episodes that arrived together, each once, none from more than 12 hours before", () => {
    const rows = [
      episode(1, "2026-11-19T21:59:59Z"),
      episode(2, "2026-11-19T22:00:00Z"),
      episode(3, "2026-11-20T09:00:00Z"),
      episode(3, "2026-11-20T10:00:00Z")
    ]
    expect(titles(rows)[0]?.episodes).toEqual({ count: 2 })
  })

  it("an episode Sonarr doesn't number is counted, not named", () => {
    expect(
      titles([{ seriesId: 7, episodeId: 5, date: "2026-11-20T10:00:00Z", episode: { seasonNumber: 2 } }])[0]?.episodes
    )
      .toEqual({ count: 1 })
  })

  it("leaves out a file that replaced another, even in the same second", () => {
    const at = "2026-11-20T10:00:00Z"
    expect(titles([movie(12, at)], [deleted({ movieId: 12 }, at, "Upgrade")])).toEqual([])
  })

  it("keeps the first arrival's date once a better file replaced it", () => {
    expect(titles(
      [movie(12, "2026-11-20T10:00:00Z"), movie(12, "2026-11-10T10:00:00Z")],
      [deleted({ movieId: 12 }, "2026-11-20T09:59:58Z", "Upgrade")]
    )).toEqual([{ id: "movie:12", at: seconds("2026-11-10T10:00:00Z") }])
  })

  it("arrives when the better file its own was deleted for never came, not when it took hours to copy", () => {
    const gone = [deleted({ movieId: 12 }, "2026-11-20T04:00:00Z", "Upgrade")]
    expect(titles([movie(12, "2026-11-20T10:00:00Z")], gone)).toEqual([])
    expect(titles([movie(12, "2026-11-20T10:00:01Z")], gone)).toHaveLength(1)
  })

  it("a title downloaded again after its file was deleted, by hand or from the disk, arrived", () => {
    for (const reason of ["Manual", "MissingFromDisk"]) {
      expect(titles([movie(12, "2026-11-20T10:00:00Z")], [deleted({ movieId: 12 }, "2026-11-19T10:00:00Z", reason)]))
        .toHaveLength(1)
    }
  })

  it("another title's replaced file changes nothing, nor does a row of no title or no date", () => {
    expect(
      titles(
        [movie(12, "2026-11-20T10:00:00Z"), { date: "2026-11-20T10:00:00Z" }, movie(13, "never")],
        [deleted({ movieId: 14 }, "2026-11-20T09:00:00Z", "Upgrade")]
      ).map(({ id }) => id)
    ).toEqual(["movie:12"])
  })

  it("asks for the same 30 days within the hour", () => {
    const now = Date.parse("2026-11-20T10:05:00Z")
    expect(downloadedSince(now)).toBe(Date.parse("2026-10-21T10:00:00Z"))
    expect(downloadedSince(now + 50 * 60_000)).toBe(downloadedSince(now))
  })
})

const phoneOn = (routes: Parameters<typeof recordedHome>[0]) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ answer: recordedHome(routes) })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    return yield* HttpApiTest.groups(QuaiApi, ["library"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
  })

const imported = "downloadFolderImported"
const radarr = historySince<{ readonly eventType: string }>([
  { ...movie(12, "2026-11-18T10:00:00Z"), eventType: imported },
  { ...movie(13, "2026-11-20T10:00:00Z"), eventType: imported },
  { ...deleted({ movieId: 13 }, "2026-11-20T09:59:59Z", "Upgrade"), eventType: "movieFileDeleted" }
])
const sonarr = historySince([{ ...episode(5, "2026-11-19T10:00:00Z"), eventType: imported }])

describe("GET /api/library/downloaded", () => {
  it.effect("movies and series together, last arrived first", () =>
    Effect.gen(function*() {
      const api = yield* phoneOn({
        "radarr GET /api/v3/history/since": radarr,
        "sonarr GET /api/v3/history/since": sonarr
      })
      const { items, unavailable } = yield* api.library.downloaded()
      expect(items.map(({ id }) => id)).toEqual(["series:7", "movie:12"])
      expect(unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that doesn't answer is said, the other's titles still there", () =>
    Effect.gen(function*() {
      const api = yield* phoneOn({
        "radarr GET /api/v3/history/since": { status: 500 },
        "sonarr GET /api/v3/history/since": sonarr
      })
      const { items, unavailable } = yield* api.library.downloaded()
      expect(items.map(({ id }) => id)).toEqual(["series:7"])
      expect(unavailable).toEqual(["radarr"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("without the files replaced, that service's titles aren't guessed", () =>
    Effect.gen(function*() {
      const api = yield* phoneOn({
        "radarr GET /api/v3/history/since": (call) =>
          call.path.includes("movieFileDeleted") ? { status: 500 } : { json: [movie(12, "2026-11-18T10:00:00Z")] },
        "sonarr GET /api/v3/history/since": sonarr
      })
      const { items, unavailable } = yield* api.library.downloaded()
      expect(items.map(({ id }) => id)).toEqual(["series:7"])
      expect(unavailable).toEqual(["radarr"])
    }).pipe(Effect.provide(TestApp)))
})
