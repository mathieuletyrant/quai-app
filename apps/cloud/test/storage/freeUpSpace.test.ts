import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { DiskReadings } from "@quai/domain/storage/DiskReadings.ts"
import { maxGrabLookbackMs } from "@quai/domain/upcoming/Upcoming.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { readFileSync } from "node:fs"
import { type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-07T10:00:00Z")

const routes: Readonly<Record<string, Recording>> = {
  "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-seeding-only.json",
  "qbittorrent GET /api/v2/torrents/files": "qbittorrent/torrent-files-up.json",
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "radarr GET /api/v3/history/since": "radarr/history-since.json",
  "sonarr GET /api/v3/history/since": "sonarr/history-since.json",
  "cleanuparr GET /api/configuration/download_cleaner": "cleanuparr/download-cleaner.json",
  "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup.json",
  "sonarr GET /api/v3/series/lookup": "sonarr/series-lookup.json",
  "qbittorrent POST /api/v2/torrents/delete": { status: 200, body: "" }
}
const torrentsInfo = JSON.parse(
  readFileSync(new URL("../fixtures/qbittorrent/torrents-seeding-only.json", import.meta.url), "utf8")
) as ReadonlyArray<Record<string, unknown>>

const services = ["radarr", "sonarr", "qbittorrent", "cleanuparr"] as const

const aboutTime = "98837c62eaa560c180fe34bd96c4af93cfc0c623"
const andor = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567"
const up = "4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f"
const upFolder = "5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80"

/** A paired iPhone's Storage routes, on a home answering `answer`. */
const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services: [...services], ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const client = yield* HttpApiTest.groups(QuaiApi, ["storage"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: client.storage }
  })

const deletes = (home: { readonly calls: ReadonlyArray<{ readonly method: string; readonly path: string }> }) =>
  home.calls.filter((call) => call.method === "POST" && call.path === "/api/v2/torrents/delete")

