import { describe, expect, it } from "@effect/vitest"
import { type ActiveAlert, DeviceAuth, type HomeProtocol, QuaiApi } from "@quai/api"
import { jellyfinSummary } from "@quai/domain/integrations/jellyfin.ts"
import { indexerControls, indexersSummary, pausedUntil } from "@quai/domain/integrations/prowlarr.ts"
import {
  downloadsPaused,
  qbittorrentSummary,
  speed,
  type Torrent,
  torrentsToSwitch
} from "@quai/domain/integrations/qbittorrent.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import * as ControlId from "@quai/domain/services/ControlId.ts"
import { titlesSummary } from "@quai/domain/services/Figures.ts"
import { glanceOf, serviceStatus } from "@quai/domain/services/Services.ts"
import { Effect, Exit, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Call, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

/** 14:00 UTC on the day of the fixtures: The Old School is paused until 14:20, TR4KER's pause is over. */
const now = Date.parse("2026-11-29T14:00:00Z")

const torrent = (hash: string, progress: number, state: string): Torrent => ({
  hash,
  progress,
  dlspeed: 0,
  eta: 0,
  state
})

describe("control ids", () => {
  it("each control's id reads back as what it names; any other id names nothing", () => {
    expect(ControlId.parse(ControlId.pauseDownloads)).toEqual({ _tag: "PauseDownloads" })
    expect(ControlId.parse(ControlId.indexer(12))).toEqual({ _tag: "Indexer", indexerId: 12 })
    for (const id of ["", "prowlarr-indexer-0", "prowlarr-indexer-12x", "prowlarr-indexer-", "qbittorrent", "x"]) {
      expect(ControlId.parse(id)).toBeUndefined()
    }
  })
})

describe("Prowlarr's indexers", () => {
  const indexers = [
    { id: 3, name: "TR4KER", enable: true },
    { id: 1, name: "C411", enable: true },
    { id: 2, name: "The Old School", enable: true },
    { id: 4, name: "Nyaa.si", enable: false }
  ]

  it("a pause after failures counts while it's still to come, never once over or unreadable", () => {
    expect(pausedUntil({ indexerId: 2, disabledTill: "2026-11-29T14:20:00Z" }, now)).toBe(now + 20 * 60_000)
    expect(pausedUntil({ indexerId: 2, disabledTill: "2026-11-29T13:00:00Z" }, now)).toBeUndefined()
    expect(pausedUntil({ indexerId: 2, disabledTill: null }, now)).toBeUndefined()
    expect(pausedUntil({ indexerId: 2, disabledTill: "soon" }, now)).toBeUndefined()
    expect(pausedUntil(undefined, now)).toBeUndefined()
  })

  it("one switch per indexer by name; on the screen only those not searching", () => {
    const controls = indexerControls(indexers, fixture("prowlarr/indexer-status.json") as never, now)
    expect(controls.map((control) => [control.id, control.label, control.on, control.onScreen, control.note]))
      .toEqual([
        ["prowlarr-indexer-1", "C411", true, false, undefined],
        ["prowlarr-indexer-4", "Nyaa.si", false, true, undefined],
        ["prowlarr-indexer-2", "The Old School", true, true, "Paused after failures"],
        ["prowlarr-indexer-3", "TR4KER", true, false, undefined]
      ])
    expect(controls[2]?.noteUntil).toBe(Date.parse("2026-11-29T14:20:00Z"))
    expect(indexersSummary(controls)).toBe("2 of 4 indexers searching")
  })

  it("the count of none and of one", () => {
    expect(indexersSummary([])).toBe("No indexers")
    expect(indexersSummary(indexerControls([{ id: 1, name: "C411", enable: true }], [], now))).toBe(
      "1 of 1 indexer searching"
    )
  })
})

describe("qBittorrent's downloads", () => {
  const seeding = torrent("s", 1, "stoppedUP")

  it("paused when every download left is held, whatever seeds; with none left, not paused", () => {
    expect(downloadsPaused([torrent("a", 0.4, "stoppedDL"), torrent("b", 0, "pausedDL"), seeding])).toBe(true)
    expect(downloadsPaused([torrent("a", 0.4, "stoppedDL"), torrent("b", 0, "downloading")])).toBe(false)
    expect(downloadsPaused([seeding])).toBe(false)
    expect(downloadsPaused([])).toBe(false)
  })

  it("a pause holds the downloads still going, its end starts the held ones; seeding goes on", () => {
    const torrents = [
      torrent("a", 0.4, "downloading"),
      torrent("b", 0, "stoppedDL"),
      torrent("c", 0, "stalledDL"),
      seeding
    ]
    expect(torrentsToSwitch(torrents, true)).toEqual(["a", "c"])
    expect(torrentsToSwitch(torrents, false)).toEqual(["b"])
  })

  it("speeds in decimal units", () => {
    expect([speed(12_400_000), speed(1_000_000), speed(850_400), speed(0)]).toEqual([
      "12.4 MB/s",
      "1.0 MB/s",
      "850 KB/s",
      "0 KB/s"
    ])
  })

  it("its figures: speeds and what downloads, or what waits while paused, drawn to be seen", () => {
    const transfer = { dl_info_speed: 12_400_000, up_info_speed: 1_100_000 }
    expect(qbittorrentSummary(transfer, [torrent("a", 0.4, "downloading"), torrent("b", 0, "stoppedDL"), seeding]))
      .toEqual({ text: "↓ 12.4 MB/s · ↑ 1.1 MB/s · 1 downloading", attention: false })
    expect(qbittorrentSummary(transfer, [torrent("a", 0.4, "stoppedDL")])).toEqual({
      text: "Paused · 1 download waiting",
      attention: true
    })
    expect(qbittorrentSummary(transfer, [torrent("a", 0.4, "stoppedDL"), torrent("b", 0, "pausedDL")]).text)
      .toBe("Paused · 2 downloads waiting")
  })
})

describe("the Services screen's rows", () => {
  const alert = (kind: ActiveAlert["kind"], source: HomeProtocol.HomeService, since: number): ActiveAlert => ({
    id: `${kind}:${source}`,
    kind,
    title: "",
    source,
    since
  })
  const figures = { summary: "1 movie · 0 missing · 0 in queue", attention: false, controls: [] }

  it("one that didn't answer says since when only while its service down alert is on; its alerts are counted", () => {
    const going = [
      alert("serviceDown", "radarr", 100),
      alert("arrHealth", "radarr", 50),
      alert("arrHealth", "sonarr", 1)
    ]
    expect(serviceStatus("radarr", Option.none(), going)).toEqual({
      service: "radarr",
      answers: false,
      notAnsweringSince: 100,
      attention: false,
      alerts: 2,
      controls: []
    })
    expect(serviceStatus("radarr", Option.none(), [])).toEqual({
      service: "radarr",
      answers: false,
      attention: false,
      alerts: 0,
      controls: []
    })
    // Answering again before the alert is over: it answers.
    expect(serviceStatus("radarr", Option.some(figures), going)).toEqual({
      service: "radarr",
      answers: true,
      summary: figures.summary,
      attention: false,
      alerts: 2,
      controls: []
    })
  })

  it("the tile's line joins what has one, drawn to be seen when one of them is", () => {
    expect(glanceOf([])).toEqual({ glanceAttention: false })
    expect(glanceOf([figures, { ...figures, glance: "↓ 1.0 MB/s · ↑ 0 KB/s" }, { ...figures, glance: "2 playing" }]))
      .toEqual({ glance: "↓ 1.0 MB/s · ↑ 0 KB/s · 2 playing", glanceAttention: false })
    expect(glanceOf([{ ...figures, attention: true, glance: "qBittorrent paused" }])).toEqual({
      glance: "qBittorrent paused",
      glanceAttention: true
    })
  })

  it("the titles' figures, and what Jellyfin plays", () => {
    expect(titlesSummary("812 movies", 14, 1)).toBe("812 movies · 14 missing · 1 in queue")
    expect(jellyfinSummary([])).toBe("Nothing playing")
    expect(jellyfinSummary([{ Id: "s1", NowPlayingItem: { Id: "i1", Name: "Dune" } }, { Id: "s2" }])).toBe("1 playing")
  })
})

const allServices: ReadonlyArray<HomeProtocol.HomeService> = [
  "radarr",
  "sonarr",
  "qbittorrent",
  "jellyfin",
  "reclaimerr",
  "seerr",
  "cleanuparr",
  "prowlarr"
]

const sessions = [{ Id: "s1", DeviceName: "Living room", NowPlayingItem: { Id: "i1", Name: "Dune" } }, { Id: "s2" }]

const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/queue": "radarr/queue.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/queue": "sonarr/queue.json",
  "prowlarr GET /api/v1/indexer": "prowlarr/indexers.json",
  "prowlarr GET /api/v1/indexerstatus": "prowlarr/indexer-status.json",
  "prowlarr GET /api/v1/indexer/1": "prowlarr/indexer.json",
  "prowlarr PUT /api/v1/indexer/1": { status: 202, json: {} },
  "qbittorrent GET /api/v2/transfer/info": "qbittorrent/transfer-info.json",
  "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-info.json",
  "qbittorrent POST /api/v2/torrents/stop": { status: 200, body: "" },
  "qbittorrent POST /api/v2/torrents/start": { status: 200, body: "" },
  "jellyfin GET /Sessions": { json: sessions },
  "seerr GET /api/v1/request": "seerr/requests-pending.json",
  "reclaimerr GET /api/v1/candidates": "reclaimerr/candidates.json",
  "cleanuparr GET /api/strikes": "cleanuparr/strikes.json"
}

