import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { RatioReadings } from "@quai/domain/trackers/RatioReadings.ts"
import {
  downloadsOf,
  siteOf,
  siteOfUrl,
  standingOf,
  trackerDownload,
  withRatioEffects
} from "@quai/domain/trackers/TrackerDownloads.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const hour = 3600_000
const day = 24 * hour
const now = Date.parse("2026-12-20T12:00:00Z")
const seconds = (epoch: number) => Math.round(epoch / 1000)

// Two torrents as qBittorrent answered them, their tracker left out of the recording: each given one here.
const [recorded, phony] = fixture("real/qbittorrent/torrents-info.json") as [FinishedTorrent, FinishedTorrent]
const c411Announce = "https://tracker.c411.org/announce/0000000000000000"
const torrent = (change: Partial<FinishedTorrent>): FinishedTorrent => ({
  ...recorded,
  tracker: c411Announce,
  ...change
})

describe("a tracker's downloads, worked out", () => {
  it("one site whatever its host: the announce's, the web's and the API's", () => {
    expect([siteOf("tracker.c411.org"), siteOf("c411.org"), siteOf("API.v3x.club"), siteOf("localhost")]).toEqual([
      "c411.org",
      "c411.org",
      "v3x.club",
      "localhost"
    ])
    expect(siteOfUrl(c411Announce)).toBe("c411.org")
    expect([siteOfUrl(""), siteOfUrl(undefined), siteOfUrl("not a url")]).toEqual([undefined, undefined, undefined])
  })

  it("each of the demo's made-up trackers is a site of its own, under Quai's demo", () => {
    expect([
      siteOf("aurora.demo.quai.stream"),
      siteOf("tracker.lantern.demo.quai.stream"),
      siteOf("demo.quai.stream"),
      siteOf("quai.stream")
    ]).toEqual(["aurora.demo.quai.stream", "lantern.demo.quai.stream", "quai.stream", "quai.stream"])
  })

  it("its standing: free when it took nearly nothing, else 1 or more, or below 1", () => {
    // A cross-seed: its files were on the disk, it took a few pieces checked again.
    expect(standingOf(1000, 9, 0)).toBe("free")
    expect(standingOf(1000, 1000, 1000)).toBe("oneOrMore")
    expect(standingOf(1000, 1000, 999)).toBe("belowOne")
    // Nothing at all, an empty torrent included.
    expect(standingOf(0, 0, 0)).toBe("free")
  })

  it("as qBittorrent counts it: its ratio, and what it still has to send", () => {
    expect(trackerDownload(recorded)).toEqual({
      hash: recorded.hash,
      name: "Notre.maison.2022.S01.VF.1080p.WEB.H264",
      addedAt: 1_795_545_338_000,
      sizeBytes: 3_069_933_130,
      downloadedBytes: 3_074_398_132,
      uploadedBytes: 944_656_277,
      standing: "belowOne",
      ratio: 944_656_277 / 3_074_398_132,
      toUploadBytes: 3_074_398_132 - 944_656_277
    })
    const sent = trackerDownload(torrent({ uploaded: 4e9 }))
    expect([sent.standing, sent.toUploadBytes]).toEqual(["oneOrMore", 0])
    const crossSeed = trackerDownload(torrent({ downloaded: 0, uploaded: 2e9 }))
    expect([crossSeed.standing, crossSeed.ratio, crossSeed.toUploadBytes]).toEqual(["free", undefined, 0])
  })

  it("a client that doesn't count bytes: its ratio over its size", () => {
    const { downloaded: _downloaded, uploaded: _uploaded, ...bare } = torrent({ size: 1000, ratio: 0.25 })
    expect(trackerDownload(bare)).toMatchObject({
      downloadedBytes: 1000,
      uploadedBytes: 250,
      standing: "belowOne",
      toUploadBytes: 750
    })
  })

  it("the site's private torrents added in the period, newest first; a hash read lowercase", () => {
    const torrents = [
      torrent({ hash: "AAA", added_on: seconds(now - 2 * day) }),
      torrent({ hash: "bbb", added_on: seconds(now - hour) }),
      // Before the period, another site, a public one announcing to the same site, none working.
      torrent({ hash: "old", added_on: seconds(now - 40 * day) }),
      torrent({ hash: "v3x", tracker: "https://tracker.v3x.club/announce/x", added_on: seconds(now) }),
      torrent({ hash: "public", private: false, added_on: seconds(now) }),
      torrent({ hash: "none", tracker: "", added_on: seconds(now) })
    ]
    expect(downloadsOf(torrents, new Set(["c411.org"]), now - 30 * day).map((download) => download.hash)).toEqual([
      "bbb",
      "aaa"
    ])
    expect(downloadsOf(torrents, new Set(), now - 30 * day)).toEqual([])
    expect(downloadsOf([], new Set(["c411.org"]), now - 30 * day)).toEqual([])
  })

  it("each download's ratio effect: the ratio then, times what it took, over what was counted with it", () => {
    const newer = trackerDownload(
      torrent({ hash: "b", downloaded: 100, uploaded: 0, size: 100, added_on: seconds(now) })
    )
    const older = trackerDownload(
      torrent({ hash: "a", downloaded: 300, uploaded: 0, size: 300, added_on: seconds(now - day) })
    )
    const free = trackerDownload(torrent({ hash: "f", downloaded: 0, uploaded: 0, size: 300, added_on: seconds(now) }))
    const readings = [{ at: now - 2 * day, ratio: 2 }, { at: now - hour, ratio: 1.5 }]
    const [freeAfter, newerAfter, olderAfter] = withRatioEffects([free, newer, older], {
      ratio: 1.4,
      downloadedBytes: 1000,
      readings
    })
    // 1000 counted now: 900 before the newer one, 600 before the older one; the free one counts nothing.
    expect(freeAfter?.ratioEffect).toBeUndefined()
    expect(newerAfter?.ratioEffect).toBeCloseTo(-1.5 * 100 / 1000)
    expect(olderAfter?.ratioEffect).toBeCloseTo(-2 * 300 / 900)
    // No reading before it: the first one after; none at all: the ratio now.
    const [early] = withRatioEffects([older], { ratio: 1.4, downloadedBytes: 1000, readings: [{ at: now, ratio: 3 }] })
    expect(early?.ratioEffect).toBeCloseTo(-3 * 300 / 1000)
    const [unread] = withRatioEffects([older], { ratio: 1.4, downloadedBytes: 1000, readings: [] })
    expect(unread?.ratioEffect).toBeCloseTo(-1.4 * 300 / 1000)
  })

  it("no ratio effect when the tracker doesn't say what it counts, or counts less than the client", () => {
    const download = trackerDownload(torrent({ downloaded: 300, uploaded: 0, size: 300 }))
    expect(withRatioEffects([download], { ratio: 1, readings: [] })[0]?.ratioEffect).toBeUndefined()
    expect(withRatioEffects([download], { ratio: 1, downloadedBytes: 200, readings: [] })[0]?.ratioEffect)
      .toBeUndefined()
    expect(withRatioEffects([download], { downloadedBytes: 1000, readings: [] })[0]?.ratioEffect).toBeUndefined()
  })
})