describe("GET /api/storage/seeding-only", () => {
  it.effect("the titles no longer in the library whose torrents only seed, cross-seeds together, largest first", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: {} })
      // Dune, Severance and The Bear are in the library; the Ubuntu image is no movie or series.
      expect(list.items.map((item) => [item.id, item.title, item.why, item.torrents.length])).toEqual([
        [andor, "Andor · Season 1", "unlinked", 2],
        [aboutTime, "About Time (2013)", "notInLibrary", 2],
        [up, "Up (2009)", "notInLibrary", 2]
      ])
      expect(list.items[1]?.torrents.map((torrent) => torrent.tracker)).toEqual(["tracker.c411.org", undefined])
      expect(list.sizeBytes).toBe(21_200_000_000 + 5_249_489_599 + 2_813_560_401)
      expect(list.unavailable).toEqual([])
      // Up's folder is within 1% of its .mkv: its files, read once, say it holds that file.
      expect(home.calls.filter((call) => call.path.startsWith("/api/v2/torrents/files")).map((call) => call.path))
        .toEqual([`/api/v2/torrents/files?hash=${upFolder}`])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the grabs read as far back as Quai looks: a torrent re-added to qBittorrent is newer there than its grab", () =>
    Effect.gen(function*() {
      // Moved from another client a week ago, grabbed by Radarr months before.
      const readded = [{ ...torrentsInfo[0], added_on: now / 1000 - 7 * 86400 }]
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/torrents/info": { json: readded } })
      })
      yield* api.seedingOnly({ query: {} })
      const since = encodeURIComponent(new Date(now - maxGrabLookbackMs).toISOString())
      expect(home.calls.filter((call) => call.path.startsWith("/api/v3/history/since")).map((call) => call.path))
        .toEqual([
          `/api/v3/history/since?date=${since}&eventType=grabbed`,
          `/api/v3/history/since?date=${since}&eventType=grabbed`
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("posters, for an app that asks: each title looked up by name, a movie's of its year", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      // Radarr finds About Time (2023) first: the release says 2013.
      expect(list.items.map((item) => [item.title, item.posterUrl])).toEqual([
        ["Andor · Season 1", "https://artworks.thetvdb.com/banners/v4/series/393189/posters/andor-poster.jpg"],
        ["About Time (2013)", "https://image.tmdb.org/t/p/original/iR1bVfURbN7r1C46WHFbwCkVve.jpg"],
        ["Up (2009)", "https://image.tmdb.org/t/p/original/mFvoEwSfLqbcWwFsDjQebn9bzFe.jpg"]
      ])
      expect(
        home.calls.filter((call) => call.path.includes("/lookup")).map((call) => `${call.service} ${call.path}`).sort()
      )
        .toEqual([
          "radarr /api/v3/movie/lookup?term=About%20Time",
          "radarr /api/v3/movie/lookup?term=Up",
          "sonarr /api/v3/series/lookup?term=Andor"
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no posters unless asked: an older app can't read them, and nothing is looked up", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: {} })
      expect(list.items.map((item) => "posterUrl" in item)).toEqual([false, false, false])
      expect(home.calls.filter((call) => call.path.includes("/lookup"))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a lookup that didn't answer: the title listed without its poster, nothing missing nor journaled", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "radarr GET /api/v3/movie/lookup": { status: 500 } })
      })
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      expect(list.items.map((item) => [item.title, item.posterUrl !== undefined])).toEqual([
        ["Andor · Season 1", true],
        ["About Time (2013)", false],
        ["Up (2009)", false]
      ])
      expect(list.unavailable).toEqual([])
      // Radarr answered every read of the library: a lookup isn't its health, nothing journaled.
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "service.unavailable")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a folder's files not read: listed apart from the file it may hold, nothing missing", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/torrents/files": { status: 500 } })
      })
      const list = yield* api.seedingOnly({ query: {} })
      expect(list.items.filter((item) => item.title === "Up (2009)").map((item) => item.id)).toEqual([upFolder, up])
      expect(list.unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr or Sonarr not answering: nothing listed, Quai can't be sure", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "radarr GET /api/v3/movie": { status: 500 } })
      })
      expect(yield* api.seedingOnly({ query: {} })).toEqual({ items: [], sizeBytes: 0, unavailable: ["radarr"] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("qBittorrent not reached: nothing to list, nothing missing", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "sonarr"], answer: recordedHome(routes) })
      expect(yield* api.seedingOnly({ query: {} })).toEqual({ items: [], sizeBytes: 0, unavailable: [] })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Cleanuparr not answering: listed without its unlinked category, and said", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "cleanuparr GET /api/configuration/download_cleaner": { status: 500 } })
      })
      const list = yield* api.seedingOnly({ query: {} })
      // Andor is no title of the library either: listed all the same, for that.
      expect(list.items.map((item) => [item.title, item.why])).toEqual([
        ["Andor · Season 1", "notInLibrary"],
        ["About Time (2013)", "notInLibrary"],
        ["Up (2009)", "notInLibrary"]
      ])
      expect(list.unavailable).toEqual(["cleanuparr"])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/storage/seeding-only/remove", () => {
  it.effect("every torrent of the titles chosen, with their files, in one call; the space back, in the journal", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const freed = yield* api.removeSeedingOnly({ payload: { ids: [aboutTime, andor, aboutTime] } })
      expect(freed).toEqual({ torrents: 4, sizeBytes: 21_200_000_000 + 5_249_489_599 })
      expect(deletes(home)).toMatchObject([{
        service: "qbittorrent",
        body: {
          hashes: [
            "ac864973b4de4aaa51ff428870b97bb43517a778",
            aboutTime,
            andor,
            "1b2c3d4e5f60718293a4b5c6d7e8f90123456789"
          ].join("|"),
          deleteFiles: "true"
        }
      }])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({
        level: "info",
        source: "qbittorrent",
        kind: "storage.freeUpSpace",
        text: "Removed 4 torrents that only seeded: About Time (2013) and Andor · Season 1 · 26 GB back",
        deviceName: "iPhone"
      })
      // Each title a gone mark on every media disk, its space back beside it.
      const marks = yield* (yield* DiskReadings).marks
      expect(marks.map((mark) => [mark.kind, mark.service, mark.title, mark.detail, mark.bytes, mark.at, mark.holds]))
        .toEqual(expect.arrayContaining([
          ["gone", "qbittorrent", "About Time (2013)", "Free up space", 5_249_489_599, now, undefined],
          ["gone", "qbittorrent", "Andor · Season 1", "Free up space", 21_200_000_000, now, undefined]
        ]))
      expect(marks).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a cross-seed under another name goes with it: the .mkv and the folder holding it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      expect(yield* api.removeSeedingOnly({ payload: { ids: [up] } })).toEqual({
        torrents: 2,
        sizeBytes: 2_813_560_401
      })
      expect(deletes(home)).toMatchObject([{ body: { hashes: `${up}|${upFolder}`, deleteFiles: "true" } }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("two items of one title: one mark, with the space of both", () =>
    Effect.gen(function*() {
      // Up's folder unread: it and its .mkv are listed apart, both "Up (2009)".
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/torrents/files": { status: 500 } })
      })
      yield* api.removeSeedingOnly({ payload: { ids: [up, upFolder] } })
      const marks = yield* (yield* DiskReadings).marks
      expect(marks.map((mark) => [mark.title, mark.bytes])).toEqual([["Up (2009)", 2_811_140_526 + 2_813_560_401]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an id no longer listed: a 404, and nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime, "d1e2f3a4"] } }))
      expect(error._tag).toBe("NotFound")
      expect(deletes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr not answering: refused, nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, { "radarr GET /api/v3/movie": { status: 500 } })
      })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "radarr didn't answer" })
      expect(deletes(home)).toEqual([])
      expect(yield* (yield* DiskReadings).marks).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("qBittorrent not reached: refused for that, not a 404, and nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "sonarr"], answer: recordedHome(routes) })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "qbittorrent isn't reached" })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("qBittorrent refusing: a FreeUpSpaceFailed, and a warning in the journal", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent POST /api/v2/torrents/delete": { status: 403, body: "Forbidden" } })
      })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime] } }))
      expect(error._tag).toBe("FreeUpSpaceFailed")
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ level: "warn", kind: "storage.freeUpSpace.failed" })
      // Nothing went: no mark.
      expect(yield* (yield* DiskReadings).marks).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no id: refused by the contract", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [] } }))
      expect(error._tag).not.toBe("FreeUpSpaceFailed")
      expect(deletes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