const iphone = { name: "Mathieu's iPhone", apnsEnvironment: "development" as const }

/** Connects a fake home with every service, pairs an iPhone, and returns its signed-in client. */
const phoneOn = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services: allServices, ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["servicesScreen"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.servicesScreen }
  })

/** The calls of a method to a service, as the fake home got them. */
const callsOf = (calls: ReadonlyArray<Call>, service: HomeProtocol.HomeService, method: string) =>
  calls.filter((call) => call.service === service && call.method === method)

describe("GET /api/services", () => {
  it.effect("every service Quai Home reaches, in the screen's order, with its figures and controls", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      const overview = yield* api.overview()
      expect(overview.items.map((item) => [item.service, item.answers, item.summary])).toEqual([
        ["radarr", true, "3 movies · 1 missing · 4 in queue"],
        ["sonarr", true, "2 series · 1 missing · 1 in queue"],
        ["prowlarr", true, "2 of 5 indexers searching"],
        ["qbittorrent", true, "↓ 12.4 MB/s · ↑ 1.1 MB/s · 2 downloading"],
        ["jellyfin", true, "1 playing"],
        ["seerr", true, undefined],
        ["reclaimerr", true, undefined],
        ["cleanuparr", true, undefined]
      ])
      const prowlarr = overview.items[2]!
      expect(prowlarr.controlsTitle).toBe("Indexers")
      expect(prowlarr.controls.filter((control) => control.onScreen).map((control) => control.label)).toEqual([
        "Nyaa.si",
        "The Old School",
        "The Pirate Bay"
      ])
      expect(overview.items[3]?.controls).toEqual([
        { id: "qbittorrent-pause", label: "Pause every download", on: false, onScreen: true }
      ])
      expect([overview.glance, overview.glanceAttention]).toEqual(["↓ 12.4 MB/s · ↑ 1.1 MB/s · 1 playing", false])
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the services Quai Home reaches; one that didn't answer shows without figures or controls", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/transfer/info": { status: 500 } }),
        services: ["radarr", "qbittorrent", "prowlarr"]
      })
      const overview = yield* api.overview()
      expect(overview.items.map((item) => [item.service, item.answers, item.controls.length])).toEqual([
        ["radarr", true, 0],
        ["prowlarr", true, 5],
        ["qbittorrent", false, 0]
      ])
      expect(overview.items[2]?.summary).toBeUndefined()
      expect(overview.glance).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Prowlarr's statuses, its switches still show, none known to be paused", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "prowlarr GET /api/v1/indexerstatus": { status: 500 } }),
        services: ["prowlarr"]
      })
      const [prowlarr] = (yield* api.overview()).items
      expect([prowlarr?.answers, prowlarr?.summary]).toEqual([true, "3 of 5 indexers searching"])
      expect(prowlarr?.controls.some((control) => control.note !== undefined)).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("every download paused: the row and the tile say so, to be seen", () =>
    Effect.gen(function*() {
      const held = (fixture("qbittorrent/torrents-info.json") as ReadonlyArray<Record<string, unknown>>).map((
        entry
      ) => ({ ...entry, state: "stoppedDL" }))
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/torrents/info": { json: held } }),
        services: ["qbittorrent"]
      })
      const overview = yield* api.overview()
      expect(overview.items[0]).toMatchObject({ summary: "Paused · 2 downloads waiting", attention: true })
      expect(overview.items[0]?.controls[0]?.on).toBe(true)
      expect([overview.glance, overview.glanceAttention]).toEqual(["qBittorrent paused", true])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503, nothing partial", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* home.disconnect
      expect(Exit.isFailure(yield* Effect.exit(api.overview()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})

describe("PUT /api/services/controls/:id", () => {
  it.effect("an indexer turned off: read again, sent back whole with enable changed, one journal line", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.overview()
      yield* api.setControl({ params: { id: "prowlarr-indexer-1" }, payload: { on: false } })
      const [put] = callsOf(home.calls, "prowlarr", "PUT")
      expect(put?.path).toBe("/api/v1/indexer/1")
      expect(put?.body).toEqual({ ...(fixture("prowlarr/indexer.json") as object), enable: false })
      const lines = (yield* (yield* Journal).since(undefined)).entries.filter((entry) => entry.source === "prowlarr")
      expect(lines.map((entry) => [entry.kind, entry.text, entry.deviceName])).toEqual([
        ["control.indexerOff", "C411 turned off", "Mathieu's iPhone"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an indexer already as asked: nothing sent", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.setControl({ params: { id: "prowlarr-indexer-1" }, payload: { on: true } })
      expect(callsOf(home.calls, "prowlarr", "PUT")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr refusing: a refusal in its words, and a journal line saying it failed", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, {
          "prowlarr PUT /api/v1/indexer/1": { status: 400, json: [{ errorMessage: "Indexer is unavailable" }] }
        })
      })
      const error = yield* Effect.flip(api.setControl({ params: { id: "prowlarr-indexer-1" }, payload: { on: false } }))
      expect(error).toMatchObject({ _tag: "ControlFailed", message: "Indexer is unavailable" })
      const lines = (yield* (yield* Journal).since(undefined)).entries.filter((entry) => entry.source === "prowlarr")
      // Never read before: named by its id.
      expect(lines.map((entry) => [entry.level, entry.text])).toEqual([
        ["warn", "Indexer 1 turned off: failed, Indexer is unavailable"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("every download paused: only the unfinished torrents still going, read again first", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* api.setControl({ params: { id: "qbittorrent-pause" }, payload: { on: true } })
      const posts = callsOf(home.calls, "qbittorrent", "POST")
      expect(posts.map((call) => call.path)).toEqual([
        `/api/v2/torrents/stop?hashes=${
          encodeURIComponent("8f1c0e3a9b7d6c5e4f3a2b1c0d9e8f7a6b5c4d3e|a1b2c3d4e5f60718293a4b5c6d7e8f9012345678")
        }`
      ])
      const lines = (yield* (yield* Journal).since(undefined)).entries.filter((entry) => entry.source === "qbittorrent")
      expect(lines.map((entry) => entry.text)).toEqual(["Paused every download"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("qBittorrent 4, which has no stop: pause instead; nothing to start: nothing sent", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        answer: recordedHome(routes, {
          "qbittorrent POST /api/v2/torrents/stop": { status: 404 },
          "qbittorrent POST /api/v2/torrents/pause": { status: 200, body: "" }
        })
      })
      yield* api.setControl({ params: { id: "qbittorrent-pause" }, payload: { on: true } })
      expect(callsOf(home.calls, "qbittorrent", "POST").map((call) => call.path.split("?")[0])).toEqual([
        "/api/v2/torrents/stop",
        "/api/v2/torrents/pause"
      ])
      // None of the fixture's torrents is held: starting them again sends nothing.
      yield* api.setControl({ params: { id: "qbittorrent-pause" }, payload: { on: false } })
      expect(callsOf(home.calls, "qbittorrent", "POST")).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an id Quai never made, or a service Quai Home doesn't reach: 404", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes), services: ["radarr"] })
      for (const id of ["nope", "prowlarr-indexer-1", "qbittorrent-pause"]) {
        const error = yield* Effect.flip(api.setControl({ params: { id }, payload: { on: true } }))
        expect(error._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))
})