const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

/** Connects a fake home, pairs an iPhone, and returns its signed-in client of the trackers' route. */
const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    return yield* HttpApiTest.groups(QuaiApi, ["trackers"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
  })

describe("GET /api/trackers: each tracker's downloads", () => {
  const indexers = [
    {
      id: 7,
      name: "C411",
      definitionName: "c411",
      enable: true,
      privacy: "private",
      protocol: "torrent",
      priority: 2,
      indexerUrls: ["https://c411.org/"]
    },
    {
      id: 4,
      name: "Lantern",
      definitionName: "lantern",
      enable: true,
      privacy: "private",
      protocol: "torrent",
      priority: 30,
      indexerUrls: ["https://lantern.example/"]
    },
    { id: 1, name: "YTS", definitionName: "yts", enable: true, privacy: "public", protocol: "torrent", priority: 25 }
  ]
  const torrents = [
    torrent({ added_on: seconds(now - day) }),
    { ...phony, tracker: "https://tracker.lantern.example/announce/x", added_on: seconds(now - 2 * day) },
    // Two months ago: out of the 30 days.
    torrent({ hash: "old", added_on: seconds(now - 60 * day) })
  ]
  const routes = {
    "prowlarr GET /api/v1/indexer": { json: indexers },
    "prowlarr GET /api/v1/indexerstatus": { json: [] },
    "qbittorrent GET /api/v2/torrents/info": { json: torrents }
  }
  const c411Account = {
    json: { transfer: { uploaded: { total: 3e10 }, downloaded: { total: 2e10 } } }
  }
  const on = (options: Partial<FakeHomeOptions> = {}, overrides: Parameters<typeof recordedHome>[1] = {}) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      return yield* phoneOn({
        services: ["prowlarr", "qbittorrent"],
        trackers: ["c411"],
        answerTracker: () => c411Account,
        answer: recordedHome(routes, overrides),
        ...options
      })
    })

  it.effect("a followed tracker's, and a private indexer's Quai reads no ratio of, over the period", () =>
    Effect.gen(function*() {
      const api = yield* on()
      const answer = yield* api.trackers.trackers({ query: {} })
      const [c411] = answer.trackers
      expect(c411?.downloads?.map((download) => [download.name, download.standing])).toEqual([
        ["Notre.maison.2022.S01.VF.1080p.WEB.H264", "belowOne"]
      ])
      const lantern = answer.otherIndexers?.find((indexer) => indexer.name === "Lantern")
      expect(lantern?.downloads?.map((download) => download.name)).toEqual([phony.name])
      // A public indexer has none: its torrents' tracker is no account's.
      expect(answer.otherIndexers?.find((indexer) => indexer.name === "YTS")?.downloads).toBeUndefined()
      // A week: the C411 one only.
      const week = yield* api.trackers.trackers({ query: { period: "7d" } })
      expect(week.trackers[0]?.downloads).toHaveLength(1)
      expect(week.otherIndexers?.find((indexer) => indexer.name === "Lantern")?.downloads).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("its ratio effect once the tracker's count is read: none before", () =>
    Effect.gen(function*() {
      const api = yield* on()
      expect((yield* api.trackers.trackers({ query: {} })).trackers[0]?.downloads?.[0]?.ratioEffect).toBeUndefined()
      yield* (yield* RatioReadings).check
      const [download] = (yield* api.trackers.trackers({ query: {} })).trackers[0]?.downloads ?? []
      // C411 counts 2e10 down at a ratio of 1.5: what this one took, weighed against it.
      expect(download?.ratioEffect).toBeCloseTo(-1.5 * download!.downloadedBytes / 2e10)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no download client: no downloads said, rather than none", () =>
    Effect.gen(function*() {
      const api = yield* on({ services: ["prowlarr"] })
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers[0]?.downloads).toBeUndefined()
      expect(answer.otherIndexers?.find((indexer) => indexer.name === "Lantern")?.downloads).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("a download client that didn't answer: no downloads said, as Quai can't be sure", () =>
    Effect.gen(function*() {
      const api = yield* on({}, { "qbittorrent GET /api/v2/torrents/info": { status: 502 } })
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers[0]?.downloads).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client without a torrent: none for each tracker", () =>
    Effect.gen(function*() {
      const api = yield* on({}, { "qbittorrent GET /api/v2/torrents/info": { json: [] } })
      const answer = yield* api.trackers.trackers({ query: {} })
      expect(answer.trackers[0]?.downloads).toEqual([])
      expect(answer.otherIndexers?.find((indexer) => indexer.name === "Lantern")?.downloads).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
