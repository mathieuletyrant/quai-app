import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, inLanguage, QuaiApi, type SeedingOnly } from "@quai/api"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { DiskReadings } from "@quai/domain/storage/DiskReadings.ts"
import { FreeUpSpace } from "@quai/domain/storage/FreeUpSpace.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import {
  type Answer,
  type Call,
  type FakeHomeOptions,
  makeFakeHome,
  recordedHome,
  type Recording,
  transmissionRoute,
  transmissionRpc
} from "../fakeHome.ts"
import { fixture, fixtureText } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-07T10:00:00Z")

const dune = "d1e2f3a4b5c6d7e8f90112233445566778899aab"
const aboutTime = "98837c62eaa560c180fe34bd96c4af93cfc0c623"
const aboutTimeCrossSeed = "ac864973b4de4aaa51ff428870b97bb43517a778"
const andor = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567"
const andorCrossSeed = "1b2c3d4e5f60718293a4b5c6d7e8f90123456789"
const up = "4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f"
const upFolder = "5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80"
const theBear = "f60718293a4b5c6d7e8f90123456789012345678"
const severance = "2c3d4e5f60718293a4b5c6d7e8f9012345678901"
const ubuntu = "3d4e5f60718293a4b5c6d7e8f90123456789012a"

const upRelease = "Up (2009) MULTi VF2 [1080p] BluRay x264-PopHD"
const aboutTimeFile = "About Time 2013 MULTi VFF 1080p BluRay AC3 x265-Winks.mkv"
const andorFile = "Andor.S01.MULTi.1080p.WEB.H264-GRP/Andor.S01E01.mkv"

/** Each torrent's files, as qBittorrent names them under its save path (`/downloads/complete/`). */
const torrentFiles: Readonly<Record<string, ReadonlyArray<string>>> = {
  [dune]: ["Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED/Dune.Part.Two.mkv"],
  [aboutTime]: [aboutTimeFile],
  [aboutTimeCrossSeed]: [aboutTimeFile],
  [up]: [`${upRelease}.mkv`],
  [upFolder]: [`${upRelease}/${upRelease}.mkv`, `${upRelease}/${upRelease}.nfo`],
  [andor]: [andorFile],
  [andorCrossSeed]: [andorFile],
  [theBear]: ["The.Bear.S03E05.1080p.WEB.h264-ETHEL.mkv"],
  [severance]: ["Severance.S01.MULTi.1080p.WEB.H264-MASKED/Severance.S01E01.mkv"],
  [ubuntu]: ["ubuntu-24.04.1-desktop-amd64.iso"]
}
const filesOf = (call: Call): Answer => {
  const hash = new URLSearchParams(call.path.split("?")[1]).get("hash") ?? ""
  const names = torrentFiles[hash]
  return names === undefined ? { status: 404 } : { json: names.map((name) => ({ name, size: 1 })) }
}

const at = (name: string) => `/downloads/complete/${name}`
/**
 * The disk: Dune and The Bear imported (a link more), Up's .mkv linked to its folder's, the others
 * seeded alone; Ubuntu's image out of Quai Home's sight.
 */
const disk: FakeHomeOptions["disk"] = {
  [at(torrentFiles[dune]![0]!)]: { id: "dune", links: 2 },
  [at(aboutTimeFile)]: { id: "about-time", links: 1 },
  [at(`${upRelease}.mkv`)]: { id: "up", links: 2 },
  [at(`${upRelease}/${upRelease}.mkv`)]: { id: "up", links: 2 },
  [at(`${upRelease}/${upRelease}.nfo`)]: { id: "up-nfo", links: 1 },
  [at(andorFile)]: { id: "andor", links: 1 },
  [at(torrentFiles[theBear]![0]!)]: { id: "the-bear", links: 2 },
  [at(torrentFiles[severance]![0]!)]: { id: "severance", links: 1 }
}

const routes: Readonly<Record<string, Recording>> = {
  "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-seeding-only.json",
  "qbittorrent GET /api/v2/torrents/files": filesOf,
  // Severance waits on an import: Sonarr still has it in its queue.
  "radarr GET /api/v3/queue": { json: { records: [] } },
  "sonarr GET /api/v3/queue": { json: { records: [{ id: 1, downloadId: severance.toUpperCase() }] } },
  "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup.json",
  "sonarr GET /api/v3/series/lookup": "sonarr/series-lookup.json",
  "qbittorrent POST /api/v2/torrents/delete": { status: 200, body: "" }
}
const services = ["radarr", "sonarr", "qbittorrent"] as const

/** A paired iPhone's Storage routes, on a home answering `answer`. */
const phoneOn = (options: FakeHomeOptions, app: "current" | "before" = "current") =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services: [...services], disk, ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const client = yield* HttpApiTest.groups(QuaiApi, ["storage"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(
          // The app says what it reads; one from before the later download clients says nothing.
          app === "before"
            ? HttpClientRequest.bearerToken(request, token)
            : HttpClientRequest.setHeader(
              HttpClientRequest.bearerToken(request, token),
              appReadsHeader,
              appReads.downloadClients
            )
        )))
    )
    return { home, api: client.storage }
  })

const deletes = (home: { readonly calls: ReadonlyArray<{ readonly method: string; readonly path: string }> }) =>
  home.calls.filter((call) => call.method === "POST" && call.path === "/api/v2/torrents/delete")

describe("GET /api/storage/seeding-only", () => {
  it.effect("the torrents whose files no title links any more, cross-seeds together, largest first", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: {} })
      // Dune and The Bear are imported; Severance waits in Sonarr's queue; Ubuntu's image isn't seen.
      expect(list.items.map((item) => [item.id, item.title, item.torrents.map((torrent) => torrent.hash)])).toEqual([
        [andor, "Andor · Season 1", [andor, andorCrossSeed]],
        [aboutTime, "About Time (2013)", [aboutTimeCrossSeed, aboutTime]],
        [up, "Up (2009)", [up, upFolder]]
      ])
      expect(list.items.map((item) => item.why)).toEqual(["notInLibrary", "notInLibrary", "notInLibrary"])
      expect(list.items[1]?.torrents.map((torrent) => torrent.tracker)).toEqual(["tracker.c411.org", undefined])
      expect(list.sizeBytes).toBe(21_200_000_000 + 5_249_489_599 + 2_813_560_401)
      expect(list.unavailable).toEqual([])
      // Every file looked at in one go, at the path qBittorrent has it.
      const looked = home.received.flatMap((use) => use._tag === "FilesRead" ? [use.paths] : [])
      expect(looked).toHaveLength(1)
      expect(looked[0]).toContain(at(`${upRelease}/${upRelease}.nfo`))
    }).pipe(Effect.provide(TestApp)))

  it.effect("each torrent's files read once: a torrent's files don't change", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.seedingOnly({ query: {} })
      yield* api.seedingOnly({ query: {} })
      const reads = home.calls.filter((call) => call.path.startsWith("/api/v2/torrents/files"))
      expect(reads).toHaveLength(Object.keys(torrentFiles).length)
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

  it.effect("each title looked up once: a poster doesn't change, and the list comes back without waiting on TMDB", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const first = yield* api.seedingOnly({ query: { with: "posters" } })
      // Past the minute the app's screens are served the same answers.
      yield* TestClock.adjust("2 minutes")
      const again = yield* api.seedingOnly({ query: { with: "posters", read: "now" } })
      expect(again.items.map((item) => item.posterUrl)).toEqual(first.items.map((item) => item.posterUrl))
      expect(home.calls.filter((call) => call.path.includes("/lookup"))).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a title found without a poster isn't looked up again either", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, { "radarr GET /api/v3/movie/lookup": { json: [] } })
      })
      yield* api.seedingOnly({ query: { with: "posters" } })
      yield* TestClock.adjust("2 minutes")
      const again = yield* api.seedingOnly({ query: { with: "posters", read: "now" } })
      expect(again.items.map((item) => [item.title, item.posterUrl !== undefined])).toEqual([
        ["Andor · Season 1", true],
        ["About Time (2013)", false],
        ["Up (2009)", false]
      ])
      expect(home.calls.filter((call) => call.path.includes("/lookup"))).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a lookup that didn't answer is asked again next time, and its poster then shows", () =>
    Effect.gen(function*() {
      let answers = 0
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, {
          "radarr GET /api/v3/movie/lookup": () =>
            answers++ < 2 ? { status: 500 } : { json: fixture("radarr/movie-lookup.json") }
        })
      })
      const first = yield* api.seedingOnly({ query: { with: "posters" } })
      yield* TestClock.adjust("2 minutes")
      const again = yield* api.seedingOnly({ query: { with: "posters", read: "now" } })
      expect(first.items.map((item) => item.posterUrl !== undefined)).toEqual([true, false, false])
      expect(again.items.map((item) => item.posterUrl !== undefined)).toEqual([true, true, true])
      expect(home.calls.filter((call) => call.service === "radarr" && call.path.includes("/lookup"))).toHaveLength(4)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no posters unless asked: an older app can't read them", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: {} })
      expect(list.items.map((item) => "posterUrl" in item)).toEqual([false, false, false])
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
      // Radarr answered its queue: a lookup isn't its health, nothing journaled.
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "service.unavailable")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the downloads not mounted in Quai Home: nothing listed, nothing removed on a guess", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ disk: {}, answer: recordedHome(routes) })
      expect(yield* api.seedingOnly({ query: {} })).toEqual({ items: [], sizeBytes: 0, unavailable: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a folder's files that didn't come back: it isn't listed, nor the cross-seed linked to it; asked again next time", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, {
          "qbittorrent GET /api/v2/torrents/files": (call) =>
            call.path.includes(upFolder) ? { status: 500 } : filesOf(call)
        })
      })
      const list = yield* api.seedingOnly({ query: {} })
      expect(list.items.map((item) => item.title)).toEqual(["Andor · Season 1", "About Time (2013)"])
      expect(list.unavailable).toEqual([])
      yield* api.seedingOnly({ query: { read: "now" } })
      expect(home.calls.filter((call) => call.path.includes(`hash=${upFolder}`))).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a queue that didn't answer: nothing listed, an import may wait on any of them", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes, { "radarr GET /api/v3/queue": { status: 500 } }) })
      expect(yield* api.seedingOnly({ query: {} })).toEqual({ items: [], sizeBytes: 0, unavailable: ["radarr"] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("no Sonarr: only qBittorrent and Radarr's queue are needed", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "qbittorrent"], answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: {} })
      // Nothing tells Severance waits on an import now: it only seeds.
      expect(list.items.map((item) => inLanguage(item.title, "en"))).toContain("Severance · Season 1")
      expect(home.calls.filter((call) => call.service === "sonarr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no Sonarr, posters asked: no series looked up, listed without its poster", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "qbittorrent"], answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      const severanceItem = list.items.find((item) => inLanguage(item.title, "en") === "Severance · Season 1")
      expect(severanceItem).toBeDefined()
      expect([severanceItem?.posterUrl, home.calls.filter((call) => call.service === "sonarr")]).toEqual([
        undefined,
        []
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("qBittorrent not reached: nothing to list, nothing missing", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "sonarr"], answer: recordedHome(routes) })
      expect(yield* api.seedingOnly({ query: {} })).toEqual({ items: [], sizeBytes: 0, unavailable: [] })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

/** An iPhone reading the list: worked out when none is kept, or the one kept is past its 15 minutes. */
const read = Effect.flatMap(
  FreeUpSpace,
  (space) => space.list({ posters: true, checkedAt: true, since: true, seedTime: true, now: false })
)

describe("the list worked out when read, kept 15 minutes", () => {
  /** What the app reads of the stack for the list: qBittorrent's torrents and files, the queues, the lookups. */
  const stackReads = (home: { readonly calls: ReadonlyArray<Call> }) =>
    home.calls.filter((call) => call.method === "GET").length

  it.effect("served at once, posters included, once checked: nothing read of the stack", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      // Past the minute the app's screens are served the same answers.
      yield* TestClock.adjust("14 minutes")
      const before = stackReads(home)
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      expect(list.items.map((item) => [item.title, item.posterUrl !== undefined])).toEqual([
        ["Andor · Season 1", true],
        ["About Time (2013)", true],
        ["Up (2009)", true]
      ])
      expect(stackReads(home)).toBe(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app that can't read posters gets the list kept without them", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      const list = yield* api.seedingOnly({ query: {} })
      expect(list.items.map((item) => "posterUrl" in item)).toEqual([false, false, false])
      expect(list.sizeBytes).toBeGreaterThan(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pull works it out now: a title gone from qBittorrent since isn't listed", () =>
    Effect.gen(function*() {
      let torrents = fixture("qbittorrent/torrents-seeding-only.json") as ReadonlyArray<{ readonly hash: string }>
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/torrents/info": () => ({ json: torrents }) })
      })
      yield* read
      torrents = torrents.filter((torrent) => torrent.hash !== up && torrent.hash !== upFolder)
      yield* TestClock.adjust("2 minutes")
      expect((yield* api.seedingOnly({ query: {} })).items.map((item) => item.title)).toContain("Up (2009)")
      const pulled = yield* api.seedingOnly({ query: { with: "posters", read: "now" } })
      expect(pulled.items.map((item) => item.title)).toEqual(["Andor · Season 1", "About Time (2013)"])
      // Kept: the next app opening the sheet sees it too.
      expect((yield* api.seedingOnly({ query: {} })).items.map((item) => item.title)).toEqual(
        ["Andor · Season 1", "About Time (2013)"]
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("when it was checked, for an app that asks: the time of the check, not of the read", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      yield* TestClock.adjust("4 minutes")
      expect((yield* api.seedingOnly({ query: { with: "posters", checked: "at" } })).checkedAt).toBe(now)
      const pulled = yield* api.seedingOnly({ query: { with: "posters", read: "now", checked: "at" } })
      expect(pulled.checkedAt).toBe(now + 4 * 60_000)
    }).pipe(Effect.provide(TestApp)))

  it.effect("each torrent's seed time, for an app that asks: a cross-seed added later has seeded less", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      const seedTimes = (list: typeof SeedingOnly.Type) =>
        list.items.map((item) => [item.title, item.torrents.map((torrent) => torrent.seedingSeconds)])
      const expected = [
        ["Andor · Season 1", [3_400_000, 3_400_000]],
        ["About Time (2013)", [259_200, 3_400_000]],
        ["Up (2009)", [3_400_000, 3_400_000]]
      ]
      expect(seedTimes(yield* api.seedingOnly({ query: { with: "posters", seed: "time" } }))).toEqual(expected)
      expect(seedTimes(yield* api.seedingOnly({ query: { read: "now", seed: "time" } }))).toEqual(expected)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no seed time unless asked: an older app can't read it", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      for (const query of [{ with: "posters" }, { read: "now" }] as const) {
        const torrents = (yield* api.seedingOnly({ query })).items.flatMap((item) => item.torrents)
        expect(torrents.length).toBeGreaterThan(0)
        expect(torrents.some((torrent) => "seedingSeconds" in torrent)).toBe(false)
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("no time of the check unless asked: an older app can't read it", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      expect("checkedAt" in (yield* api.seedingOnly({ query: { with: "posters" } }))).toBe(false)
      expect("checkedAt" in (yield* api.seedingOnly({ query: { read: "now" } }))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a check that found nothing to list still says when", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ disk: {}, answer: recordedHome(routes) })
      yield* read
      expect(yield* api.seedingOnly({ query: { checked: "at" } })).toEqual({
        items: [],
        sizeBytes: 0,
        unavailable: [],
        checkedAt: now
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a check missed (Quai Home offline): past 15 minutes, worked out on the read", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      yield* TestClock.adjust("15 minutes")
      const before = stackReads(home)
      yield* api.seedingOnly({ query: { with: "posters" } })
      expect(stackReads(home)).toBeGreaterThan(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that didn't answer: the titles of the check before, with since when", () =>
    Effect.gen(function*() {
      let queueDown = false
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, {
          "radarr GET /api/v3/queue": () => queueDown ? { status: 500 } : { json: { records: [] } }
        })
      })
      yield* read
      queueDown = true
      yield* TestClock.adjust("15 minutes")
      yield* read
      const kept = yield* api.seedingOnly({ query: { with: "posters", unavailable: "since" } })
      expect([kept.unavailable, kept.items.length, kept.unavailableSince]).toEqual([
        ["radarr"],
        3,
        [{ service: "radarr", since: (now + 15 * 60_000) / 1000 }]
      ])
      // Not asked, not sent: an older app can't read it.
      expect("unavailableSince" in (yield* api.seedingOnly({ query: { with: "posters" } }))).toBe(false)
      queueDown = false
      const back = yield* api.seedingOnly({ query: { with: "posters", read: "now", unavailable: "since" } })
      expect([back.unavailable, back.items.length, back.unavailableSince]).toEqual([[], 3, undefined])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that didn't answer the first check: nothing listed, Quai can't be sure", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes, { "radarr GET /api/v3/queue": { status: 500 } }) })
      yield* read
      const list = yield* api.seedingOnly({ query: { unavailable: "since" } })
      expect(list).toEqual({
        items: [],
        sizeBytes: 0,
        unavailable: ["radarr"],
        unavailableSince: [{ service: "radarr", since: now / 1000 }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a check without qBittorrent reached isn't kept: once it is, the read lists what only seeds", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "sonarr"], answer: recordedHome(routes) })
      yield* read
      yield* home.servicesChanged([...services])
      yield* TestClock.adjust("2 minutes")
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      expect(list.items.map((item) => item.title)).toEqual(["Andor · Season 1", "About Time (2013)", "Up (2009)"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no check yet (Quai Home just started): worked out on the read, and kept", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.seedingOnly({ query: { with: "posters" } })
      yield* TestClock.adjust("5 minutes")
      const before = stackReads(home)
      yield* api.seedingOnly({ query: { with: "posters" } })
      expect(stackReads(home)).toBe(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("without posters and nothing kept: worked out with them all the same, for the next app", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.seedingOnly({ query: {} })
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      expect(list.items.every((item) => item.posterUrl !== undefined)).toBe(true)
      expect(home.calls.filter((call) => call.path.includes("/lookup"))).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: the read fails, nothing is kept, and the next one works it out", () =>
    Effect.gen(function*() {
      const { home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* home.disconnect
      expect((yield* Effect.flip(read))._tag).toBe("HomeOffline")
      yield* home.connect
      expect((yield* read).items).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("nobody reading: nothing is read of the stack, however long", () =>
    Effect.gen(function*() {
      const { home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* read
      const before = stackReads(home)
      yield* TestClock.adjust("2 hours")
      expect(stackReads(home)).toBe(before)
      // The next reader finds it past its 15 minutes: worked out for them.
      yield* read
      expect(stackReads(home)).toBeGreaterThan(before)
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
          hashes: [aboutTimeCrossSeed, aboutTime, andor, andorCrossSeed].join("|"),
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
      expect(inLanguage(entries.at(-1)!.text, "fr")).toBe(
        "Retrait de 4 torrents en seed seulement\u00a0: About Time (2013) et Andor · Saison 1 · 26\u00a0Go récupérés"
      )
      // Each title a gone mark on every media disk, its space back beside it.
      const marks = yield* (yield* DiskReadings).marks
      expect(marks.map((mark) => [mark.kind, mark.service, mark.title, mark.detail, mark.bytes, mark.at, mark.holds]))
        .toEqual(expect.arrayContaining([
          ["gone", "qbittorrent", "About Time (2013)", "Free up space", 5_249_489_599, now, undefined],
          ["gone", "qbittorrent", "Andor · Season 1", "Free up space", 21_200_000_000, now, undefined]
        ]))
      expect(marks).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("after a removal, the list kept isn't served: what went isn't listed again", () =>
    Effect.gen(function*() {
      let deleted: ReadonlyArray<string> = []
      const torrents = fixture("qbittorrent/torrents-seeding-only.json") as ReadonlyArray<{ readonly hash: string }>
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, {
          "qbittorrent GET /api/v2/torrents/info": () => ({
            json: torrents.filter((torrent) => !deleted.includes(torrent.hash))
          }),
          "qbittorrent POST /api/v2/torrents/delete": () => {
            deleted = [up, upFolder]
            return { status: 200, body: "" }
          }
        })
      })
      yield* read
      yield* api.removeSeedingOnly({ payload: { ids: [[up, upFolder].sort()[0]!] } })
      const list = yield* api.seedingOnly({ query: { with: "posters" } })
      expect(list.items.map((item) => item.title)).toEqual(["Andor · Season 1", "About Time (2013)"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a removal, then a queue that didn't answer: what went isn't listed again from the check before", () =>
    Effect.gen(function*() {
      let deleted: ReadonlyArray<string> = []
      const torrents = fixture("qbittorrent/torrents-seeding-only.json") as ReadonlyArray<{ readonly hash: string }>
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, {
          "qbittorrent GET /api/v2/torrents/info": () => ({
            json: torrents.filter((torrent) => !deleted.includes(torrent.hash))
          }),
          "radarr GET /api/v3/queue": () => deleted.length > 0 ? { status: 500 } : { json: { records: [] } },
          "qbittorrent POST /api/v2/torrents/delete": () => {
            deleted = [up, upFolder]
            return { status: 200, body: "" }
          }
        })
      })
      yield* read
      yield* api.removeSeedingOnly({ payload: { ids: [[up, upFolder].sort()[0]!] } })
      const list = yield* api.seedingOnly({ query: { with: "posters", unavailable: "since" } })
      expect([list.items, list.unavailable]).toEqual([[], ["radarr"]])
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
      // Up's .mkv a file of its own, not its folder's: two items, both "Up (2009)".
      const { api } = yield* phoneOn({
        disk: {
          ...disk,
          [at(`${upRelease}.mkv`)]: { id: "up-alone", links: 1 },
          [at(`${upRelease}/${upRelease}.mkv`)]: { id: "up", links: 1 }
        },
        answer: recordedHome(routes)
      })
      yield* api.removeSeedingOnly({ payload: { ids: [up, upFolder] } })
      const marks = yield* (yield* DiskReadings).marks
      expect(marks.map((mark) => [mark.title, mark.bytes])).toEqual([["Up (2009)", 2_811_140_526 + 2_813_560_401]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an id no longer listed: a 404, and nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime, dune] } }))
      expect(error._tag).toBe("NotFound")
      expect(deletes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr's queue not answering: refused, nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, { "radarr GET /api/v3/queue": { status: 500 } })
      })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "radarr didn't answer" })
      expect(inLanguage((error as { readonly message: string }).message, "fr")).toBe("radarr n'a pas répondu")
      expect(deletes(home)).toEqual([])
      expect(yield* (yield* DiskReadings).marks).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no download client reached: refused for that, not a 404, and nothing goes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "sonarr"], answer: recordedHome(routes) })
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [aboutTime] } }))
      expect(error).toMatchObject({
        _tag: "FreeUpSpaceFailed",
        message: "no download client that can remove torrents is reached"
      })
      expect(inLanguage((error as { readonly message: string }).message, "fr")).toBe(
        "aucun client de téléchargement capable de retirer des torrents n'est joint"
      )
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

describe("Free up space on Transmission", () => {
  const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
  const folder = "/downloads/radarr/Dune.Part.Two.2024.1080p.WEB-DL-FLUX"
  /** Recorded two days before: Dune finished, and nothing in Radarr holds its files any more. */
  const later = 1_797_318_445_000 + 2 * 24 * 3600_000
  const alone: FakeHomeOptions["disk"] = {
    [`${folder}/Dune.nfo`]: { id: "nfo", links: 1 },
    [`${folder}/Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv`]: { id: "mkv", links: 1 }
  }
  const rpc = (remove: Recording = { json: { arguments: {}, result: "success" } }) =>
    recordedHome({
      [transmissionRoute]: transmissionRpc({
        "torrent-get": (call) => ({
          json: fixture(
            (call.body as { arguments: { fields: ReadonlyArray<string> } }).arguments.fields.includes("files")
              ? "transmission/torrent-get-files.json"
              : "transmission/torrent-get.json"
          )
        }),
        "torrent-remove": remove
      }),
      "radarr GET /api/v3/queue": { json: { records: [] } },
      "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup.json"
    })
  const transmissionPhone = (answer: NonNullable<FakeHomeOptions["answer"]>) =>
    Effect.gen(function*() {
      const phone = yield* phoneOn({ services: ["radarr", "transmission"], disk: alone, answer })
      yield* TestClock.setTime(later)
      return phone
    })
  const removals = (home: { readonly calls: ReadonlyArray<Call> }) =>
    home.calls.filter((call) => (call.body as { method?: string } | undefined)?.method === "torrent-remove")

  it.effect("lists what only seeds, its files found where Transmission downloads them", () =>
    Effect.gen(function*() {
      const { api, home } = yield* transmissionPhone(rpc())
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect(list.items.map((item) => [item.id, item.title, item.sizeBytes])).toEqual([
        [dune, "Dune Part Two (2024)", 3_000_007]
      ])
      expect(list.items[0]?.torrents).toMatchObject([{
        hash: dune,
        category: "radarr",
        tracker: "tracker.aurora.example"
      }])
      expect(list.unavailable).toEqual([])
      expect(home.received.flatMap((use) => use._tag === "FilesRead" ? use.paths : [])).toContain(`${folder}/Dune.nfo`)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Remove takes them out of Transmission with their files, journaled and marked as its own", () =>
    Effect.gen(function*() {
      const { api, home } = yield* transmissionPhone(rpc())
      expect(yield* api.removeSeedingOnly({ payload: { ids: [dune] } })).toEqual({ torrents: 1, sizeBytes: 3_000_007 })
      expect(removals(home)).toMatchObject([{
        service: "transmission",
        method: "POST",
        path: "/transmission/rpc",
        body: { method: "torrent-remove", arguments: { ids: [dune], "delete-local-data": true } }
      }])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.at(-1)).toMatchObject({ source: "transmission", kind: "storage.freeUpSpace" })
      expect((yield* (yield* DiskReadings).marks).map((mark) => mark.service)).toEqual(["transmission"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Transmission answering 200 to a removal it refused: a FreeUpSpaceFailed in its words, and no mark", () =>
    Effect.gen(function*() {
      const { api } = yield* transmissionPhone(rpc({ json: { arguments: {}, result: "torrent not found" } }))
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [dune] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "Transmission: torrent not found" })
      expect(yield* (yield* DiskReadings).marks).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Transmission not answering its torrents: nothing listed, and it is said unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* transmissionPhone(recordedHome({ "radarr GET /api/v3/queue": { json: { records: [] } } }))
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect([list.items, list.unavailable]).toEqual([[], ["transmission"]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Transmission can't read it: its titles are listed all the same", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["radarr", "transmission"], disk: alone, answer: rpc() }, "before")
      yield* TestClock.setTime(later)
      expect((yield* api.seedingOnly({ query: { read: "now" } })).items).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("and Transmission not answering isn't named to it: a name it can't read would fail its whole list", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["radarr", "transmission"],
        disk: alone,
        answer: recordedHome({ "radarr GET /api/v3/queue": { json: { records: [] } } })
      }, "before")
      const list = yield* api.seedingOnly({ query: { read: "now", unavailable: "since" } })
      expect([list.items, list.unavailable, list.unavailableSince]).toEqual([[], [], []])
    }).pipe(Effect.provide(TestApp)))
})

describe("Free up space on Deluge", () => {
  const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
  const folder = "/downloads/radarr/Dune.Part.Two.2024.1080p.WEB-DL-FLUX"
  const later = 1_797_320_657_000 + 2 * 24 * 3600_000
  const alone: FakeHomeOptions["disk"] = {
    [`${folder}/Dune.nfo`]: { id: "nfo", links: 1 },
    [`${folder}/Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv`]: { id: "mkv", links: 1 }
  }
  const methodOf = (call: Call) => (call.body as { method?: string } | undefined)?.method
  const rpc = (removed: ReadonlyArray<readonly [string, string]> = []) =>
    recordedHome({
      "deluge POST /json": (call) => {
        switch (methodOf(call)) {
          case "core.get_torrents_status":
            return { json: fixture("deluge/torrents-status.json") }
          case "core.get_torrent_status":
            return { json: fixture("deluge/torrent-status-files.json") }
          case "core.remove_torrents":
            return { json: { result: removed, error: null, id: 1 } }
          default:
            return { json: { result: null, error: { message: "Unknown method", code: 2 }, id: 1 } }
        }
      },
      "radarr GET /api/v3/queue": { json: { records: [] } },
      "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup.json"
    })
  const delugePhone = (answer: NonNullable<FakeHomeOptions["answer"]>) =>
    Effect.gen(function*() {
      const phone = yield* phoneOn({ services: ["radarr", "deluge"], disk: alone, answer })
      yield* TestClock.setTime(later)
      return phone
    })

  it.effect("lists what only seeds, and Remove takes it out of Deluge with its files", () =>
    Effect.gen(function*() {
      const { api, home } = yield* delugePhone(rpc())
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect(list.items.map((item) => [item.id, item.sizeBytes])).toEqual([[dune, 3_000_007]])
      expect(yield* api.removeSeedingOnly({ payload: { ids: [dune] } })).toEqual({ torrents: 1, sizeBytes: 3_000_007 })
      expect(home.calls.filter((call) => methodOf(call) === "core.remove_torrents")).toMatchObject([{
        service: "deluge",
        method: "POST",
        path: "/json",
        body: { method: "core.remove_torrents", params: [[dune], true] }
      }])
      expect((yield* (yield* DiskReadings).marks).map((mark) => mark.service)).toEqual(["deluge"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a torrent Deluge couldn't take out: a FreeUpSpaceFailed in its words, and no mark", () =>
    Effect.gen(function*() {
      const { api } = yield* delugePhone(rpc([[dune, "Torrent ID does not exist."]]))
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [dune] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "Deluge: Torrent ID does not exist." })
      expect(yield* (yield* DiskReadings).marks).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("Free up space on rTorrent, which deletes no file", () => {
  it.effect("nothing is listed, nothing asked of it, and Remove is refused for that", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr", "rtorrent"], answer: recordedHome(routes) })
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect([list.items, list.unavailable]).toEqual([[], []])
      const error = yield* Effect.flip(
        api.removeSeedingOnly({ payload: { ids: ["8bb0fb90441a2c49557697a3f0b5ebf949cd540e"] } })
      )
      expect(error).toMatchObject({
        _tag: "FreeUpSpaceFailed",
        message: "no download client that can remove torrents is reached"
      })
      expect(home.calls.filter((call) => call.service === "rtorrent")).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("Free up space with several download clients", () => {
  const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
  const folder = "/downloads/radarr/Dune.Part.Two.2024.1080p.WEB-DL-FLUX"
  const later = 1_797_320_657_000 + 2 * 24 * 3600_000
  const alone: FakeHomeOptions["disk"] = {
    [`${folder}/Dune.nfo`]: { id: "nfo", links: 1 },
    [`${folder}/Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv`]: { id: "mkv", links: 1 }
  }
  const methodOf = (call: Call) => (call.body as { method?: string } | undefined)?.method
  const transmission = transmissionRpc({
    "torrent-get": (call) => ({
      json: fixture(
        (call.body as { arguments: { fields: ReadonlyArray<string> } }).arguments.fields.includes("files")
          ? "transmission/torrent-get-files.json"
          : "transmission/torrent-get.json"
      )
    }),
    "torrent-remove": { json: { arguments: {}, result: "success" } }
  })
  const deluge: Recording = (call) => {
    switch (methodOf(call)) {
      case "core.get_torrents_status":
        return { json: fixture("deluge/torrents-status.json") }
      case "core.get_torrent_status":
        return { json: fixture("deluge/torrent-status-files.json") }
      default:
        return { json: { result: [], error: null, id: 1 } }
    }
  }
  /** rTorrent seeding Dune too: its torrents, or a torrent's files. */
  const rtorrent: Recording = (call) => ({
    body: fixtureText(
      String(call.body).includes("f.multicall") ? "rtorrent/torrent-files.xml" : "rtorrent/torrents.xml"
    )
  })
  const radarr = {
    "radarr GET /api/v3/queue": { json: { records: [] } },
    "radarr GET /api/v3/movie/lookup": "radarr/movie-lookup.json"
  }
  const phone = (services: NonNullable<FakeHomeOptions["services"]>, routes: Readonly<Record<string, Recording>>) =>
    Effect.gen(function*() {
      const on = yield* phoneOn({ services, disk: alone, answer: recordedHome({ ...radarr, ...routes }) })
      yield* TestClock.setTime(later)
      return on
    })

  it.effect("a torrent two clients both seed is one title, taken out of each, journaled as each one's", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phone(["radarr", "transmission", "deluge"], {
        [transmissionRoute]: transmission,
        "deluge POST /json": deluge
      })
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect(list.items.map((item) => [item.id, item.sizeBytes])).toEqual([[dune, 3_000_007]])
      // One torrent, out of two clients: two removed.
      expect((yield* api.removeSeedingOnly({ payload: { ids: [dune] } })).torrents).toBe(2)
      const removed = home.calls.filter((call) =>
        ["torrent-remove", "core.remove_torrents"].includes(methodOf(call) ?? "")
      )
      expect(removed.map((call) => call.service)).toEqual(["transmission", "deluge"])
      // Each client is asked for the torrent once, though the title lists it once per client.
      expect(removed.map((call) => JSON.stringify(call.body).split(dune).length - 1)).toEqual([1, 1])
      const { entries } = yield* (yield* Journal).since(undefined)
      const journaled = entries.filter((entry) => entry.kind === "storage.freeUpSpace")
      expect(journaled.map((entry) => entry.source)).toEqual(["transmission", "deluge"])
      expect(journaled.every((entry) => inLanguage(entry.text, "en").startsWith("Removed 1 torrent that"))).toBe(true)
      // Two clients: Quai can't tell each one's share of the space.
      expect(journaled.every((entry) => !inLanguage(entry.text, "en").includes("back"))).toBe(true)
      expect((yield* (yield* DiskReadings).marks).map((mark) => mark.service)).toEqual(["transmission"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client that didn't answer may seed the same files: nothing is listed, and it is said unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* phone(["radarr", "transmission", "deluge"], { [transmissionRoute]: transmission })
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect([list.items, list.unavailable]).toEqual([[], ["deluge"]])
      const error = yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [dune] } }))
      expect(error).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "deluge didn't answer" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("files rTorrent seeds too can't be freed: it would keep seeding files that are gone", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phone(["radarr", "transmission", "rtorrent"], {
        [transmissionRoute]: transmission,
        "rtorrent POST /RPC2": rtorrent
      })
      const list = yield* api.seedingOnly({ query: { read: "now" } })
      expect([list.items, list.unavailable]).toEqual([[], []])
      expect(home.calls.some((call) => call.service === "rtorrent")).toBe(true)
      expect(yield* Effect.flip(api.removeSeedingOnly({ payload: { ids: [dune] } }))).toMatchObject({
        _tag: "NotFound"
      })
    }).pipe(Effect.provide(TestApp)))
})
