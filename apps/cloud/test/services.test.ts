import { describe, expect, it } from "@effect/vitest"
import {
  type ActiveAlert,
  appReads,
  appReadsHeader,
  DeviceAuth,
  type HomeProtocol,
  inLanguage,
  QuaiApi,
  type ServicesOverview,
  type ServiceState
} from "@quai/api"
import type { Planned } from "@quai/domain/fixes/PlannedDeletion.ts"
import { movingAnswerKeptMs } from "@quai/domain/home/HomeReads.ts"
import type { RadarrMovie } from "@quai/domain/integrations/radarr.ts"
import type { SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import { xmlRpcMulticall } from "@quai/domain/integrations/xmlRpc.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import {
  indexerFigures,
  movieFigures,
  plainVersion,
  plannedFigures,
  seriesFigures,
  strikeFigures,
  torrentFigures
} from "@quai/domain/services/ServiceFigures.ts"
import { serviceState, siteOf } from "@quai/domain/services/Services.ts"
import { Effect, Exit } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import {
  type FakeHomeOptions,
  makeFakeHome,
  recordedHome,
  type Recording,
  transmissionRoute,
  transmissionRpc
} from "./fakeHome.ts"
import { fixture, fixtureText } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

describe("a service on the tile", () => {
  const alert = (kind: ActiveAlert["kind"], source: HomeProtocol.HomeService, since: number): ActiveAlert => ({
    id: `${kind}:${source}:${kind === "serviceDown" ? "down" : "health"}`,
    kind,
    title: "",
    source,
    since
  })

  it("one that didn't answer says since when only while its service down alert is on", () => {
    const going = [
      alert("arrHealth", "radarr", 50),
      alert("serviceDown", "radarr", 100),
      alert("serviceDown", "sonarr", 1)
    ]
    expect(serviceState("radarr", false, going)).toEqual({ service: "radarr", answers: false, notAnsweringSince: 100 })
    expect(serviceState("radarr", false, [])).toEqual({ service: "radarr", answers: false })
    // Answering again before the alert is over: it answers.
    expect(serviceState("radarr", true, going)).toEqual({ service: "radarr", answers: true })
  })
})

describe("where the tile opens a service's site", () => {
  it("its web addresses in Quai Home's order; none given, no link", () => {
    const webUrls = { jellyfin: ["http://umbrel.local:8096", "https://jellyfin.example.com"], seerr: [] }
    expect(siteOf("jellyfin", webUrls)).toEqual({
      webUrls: ["http://umbrel.local:8096", "https://jellyfin.example.com"]
    })
    expect(siteOf("seerr", webUrls)).toEqual({})
    expect(siteOf("radarr", {})).toEqual({})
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

const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "radarr GET /api/v3/health": { json: [] },
  "sonarr GET /api/v3/health": { json: [] },
  "prowlarr GET /api/v1/health": { json: [] },
  "qbittorrent GET /api/v2/transfer/info": "qbittorrent/transfer-info.json",
  "jellyfin GET /Sessions": { json: [{ Id: "s1", NowPlayingItem: { Id: "i1", Name: "Dune" } }] },
  "seerr GET /api/v1/request": "seerr/requests-pending.json",
  "reclaimerr GET /api/v1/candidates": "reclaimerr/candidates.json",
  "cleanuparr GET /api/strikes": "cleanuparr/strikes.json"
}

/** The services as before their service tiles: whether each answers and where it opens, without what it says of itself. */
const answering = (items: ReadonlyArray<ServiceState>) =>
  items.map(({ figures: _figures, newVersion: _newVersion, version: _version, ...state }) => state)

const allButOne = (left: string) => Object.values(appReads).filter((read) => read !== left).join(",")

/** What each app says it reads; one from before the later download clients says nothing. */
const readsOfApp = {
  current: Object.values(appReads).join(","),
  before: undefined,
  beforePlex: appReads.downloadClients,
  beforeVpn: `${appReads.downloadClients},${appReads.mediaServers}`,
  beforeSubtitles: `${appReads.downloadClients},${appReads.mediaServers},${appReads.vpn}`,
  beforeMaintainerr: allButOne(appReads.maintainerr),
  beforeSpotarr: allButOne(appReads.spotarr),
  beforeJobPriority: allButOne(appReads.jobPriority),
  beforeJobStages: allButOne(appReads.jobStages),
  beforeUsenet: allButOne(appReads.usenetClients)
} as const

/** Connects a fake home with every service, pairs an iPhone, and returns its signed-in client. */
const phoneOn = (options: FakeHomeOptions, app: keyof typeof readsOfApp = "current") =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ services: allServices, ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["servicesTile", "transfers"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(
          readsOfApp[app] === undefined
            ? HttpClientRequest.bearerToken(request, token)
            : HttpClientRequest.setHeader(
              HttpClientRequest.bearerToken(request, token),
              appReadsHeader,
              readsOfApp[app]
            )
        )))
    )
    return { home, api: api.servicesTile, transfers: api.transfers }
  })

describe("what a service says of itself, for its service tile", () => {
  const torrent = (state: string, progress: number, size: number) => ({
    hash: "a",
    name: "a",
    progress,
    state,
    size,
    ratio: 1,
    dlspeed: 0,
    upspeed: 0,
    eta: 0
  })

  it("a download client: its torrents, those it seeds, what they weigh; none, zeros", () => {
    expect(torrentFigures([
      torrent("uploading", 1, 10),
      torrent("downloading", 0.4, 20),
      torrent("pausedUP", 1, 30),
      torrent("error", 1, 40)
    ])).toEqual([{ what: "torrents", count: 4 }, { what: "seeding", count: 1 }, { what: "size", bytes: 100 }])
    expect(torrentFigures([])).toEqual([{ what: "torrents", count: 0 }, { what: "seeding", count: 0 }, {
      what: "size",
      bytes: 0
    }])
  })

  it("planned deletions: how many go, when the first goes, the space back; none planned, no moment", () => {
    const planned = (deletesAt: number, sizeBytes?: number) =>
      ({ deletesAt, ...(sizeBytes === undefined ? {} : { sizeBytes }) }) as Planned
    expect(plannedFigures([planned(100, 5), planned(200), planned(300, 7)])).toEqual([
      { what: "going", count: 3 },
      { what: "next", at: 100_000 },
      { what: "toWinBack", bytes: 12 }
    ])
    expect(plannedFigures([])).toEqual([{ what: "going", count: 0 }, { what: "toWinBack", bytes: 0 }])
  })

  it("Cleanuparr: its downloads with strikes, and its next run when it has one it can read", () => {
    expect(strikeFigures(3, "2026-11-19T12:05:00+00:00")).toEqual([
      { what: "struck", count: 3 },
      { what: "nextRun", at: Date.parse("2026-11-19T12:05:00+00:00") }
    ])
    expect(strikeFigures(0, null)).toEqual([{ what: "struck", count: 0 }])
    expect(strikeFigures(0, "soon")).toEqual([{ what: "struck", count: 0 }])
  })

  it("Prowlarr: the indexers it uses, and those failing when it said which", () => {
    const indexers = [{ id: 5, name: "C411" }, { id: 6, name: "TR4KER", enable: false }, { id: 7, name: "Old Reel" }]
    expect(indexerFigures(indexers, 1)).toEqual([{ what: "indexers", count: 2 }, { what: "failing", count: 1 }])
    expect(indexerFigures(indexers, undefined)).toEqual([{ what: "indexers", count: 2 }])
  })

  it("Sonarr: a series it doesn't monitor wants nothing, and one with more files than episodes counted wants none", () => {
    const series = (monitored: boolean, episodeCount: number, episodeFileCount: number, sizeOnDisk: number) =>
      ({ monitored, statistics: { episodeCount, episodeFileCount, sizeOnDisk } }) as SonarrSeries
    expect(seriesFigures([series(true, 10, 4, 100), series(false, 8, 0, 0), series(true, 3, 5, 50)])).toEqual([
      { what: "series", count: 3 },
      { what: "wanted", count: 6 },
      { what: "size", bytes: 150 }
    ])
  })

  it("a version, without what a service writes around it", () => {
    expect(plainVersion("v5.1.2")).toBe("5.1.2")
    expect(plainVersion("4.0.6 (38c164933e)")).toBe("4.0.6")
    expect(plainVersion("1.42.1.10060-4e8b05daf")).toBe("1.42.1.10060")
    expect(plainVersion("6.0.4.10291")).toBe("6.0.4.10291")
    expect(plainVersion("develop")).toBeUndefined()
  })
})

describe("GET /api/services", () => {
  const tileOf = (overview: ServicesOverview, service: string) => {
    const { answers: _answers, service: _service, ...tile } = overview.items.find((item) => item.service === service)!
    return tile
  }

  it.effect("Radarr: its version, the later one it can be updated to, its movies", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["radarr"],
        answer: recordedHome(routes, {
          "radarr GET /api/v3/system/status": "radarr/system-status.json",
          "radarr GET /api/v3/update": "radarr/update.json"
        })
      })
      const movies = fixture("radarr/movies.json") as ReadonlyArray<RadarrMovie>
      expect(tileOf(yield* api.overview({ query: {} }), "radarr")).toEqual({
        version: "6.0.4.10291",
        newVersion: "6.1.0.10330",
        figures: movieFigures(movies)
      })
      expect(movieFigures(movies)[0]).toEqual({ what: "movies", count: movies.length })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr on its latest version names no later one; its version not answered, its figures still", () =>
    Effect.gen(function*() {
      const latest = yield* phoneOn({
        services: ["radarr"],
        answer: recordedHome(routes, {
          "radarr GET /api/v3/system/status": "radarr/system-status.json",
          "radarr GET /api/v3/update": "radarr/update-latest.json"
        })
      })
      expect(tileOf(yield* latest.api.overview({ query: {} }), "radarr")).toMatchObject({ version: "6.0.4.10291" })
      expect(tileOf(yield* latest.api.overview({ query: {} }), "radarr")).not.toHaveProperty("newVersion")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr's failing indexers are kept a minute; a pull reads them anew", () =>
    Effect.gen(function*() {
      let statuses: ReadonlyArray<unknown> = [{ indexerId: 5, disabledTill: "2999-01-01T00:00:00Z" }]
      const { api } = yield* phoneOn({
        services: ["prowlarr"],
        answer: recordedHome(routes, {
          "prowlarr GET /api/v1/indexer": { json: [{ id: 5, name: "C411", enable: true }] },
          "prowlarr GET /api/v1/indexerstatus": () => ({ json: statuses })
        })
      })
      const figures = (overview: ServicesOverview) => tileOf(overview, "prowlarr").figures
      const failing = [{ what: "indexers", count: 1 }, { what: "failing", count: 1 }]
      expect(figures(yield* api.overview({ query: {} }))).toEqual(failing)
      statuses = []
      expect(figures(yield* api.overview({ query: {} }))).toEqual(failing)
      expect(figures(yield* api.overview({ query: { read: "now" } })))
        .toEqual([{ what: "indexers", count: 1 }, { what: "failing", count: 0 }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that says nothing more than its figures has no version", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["radarr"], answer: recordedHome(routes) })
      const tile = tileOf(yield* api.overview({ query: {} }), "radarr")
      expect(Object.keys(tile)).toEqual(["figures"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that doesn't answer is asked nothing more, and says nothing of itself", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["radarr"], answer: recordedHome({}) })
      expect((yield* api.overview({ query: {} })).items).toEqual([{ service: "radarr", answers: false }])
      expect(home.calls).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin: its version and what its library holds", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["jellyfin"],
        answer: recordedHome(routes, {
          "jellyfin GET /System/Info/Public": "jellyfin/system-info-public.json",
          "jellyfin GET /Items/Counts": "jellyfin/counts.json"
        })
      })
      expect(tileOf(yield* api.overview({ query: {} }), "jellyfin")).toEqual({
        version: "10.11.3",
        figures: [{ what: "movies", count: 412 }, { what: "series", count: 57 }, { what: "episodes", count: 3104 }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex: its version without its build, and its library's totals; one total not answered, no figures", () =>
    Effect.gen(function*() {
      const totals: Readonly<Record<string, number>> = { "1": 412, "2": 57, "4": 3104 }
      const total = (missing?: string): Recording => (call) => {
        const type = new URLSearchParams(call.path.split("?")[1]).get("type") ?? ""
        return type === missing
          ? { status: 500 }
          : { json: { MediaContainer: { size: 0, totalSize: totals[type], offset: 0 } } }
      }
      const plexRoutes = {
        "plex GET /status/sessions": "plex/sessions-none.json",
        "plex GET /identity": "plex/identity.json"
      }
      const whole = yield* phoneOn({
        services: ["plex"],
        answer: recordedHome({ ...plexRoutes, "plex GET /library/all": total() })
      })
      expect(tileOf(yield* whole.api.overview({ query: {} }), "plex")).toEqual({
        version: "1.42.1.10060",
        figures: [{ what: "movies", count: 412 }, { what: "series", count: 57 }, { what: "episodes", count: 3104 }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex not answering one of its totals: no figures, rather than a library half counted", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["plex"],
        answer: recordedHome({
          "plex GET /status/sessions": "plex/sessions-none.json",
          "plex GET /library/all": (call) =>
            call.path.includes("type=4") ? { status: 500 } : { json: { MediaContainer: { size: 0, totalSize: 9 } } }
        })
      })
      expect((yield* api.overview({ query: {} })).items).toEqual([{ service: "plex", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex answering without how many it holds: no figures, rather than a library of none", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["plex"],
        answer: recordedHome({
          "plex GET /status/sessions": "plex/sessions-none.json",
          // Asked for none of its items, the list's own size is always 0: it is no count.
          "plex GET /library/all": { json: { MediaContainer: { size: 0 } } }
        })
      })
      expect((yield* api.overview({ query: {} })).items).toEqual([{ service: "plex", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr, Bazarr, qBittorrent and Cleanuparr: each its own figures", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["qbittorrent", "seerr", "cleanuparr", "bazarr"],
        answer: recordedHome(routes, {
          "seerr GET /api/v1/status": "seerr/status.json",
          "seerr GET /api/v1/request/count": "seerr/request-count.json",
          "bazarr GET /api/system/status": "bazarr/status.json",
          "bazarr GET /api/badges": "bazarr/badges.json",
          "qbittorrent GET /api/v2/app/version": { body: "v5.1.2" },
          "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json",
          "cleanuparr GET /api/jobs/QueueCleaner": "cleanuparr/job-queue-cleaner.json"
        })
      })
      const overview = yield* api.overview({ query: {} })
      expect(tileOf(overview, "seerr")).toEqual({
        version: "3.0.1",
        figures: [{ what: "toAnswer", count: 2 }, { what: "approved", count: 314 }, { what: "available", count: 287 }]
      })
      expect(tileOf(overview, "bazarr")).toEqual({
        version: "1.6.3",
        figures: [{ what: "subtitlesMissing", count: 41 }, { what: "episodes", count: 28 }, {
          what: "movies",
          count: 13
        }]
      })
      expect(tileOf(overview, "qbittorrent")).toMatchObject({
        version: "5.1.2",
        figures: [{ what: "torrents", count: 4 }, { what: "seeding" }, { what: "size" }]
      })
      const strikes = fixture("cleanuparr/strikes.json") as { readonly items: ReadonlyArray<unknown> }
      expect(tileOf(overview, "cleanuparr")).toEqual({
        figures: [
          { what: "struck", count: strikes.items.length },
          { what: "nextRun", at: Date.parse("2026-11-19T12:05:00+00:00") }
        ]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("every service Quai Home reaches, in the tile's order", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => [item.service, item.answers])).toEqual([
        ["radarr", true],
        ["sonarr", true],
        ["prowlarr", true],
        ["qbittorrent", true],
        ["jellyfin", true],
        ["seerr", true],
        ["reclaimerr", true],
        ["cleanuparr", true]
      ])
    }).pipe(Effect.provide(TestApp)))

  const maintainerrRoutes: Readonly<Record<string, Recording>> = {
    "maintainerr GET /api/collections": "maintainerr/collections.json",
    "maintainerr GET /api/collections/media/1/content/1": "maintainerr/content-movies.json",
    "maintainerr GET /api/collections/media/2/content/1": "maintainerr/content-seasons.json",
    "maintainerr GET /api/collections/exclusions/1/content/1": "maintainerr/exclusions-movies.json",
    "maintainerr GET /api/collections/exclusions/2/content/1": "maintainerr/exclusions-none.json",
    "maintainerr GET /api/app/status": "maintainerr/status.json"
  }

  it.effect("a home with Maintainerr: its row after Reclaimerr's, its version and what it is about to delete", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["cleanuparr", "maintainerr", "reclaimerr"],
        answer: recordedHome(routes, maintainerrRoutes)
      })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => item.service)).toEqual(["reclaimerr", "maintainerr", "cleanuparr"])
      expect(overview.items[1]).toEqual({
        service: "maintainerr",
        answers: true,
        version: "3.34.0",
        // Cars 2 and two seasons of Severance; Up is excluded.
        figures: [
          { what: "going", count: 3 },
          { what: "next", at: Date.parse("2027-01-05T00:00:00Z") },
          { what: "toWinBack", bytes: 231_096 }
        ]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Maintainerr not answering: its row says so", () =>
    Effect.gen(function*() {
      const silent = yield* phoneOn({ answer: recordedHome({}), services: ["maintainerr"] })
      expect(yield* silent.api.overview({ query: {} })).toEqual({ items: [{ service: "maintainerr", answers: false }] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Maintainerr can't read it: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, maintainerrRoutes),
        services: ["radarr", "maintainerr"]
      }, "beforeMaintainerr")
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => item.service)).toEqual(["radarr"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Jellyfin and Plex: both answer", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ ...routes, "plex GET /status/sessions": "plex/sessions.json" }),
        services: ["jellyfin", "plex"]
      })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items).toEqual([{ service: "jellyfin", answers: true }, { service: "plex", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex alone, playing nothing: it answers", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ "plex GET /status/sessions": "plex/sessions-none.json" }),
        services: ["plex"]
      })
      expect(yield* api.overview({ query: {} })).toEqual({ items: [{ service: "plex", answers: true }] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex not answering: its row says so", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome({}), services: ["plex"] })
      expect(yield* api.overview({ query: {} })).toEqual({ items: [{ service: "plex", answers: false }] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Plex can't read it: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ "plex GET /status/sessions": "plex/sessions.json" }),
        services: ["radarr", "plex"]
      }, "beforePlex")
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => item.service)).toEqual(["radarr"])
    }).pipe(Effect.provide(TestApp)))

  const gluetunRoutes: Readonly<Record<string, Recording>> = {
    "gluetun GET /v1/vpn/status": "gluetun/vpn-status-running.json",
    "gluetun GET /v1/publicip/ip": "gluetun/publicip.json",
    "gluetun GET /v1/portforward": "gluetun/portforward.json"
  }

  it.effect("a home with Gluetun: its row last, with what it says of its VPN", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["radarr", "gluetun"],
        answer: recordedHome(routes, gluetunRoutes)
      })
      const overview = yield* api.overview({ query: {} })
      expect(answering(overview.items)).toEqual([
        { service: "radarr", answers: true },
        {
          service: "gluetun",
          answers: true,
          details: ["VPN up · Amsterdam, Netherlands", "185.107.56.20 · port 51413 forwarded"]
        }
      ])
      expect(overview.vpn).toEqual({
        status: "running",
        up: true,
        place: "Amsterdam, Netherlands",
        address: "185.107.56.20",
        forwardedPort: 51413
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun saying its VPN runs without an address nor a forwarded port: down, no way out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["gluetun"],
        answer: recordedHome({
          ...gluetunRoutes,
          "gluetun GET /v1/publicip/ip": "gluetun/publicip-none.json",
          "gluetun GET /v1/portforward": "gluetun/portforward-none.json"
        })
      })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items).toEqual([{ service: "gluetun", answers: true, details: ["VPN down · no way out"] }])
      expect(overview.vpn).toEqual({ status: "no way out", up: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun without an address but forwarding a port: up, it only missed its address", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["gluetun"],
        answer: recordedHome({ ...gluetunRoutes, "gluetun GET /v1/publicip/ip": "gluetun/publicip-none.json" })
      })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items).toEqual([{
        service: "gluetun",
        answers: true,
        details: ["VPN up", "port 51413 forwarded"]
      }])
      expect(overview.vpn).toEqual({ status: "running", up: true, forwardedPort: 51413 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun answering its VPN's status alone (a role that allows nothing else), or not at all", () =>
    Effect.gen(function*() {
      const only = yield* phoneOn({
        services: ["gluetun"],
        answer: recordedHome({ "gluetun GET /v1/vpn/status": "gluetun/vpn-status-stopped.json" })
      })
      const overview = yield* only.api.overview({ query: {} })
      expect(overview.items).toEqual([{
        service: "gluetun",
        answers: true,
        details: ["VPN down · stopped"]
      }])
      expect(overview.vpn).toEqual({ status: "stopped", up: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun not answering: its row says so, with nothing under it", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["gluetun"], answer: recordedHome({}) })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items).toEqual([{ service: "gluetun", answers: false }])
      expect(overview.vpn).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the VPN can't read Gluetun: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { services: ["radarr", "gluetun"], answer: recordedHome(routes, gluetunRoutes) },
        "beforeVpn"
      )
      const overview = yield* api.overview({ query: {} })
      expect(answering(overview.items)).toEqual([{ service: "radarr", answers: true }])
      expect(overview.vpn).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  const bazarrRoutes = { "bazarr GET /api/system/status": "bazarr/status.json" }

  it.effect("a home with Bazarr: whether it answers", () =>
    Effect.gen(function*() {
      const up = yield* phoneOn({ services: ["radarr", "bazarr"], answer: recordedHome(routes, bazarrRoutes) })
      expect(answering((yield* up.api.overview({ query: {} })).items)).toEqual([
        { service: "radarr", answers: true },
        { service: "bazarr", answers: true }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Bazarr not answering: its row says so", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["bazarr"], answer: recordedHome({}) })
      expect((yield* api.overview({ query: {} })).items).toEqual([{ service: "bazarr", answers: false }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the subtitles can't read Bazarr: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { services: ["radarr", "bazarr"], answer: recordedHome(routes, bazarrRoutes) },
        "beforeSubtitles"
      )
      expect(answering((yield* api.overview({ query: {} })).items)).toEqual([{ service: "radarr", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  const spotarrRoutes = { "spotarr POST /api/spotarr.v1.SpotarrService/GetStatus": "spotarr/status.json" }

  it.effect("a home with Spotarr: whether it answers, and its version", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["radarr", "spotarr"], answer: recordedHome(routes, spotarrRoutes) })
      const overview = yield* api.overview({ query: {} })
      expect(answering(overview.items)).toEqual([
        { service: "radarr", answers: true },
        { service: "spotarr", answers: true }
      ])
      expect(overview.items.find((item) => item.service === "spotarr")?.version).toBe("0.20.0")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Spotarr refusing its token, or not answering: its row says it doesn't answer", () =>
    Effect.gen(function*() {
      const refused = { status: 401, json: { code: "unauthenticated", message: "missing or invalid API token" } }
      const { api } = yield* phoneOn({
        services: ["spotarr"],
        answer: recordedHome({ "spotarr POST /api/spotarr.v1.SpotarrService/GetStatus": refused })
      })
      expect((yield* api.overview({ query: {} })).items).toEqual([{ service: "spotarr", answers: false }])
      const silent = yield* phoneOn({ services: ["spotarr"], answer: recordedHome({}) })
      expect((yield* silent.api.overview({ query: {} })).items).toEqual([{ service: "spotarr", answers: false }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Spotarr: nothing of it", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["radarr"], answer: recordedHome(routes, spotarrRoutes) })
      expect(answering((yield* api.overview({ query: {} })).items)).toEqual([{ service: "radarr", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Spotarr can't read it: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { services: ["radarr", "spotarr"], answer: recordedHome(routes, spotarrRoutes) },
        "beforeSpotarr"
      )
      expect(answering((yield* api.overview({ query: {} })).items)).toEqual([{ service: "radarr", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Transmission: whether it answers", () =>
    Effect.gen(function*() {
      const stats = { arguments: { downloadSpeed: 2_500_000, uploadSpeed: 40_000 }, result: "success" }
      const { api, home } = yield* phoneOn({
        answer: recordedHome({ ...routes, [transmissionRoute]: transmissionRpc({ "session-stats": { json: stats } }) }),
        services: ["radarr", "transmission"]
      })
      const overview = yield* api.overview({ query: {} })
      expect(answering(overview.items)).toEqual([{ service: "radarr", answers: true }, {
        service: "transmission",
        answers: true
      }])
      // Whether it answers (its speeds), then its version and its torrents, for its service tile.
      expect(home.calls.filter((call) => call.service === "transmission")).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Transmission refusing what it is asked (a 200 that isn't a success) doesn't answer", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ ...routes, [transmissionRoute]: transmissionRpc({}) }),
        services: ["transmission"]
      })
      const overview = yield* api.overview({ query: {} })
      expect(overview.items).toEqual([{ service: "transmission", answers: false }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the services Quai Home reaches; one that didn't answer is said so", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/transfer/info": { status: 500 } }),
        services: ["radarr", "qbittorrent"]
      })
      const overview = yield* api.overview({ query: {} })
      expect(answering(overview.items)).toEqual([
        { service: "radarr", answers: true },
        { service: "qbittorrent", answers: false }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("each service with its web addresses, answering or not; one without any has no link", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/transfer/info": { status: 500 } }),
        services: ["radarr", "qbittorrent", "seerr"],
        webUrls: {
          radarr: ["http://umbrel.local:7878", "https://radarr.example.com"],
          qbittorrent: ["http://umbrel.local:8080"]
        }
      })
      expect(answering((yield* api.overview({ query: {} })).items)).toEqual([
        { service: "radarr", answers: true, webUrls: ["http://umbrel.local:7878", "https://radarr.example.com"] },
        { service: "qbittorrent", answers: false, webUrls: ["http://umbrel.local:8080"] },
        { service: "seerr", answers: true }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503, nothing partial", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* home.disconnect
      expect(Exit.isFailure(yield* Effect.exit(api.overview({ query: {} })))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})

describe("a home that downloads with SABnzbd", () => {
  // Recorded: one job downloading, one waiting behind it, one paused.
  const sabnzbd = { "sabnzbd GET /api": "sabnzbd/queue.json" }
  const down = Math.round(14534.44 * 1024)

  it.effect("an older iPhone reads the queue without the new fields or a history read", () =>
    Effect.gen(function*() {
      const { transfers, home } = yield* phoneOn(
        { services: ["sabnzbd"], answer: recordedHome(sabnzbd) },
        "beforeJobStages"
      )
      const listed = yield* transfers.torrents()
      expect(listed.torrents).toHaveLength(3)
      expect(listed.torrents[1]).not.toHaveProperty("jobStage")
      expect(listed).not.toHaveProperty("processingUnavailable")
      expect(home.calls.some(({ path }) => path.includes("mode=history"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an empty queue can still have a job waiting for processing, then none once it finishes", () =>
    Effect.gen(function*() {
      let history = "history-unpacking"
      const { home, transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) =>
            path.includes("mode=history")
              ? { json: fixture(`sabnzbd/${history}.json`) }
              : { json: { queue: { version: "4.5.5", kbpersec: "0", slots: [] } } }
        })
      })
      yield* transfers.transfers()
      expect(home.calls.some(({ path }) => path.includes("mode=history"))).toBe(false)
      const listed = yield* transfers.torrents()
      expect(listed.torrents).toMatchObject([{
        hash: "sabnzbd_nzo_qxuqmlqz",
        jobStage: "waiting",
        sizeBytes: 750_000_000,
        removable: false,
        down: 0
      }])
      expect(listed.torrents[0]?.stageProgress).toBeUndefined()
      history = "history"
      yield* TestClock.adjust(movingAnswerKeptMs + 1)
      expect((yield* transfers.torrents()).torrents).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a new queue read sees a job that moved to history since the screen opened", () =>
    Effect.gen(function*() {
      let moved = false
      const { transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => {
            if (path.includes("mode=history")) {
              return { json: moved ? fixture("sabnzbd/history-unpacking.json") : { history: { slots: [] } } }
            }
            return {
              json: moved ? { queue: { version: "4.5.5", kbpersec: "0", slots: [] } } : fixture("sabnzbd/queue.json")
            }
          }
        })
      })
      // Home reads the queue before Transfers first asks for history.
      yield* transfers.transfers()
      yield* TestClock.adjust(1000)
      expect((yield* transfers.torrents()).torrents.some((job) => job.hash === "sabnzbd_nzo_qxuqmlqz")).toBe(true)
      moved = true
      yield* TestClock.adjust(movingAnswerKeptMs - 1000)
      expect((yield* transfers.torrents()).torrents).toMatchObject([{
        hash: "sabnzbd_nzo_qxuqmlqz",
        jobStage: "waiting"
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a job in both answers appears once, processing, with no download speed or time left", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => ({
            json: fixture(path.includes("mode=history") ? "sabnzbd/history-unpacking.json" : "sabnzbd/queue.json")
          })
        })
      })
      const { torrents } = yield* transfers.torrents()
      expect(torrents).toHaveLength(3)
      const processing = torrents.find((job) => job.hash === "sabnzbd_nzo_qxuqmlqz")
      expect(processing).toMatchObject({ jobStage: "waiting", down: 0, removable: false })
      expect(processing?.remainingSeconds).toBeUndefined()
      for (const action of ["pause", "resume", "remove"] as const) {
        const refusal = yield* Effect.flip(transfers.act({
          params: { action },
          payload: { client: "sabnzbd", hash: "sabnzbd_nzo_qxuqmlqz" }
        }))
        expect(refusal._tag).toBe("NotFound")
      }
      expect(home.calls.some(({ method }) => method === "POST")).toBe(false)
      expect(torrents.find((job) => job.hash === "sabnzbd_nzo_upeyb_xo")?.jobStage).toBe("queued")
    }).pipe(Effect.provide(TestApp)))

  it.effect("two instances can have the same job id at different stages", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        services: ["sabnzbd", "sabnzbd-2"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => ({
            json: fixture(path.includes("mode=history") ? "sabnzbd/history.json" : "sabnzbd/queue.json")
          }),
          "sabnzbd-2 GET /api": ({ path }) => ({
            json: fixture(path.includes("mode=history") ? "sabnzbd/history-unpacking.json" : "sabnzbd/queue.json")
          })
        })
      })
      const listed = yield* transfers.torrents()
      const jobs = listed.torrents.filter((job) => job.hash === "sabnzbd_nzo_qxuqmlqz")
      expect(jobs.map((job) => [job.instance?.id, job.jobStage])).toEqual([
        ["sabnzbd", undefined],
        ["sabnzbd-2", "waiting"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a failed processing read keeps the queue and names the instance", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) =>
            path.includes("mode=history") ? { status: 503 } : { json: fixture("sabnzbd/queue.json") }
        })
      })
      const listed = yield* transfers.torrents()
      expect(listed.torrents).toHaveLength(3)
      expect(listed.processingUnavailable).toEqual([{ id: "sabnzbd", name: "SABnzbd" }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its service tile: its version and its jobs, with no seeding to count", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ services: ["sabnzbd"], answer: recordedHome(sabnzbd) })
      expect((yield* api.overview({ query: {} })).items).toEqual([{
        service: "sabnzbd",
        answers: true,
        version: "4.5.5",
        figures: [{ what: "torrents", count: 3 }, { what: "size", bytes: 1_425_004_298 }]
      }])
      // Whether it answers, its version and its jobs: one read of its queue.
      expect(new Set(home.calls.map((call) => call.path))).toEqual(new Set(["/api?mode=queue&output=json"]))
    }).pipe(Effect.provide(TestApp)))

  it.effect("the Transfers tile: what it takes, nothing sent, its jobs downloading or stopped", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ services: ["sabnzbd"], answer: recordedHome(sabnzbd) })
      expect(yield* transfers.transfers()).toEqual({
        speeds: { down, up: 0 },
        counts: { downloading: 2, seeding: 0, stopped: 1 },
        notAnswering: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("with a torrent client: their speeds added up, their torrents listed together", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        services: ["qbittorrent", "sabnzbd"],
        answer: recordedHome({
          ...routes,
          ...sabnzbd,
          "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json"
        })
      })
      expect((yield* transfers.transfers()).speeds).toEqual({ down: 12_400_000 + down, up: 1_100_000 })
      const { torrents, unavailable } = yield* transfers.torrents()
      expect(unavailable).toEqual([])
      expect(torrents.filter((torrent) => torrent.client === "sabnzbd").map((torrent) => [torrent.hash, torrent.state]))
        .toEqual([
          ["sabnzbd_nzo_qxuqmlqz", "downloading"],
          ["sabnzbd_nzo_upeyb_xo", "downloading"],
          ["sabnzbd_nzo_md8nbcvw", "paused"]
        ])
      expect(torrents.some((torrent) => torrent.client === "qbittorrent")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("SABnzbd refusing its key, or not answering: named, no speeds", () =>
    Effect.gen(function*() {
      const refused = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({ "sabnzbd GET /api": { status: 403, body: "API Key Incorrect" } })
      })
      expect(yield* refused.transfers.transfers()).toEqual({ notAnswering: ["sabnzbd"] })
      expect((yield* refused.api.overview({ query: {} })).items).toEqual([{ service: "sabnzbd", answers: false }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("pauses a job and removes it with its files, by SABnzbd's own id; what it refuses is said", () =>
    Effect.gen(function*() {
      const answers = (call: { readonly path: string }) =>
        call.path.includes("name=delete") ? { json: { status: false, nzo_ids: [] } } : { json: { status: true } }
      const { home, transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({ ...sabnzbd, "sabnzbd POST /api": answers })
      })
      const job = { client: "sabnzbd", hash: "sabnzbd_nzo_upeyb_xo" } as const
      yield* transfers.act({ params: { action: "pause" }, payload: job })
      expect(home.calls.at(-1)).toMatchObject({
        method: "POST",
        path: "/api?mode=queue&name=pause&value=SABnzbd_nzo_upeyb_xo&output=json"
      })
      const refused = yield* Effect.flip(transfers.act({ params: { action: "remove" }, payload: job }))
      expect(home.calls.at(-1)?.path).toBe(
        "/api?mode=queue&name=delete&value=SABnzbd_nzo_upeyb_xo&del_files=1&output=json"
      )
      expect(refused).toMatchObject({ _tag: "TorrentActionFailed", message: "SABnzbd refused it" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before SABnzbd can't read it: its row and its jobs are left out, its speed stays", () =>
    Effect.gen(function*() {
      const { api, transfers } = yield* phoneOn(
        { services: ["radarr", "sabnzbd"], answer: recordedHome({ ...routes, ...sabnzbd }) },
        "beforeUsenet"
      )
      expect(answering((yield* api.overview({ query: {} })).items)).toEqual([{ service: "radarr", answers: true }])
      expect((yield* transfers.torrents()).torrents).toEqual([])
      expect((yield* transfers.transfers()).speeds).toEqual({ down, up: 0 })
    }).pipe(Effect.provide(TestApp)))
})

describe("a home that downloads with NZBGet", () => {
  // Recorded: one job downloading, one waiting behind it, one paused; 4.5 MB/s.
  const rpc = (answers: Readonly<Record<string, unknown>>) => (call: { readonly body?: unknown }) => {
    const method = (call.body as { readonly method: string }).method
    return method in answers ? { json: answers[method] } : { status: 404 }
  }
  const nzbget = {
    "nzbget POST /jsonrpc": rpc({
      listgroups: fixture("nzbget/listgroups.json"),
      status: fixture("nzbget/status.json"),
      version: { version: "1.1", result: "26.0" },
      editqueue: { version: "1.1", result: true }
    })
  }

  it.effect("its service tile: its version and its jobs, with no seeding to count", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["nzbget"], answer: recordedHome(nzbget) })
      expect((yield* api.overview({ query: {} })).items).toEqual([{
        service: "nzbget",
        answers: true,
        version: "26.0",
        figures: [{ what: "torrents", count: 3 }, { what: "size", bytes: 1_425_000_000 }]
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the Transfers tile and screen: its speed, its jobs by NZBGet's own ids", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ services: ["nzbget"], answer: recordedHome(nzbget) })
      expect(yield* transfers.transfers()).toEqual({
        speeds: { down: 4_532_729, up: 0 },
        counts: { downloading: 2, seeding: 0, stopped: 1 },
        notAnswering: []
      })
      expect((yield* transfers.torrents()).torrents.map((job) => [job.hash, job.state, job.down])).toEqual([
        ["1", "downloading", Math.round(31_731_430 / 7)],
        ["2", "downloading", 0],
        ["3", "paused", 0]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("pauses a job and removes it with what it took, by its number", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ services: ["nzbget"], answer: recordedHome(nzbget) })
      const job = { client: "nzbget", hash: "2" } as const
      yield* transfers.act({ params: { action: "pause" }, payload: job })
      expect(home.calls.at(-1)).toMatchObject({
        method: "POST",
        path: "/jsonrpc",
        body: { method: "editqueue", params: ["GroupPause", "", [2]], id: 1 }
      })
      yield* transfers.act({ params: { action: "remove" }, payload: job })
      expect(home.calls.at(-1)?.body).toEqual({ method: "editqueue", params: ["GroupFinalDelete", "", [2]], id: 1 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("NZBGet refusing its login: named, no speeds; a command it didn't run is said", () =>
    Effect.gen(function*() {
      const refused = yield* phoneOn({
        services: ["nzbget"],
        answer: recordedHome({ "nzbget POST /jsonrpc": { status: 401 } })
      })
      expect(yield* refused.transfers.transfers()).toEqual({ notAnswering: ["nzbget"] })
      const { transfers } = yield* phoneOn({
        services: ["nzbget"],
        answer: recordedHome({
          "nzbget POST /jsonrpc": rpc({
            listgroups: fixture("nzbget/listgroups.json"),
            editqueue: { version: "1.1", result: false }
          })
        })
      })
      const failed = yield* Effect.flip(
        transfers.act({ params: { action: "pause" }, payload: { client: "nzbget", hash: "2" } })
      )
      expect(failed).toMatchObject({ _tag: "TorrentActionFailed", message: "NZBGet refused it" })
    }).pipe(Effect.provide(TestApp)))
})

describe("GET /api/transfers", () => {
  const stats = { arguments: { downloadSpeed: 2_500_000, uploadSpeed: 40_000 }, result: "success" }
  const transmission = { [transmissionRoute]: transmissionRpc({ "session-stats": { json: stats } }) }
  const listing = { ...routes, "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json" }

  it.effect("the download client's speeds, in bytes per second", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ answer: recordedHome(routes) })
      expect(yield* transfers.transfers()).toEqual({ speeds: { down: 12_400_000, up: 1_100_000 }, notAnswering: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("how many torrents download, seed or are stopped (paused or in error), with the speeds", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ ...routes, "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json" }),
        services: ["qbittorrent"]
      })
      expect(yield* transfers.transfers()).toEqual({
        speeds: { down: 12_400_000, up: 1_100_000 },
        counts: { downloading: 1, seeding: 1, stopped: 2 },
        notAnswering: []
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("several download clients: their torrents counted together", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({
          ...routes,
          "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json",
          [transmissionRoute]: transmissionRpc({
            "session-stats": { json: stats },
            "torrent-get": "transmission/torrent-get-all.json"
          })
        }),
        services: ["qbittorrent", "transmission"]
      })
      expect((yield* transfers.transfers()).counts).toEqual({ downloading: 2, seeding: 2, stopped: 4 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client with no torrent counts none", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ ...routes, "qbittorrent GET /api/v2/torrents/info": { json: [] } }),
        services: ["qbittorrent"]
      })
      expect((yield* transfers.transfers()).counts).toEqual({ downloading: 0, seeding: 0, stopped: 0 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client that gives its speeds but doesn't list its torrents: the speeds, and no counts", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ ...routes, "qbittorrent GET /api/v2/torrents/info": { status: 500 } }),
        services: ["qbittorrent"]
      })
      expect(yield* transfers.transfers()).toEqual({ speeds: { down: 12_400_000, up: 1_100_000 }, notAnswering: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("several download clients: their speeds added up", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ ...routes, ...transmission }),
        services: ["qbittorrent", "transmission"]
      })
      expect(yield* transfers.transfers()).toEqual({ speeds: { down: 14_900_000, up: 1_140_000 }, notAnswering: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("one that didn't answer is named, the other's speeds stay; none answering: no speeds", () =>
    Effect.gen(function*() {
      const one = yield* phoneOn({ answer: recordedHome(transmission), services: ["qbittorrent", "transmission"] })
      expect(yield* one.transfers.transfers()).toEqual({
        speeds: { down: 2_500_000, up: 40_000 },
        notAnswering: ["qbittorrent"]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the only download client not answering: no speeds, and its name", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ answer: recordedHome({}), services: ["radarr", "qbittorrent"] })
      expect(yield* transfers.transfers()).toEqual({ notAnswering: ["qbittorrent"] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without a download client: nothing to show, and no service asked", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(routes), services: ["radarr", "jellyfin"] })
      expect(yield* transfers.transfers()).toEqual({ notAnswering: [] })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Transmission can't read its name: its speeds stay, its name is left out", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome(routes, { [transmissionRoute]: transmissionRpc({}) }),
        services: ["qbittorrent", "transmission"]
      }, "before")
      expect(yield* transfers.transfers()).toEqual({ speeds: { down: 12_400_000, up: 1_100_000 }, notAnswering: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("followed: asked again within the 5 s, nothing more is asked; after them, the client is asked again", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(listing), services: ["qbittorrent"] })
      yield* transfers.transfers()
      yield* TestClock.adjust(movingAnswerKeptMs - 1)
      yield* transfers.transfers()
      // Its speeds and its torrents: two calls a read.
      expect(home.calls).toHaveLength(2)
      yield* TestClock.adjust(1)
      yield* transfers.transfers()
      expect(home.calls).toHaveLength(4)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the Services tile read a minute ago doesn't hold the speeds back", () =>
    Effect.gen(function*() {
      const { api, home, transfers } = yield* phoneOn({ answer: recordedHome(listing), services: ["qbittorrent"] })
      yield* api.overview({ query: {} })
      yield* TestClock.adjust(movingAnswerKeptMs)
      yield* transfers.transfers()
      // The Services tile's calls (its speeds, its version, its torrents), then the speeds and the torrents again.
      expect(home.calls).toHaveLength(5)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* home.disconnect
      expect(Exit.isFailure(yield* Effect.exit(transfers.transfers()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})

describe("GET /api/transfers/torrents", () => {
  const listed = { "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json" } as const
  const inTransmission = {
    [transmissionRoute]: transmissionRpc({ "torrent-get": "transmission/torrent-get-all.json" })
  }

  it.effect("every torrent of the download client: what it does now, its speeds, its time left, its tracker", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ answer: recordedHome(listed), services: ["qbittorrent"] })
      const read = yield* transfers.torrents()
      expect(read.unavailable).toEqual([])
      expect(read.torrents.map((torrent) => [torrent.state, torrent.down, torrent.up])).toEqual([
        ["downloading", 8_388_608, 102_400],
        ["seeding", 0, 31_200],
        ["paused", 0, 0],
        ["error", 0, 0]
      ])
      expect(read.torrents[0]).toEqual({
        hash: "8bb0fb90441a2c49557697a3f0b5ebf949cd540e",
        name: "Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED",
        client: "qbittorrent",
        instance: { id: "qbittorrent", name: "qBittorrent" },
        state: "downloading",
        progress: 0.4199,
        sizeBytes: 9_876_543_210,
        down: 8_388_608,
        up: 102_400,
        remainingSeconds: 683,
        ratio: 0.01,
        tracker: "tracker.aurora.example",
        addedAt: 1_797_320_710,
        removable: true
      })
      // Seeding, it has no time left; with no tracker working, none is said.
      expect(read.torrents[1]).not.toHaveProperty("remainingSeconds")
      expect(read.torrents[2]).not.toHaveProperty("tracker")
    }).pipe(Effect.provide(TestApp)))

  it.effect("several download clients: the torrents of each, with which has it", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ ...listed, ...inTransmission }),
        services: ["qbittorrent", "transmission"]
      })
      const read = yield* transfers.torrents()
      expect(read.torrents.map((torrent) => torrent.client)).toEqual([
        ...Array.from({ length: 4 }, () => "qbittorrent"),
        ...Array.from({ length: 4 }, () => "transmission")
      ])
      expect(read.unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("one that didn't answer is named, the other's torrents stay", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome(inTransmission),
        services: ["qbittorrent", "transmission"]
      })
      const read = yield* transfers.torrents()
      expect(read.torrents).toHaveLength(4)
      expect(read.unavailable).toEqual(["qbittorrent"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client with no torrent: an empty list, and nothing missing", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({
        answer: recordedHome({ "qbittorrent GET /api/v2/torrents/info": { json: [] } }),
        services: ["qbittorrent"]
      })
      expect(yield* transfers.torrents()).toEqual({ torrents: [], unavailable: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without a download client: nothing listed, and no service asked", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(listed), services: ["radarr", "jellyfin"] })
      expect(yield* transfers.torrents()).toEqual({ torrents: [], unavailable: [] })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Transmission can't read its name: its torrents and its name are left out", () =>
    Effect.gen(function*() {
      const before = yield* phoneOn({
        answer: recordedHome({ ...listed, ...inTransmission }),
        services: ["qbittorrent", "transmission"]
      }, "before")
      expect((yield* before.transfers.torrents()).torrents.map((torrent) => torrent.client)).toEqual(
        Array.from({ length: 4 }, () => "qbittorrent")
      )
      const silent = yield* phoneOn(
        { answer: recordedHome(listed), services: ["qbittorrent", "transmission"] },
        "before"
      )
      expect((yield* silent.transfers.torrents()).unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("followed: asked again within the 5 s, nothing more is asked; after them, the client is asked again", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(listed), services: ["qbittorrent"] })
      yield* transfers.torrents()
      yield* TestClock.adjust(movingAnswerKeptMs - 1)
      yield* transfers.torrents()
      expect(home.calls).toHaveLength(1)
      yield* TestClock.adjust(1)
      yield* transfers.torrents()
      expect(home.calls).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ answer: recordedHome(listed) })
      yield* home.disconnect
      expect(Exit.isFailure(yield* Effect.exit(transfers.torrents()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/transfers/priority", () => {
  const sab = { client: "sabnzbd", instance: "sabnzbd", hash: "sabnzbd_nzo_upeyb_xo" } as const
  const change = { job: sab, from: "normal", to: "high" } as const
  const empty = { history: { slots: [] } }
  const queue = (priority: string) => ({
    queue: {
      version: "4.5.5",
      kbpersec: "0",
      slots: [{ nzo_id: "SABnzbd_nzo_upeyb_xo", filename: "One", status: "Queued", mb: "1", mbleft: "1", priority }]
    }
  })

  it.effect("reads a priority only on the queue and keeps the previous iPhone's answer unchanged", () =>
    Effect.gen(function*() {
      const options = {
        services: ["sabnzbd" as const],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => ({
            json: path.includes("mode=history") ? empty : fixture("sabnzbd/queue.json")
          })
        })
      }
      const { transfers } = yield* phoneOn(options, "beforeJobPriority")
      const { torrents } = yield* transfers.torrents()
      expect(torrents[1]?.jobStage).toBe("queued")
      expect(torrents.every((job) => !("priority" in job))).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("one SABnzbd instance changes, then the next reader sees it before the queue expires", () =>
    Effect.gen(function*() {
      let priority = "Normal"
      const { transfers, home } = yield* phoneOn({
        services: ["sabnzbd", "sabnzbd-2"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => ({ json: path.includes("mode=history") ? empty : queue("Normal") }),
          "sabnzbd-2 GET /api": ({ path }) => ({ json: path.includes("mode=history") ? empty : queue(priority) }),
          "sabnzbd-2 POST /api": () => {
            priority = "High"
            return { json: { position: 0 } }
          }
        })
      })
      const priorities = () =>
        Effect.map(transfers.torrents(), ({ torrents }) => torrents.map((job) => job.priority?.current))
      expect(yield* priorities()).toEqual(["normal", "normal"])
      yield* TestClock.adjust("1 second")
      const payload = { ...change, job: { ...sab, instance: "sabnzbd-2" } }
      yield* transfers.setJobPriority({ payload })
      expect(yield* priorities()).toEqual(["normal", "high"])
      expect(Exit.isFailure(yield* Effect.exit(transfers.setJobPriority({ payload })))).toBe(true)
      expect(home.calls.filter((call) => call.method === "POST")).toMatchObject([{
        service: "sabnzbd-2",
        path: "/api?mode=queue&name=priority&value=SABnzbd_nzo_upeyb_xo&value2=1&output=json"
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("priority cannot reappear from a cached queue after a job leaves processing", () =>
    Effect.gen(function*() {
      let stage = "queue"
      const { transfers } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => {
            if (path.includes("mode=history")) {
              const slots = stage === "processing" ? [{ nzo_id: sab.hash, name: "One", status: "Moving" }] : []
              return { json: { history: { slots } } }
            }
            return { json: stage === "queue" ? queue("Normal") : { queue: { ...queue("Normal").queue, slots: [] } } }
          }
        })
      })
      expect((yield* transfers.torrents()).torrents[0]?.priority?.current).toBe("normal")
      stage = "processing"
      yield* TestClock.adjust("1 second")
      const processing = (yield* transfers.torrents()).torrents
      expect(processing).toMatchObject([{ jobStage: "moving" }])
      expect(processing[0]?.priority).toBeUndefined()
      stage = "finished"
      yield* TestClock.adjust("1 second")
      expect((yield* transfers.torrents()).torrents).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a second reader changed the priority or the job moved to processing since the list was read", () =>
    Effect.gen(function*() {
      let priority = "Normal"
      let processing = false
      const { transfers, home } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => {
            if (!path.includes("mode=history")) return { json: queue(priority) }
            const slots = processing ? [{ nzo_id: sab.hash, status: "Moving", name: "One" }] : []
            return { json: { history: { slots } } }
          }
        })
      })
      expect((yield* transfers.torrents()).torrents[0]?.priority?.current).toBe("normal")
      yield* TestClock.adjust("1 second")
      priority = "Low"
      expect(Exit.isFailure(yield* Effect.exit(transfers.setJobPriority({ payload: change })))).toBe(true)
      priority = "Normal"
      processing = true
      expect(Exit.isFailure(yield* Effect.exit(transfers.setJobPriority({ payload: change })))).toBe(true)
      expect((yield* transfers.torrents()).torrents[0]?.priority).toBeUndefined()
      expect(home.calls.some((call) => call.method === "POST")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("rejects an unsupported level, absent job, wrong instance, paused job or torrent without writing", () =>
    Effect.gen(function*() {
      const { transfers, home } = yield* phoneOn({
        services: ["sabnzbd", "qbittorrent"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => ({
            json: path.includes("mode=history") ? empty : fixture("sabnzbd/queue.json")
          }),
          "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json"
        })
      })
      for (
        const payload of [
          { ...change, to: "veryHigh" as const },
          { ...change, to: "normal" as const },
          { ...change, job: { ...sab, hash: "gone" } },
          { ...change, job: { ...sab, hash: "sabnzbd_nzo_md8nbcvw" } },
          { ...change, job: { ...sab, instance: "qbittorrent" } },
          { ...change, job: { client: "sabnzbd" as const, hash: sab.hash } },
          {
            ...change,
            job: {
              client: "qbittorrent" as const,
              instance: "qbittorrent",
              hash: "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
            }
          }
        ]
      ) {
        expect(Exit.isFailure(yield* Effect.exit(transfers.setJobPriority({ payload })))).toBe(true)
      }
      expect(home.calls.some((call) => call.method === "POST")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("NZBGet uses its own job number and refuses a change with a false result", () =>
    Effect.gen(function*() {
      let accepted = true
      const { transfers, home } = yield* phoneOn({
        services: ["nzbget-2"],
        answer: recordedHome({
          "nzbget-2 POST /jsonrpc": ({ body }) =>
            (body as { method: string }).method === "listgroups"
              ? { json: fixture("nzbget/listgroups.json") }
              : { json: { result: accepted } }
        })
      })
      const payload = { ...change, job: { client: "nzbget", instance: "nzbget-2", hash: "2" }, to: "veryLow" } as const
      yield* transfers.setJobPriority({ payload })
      expect(home.calls.at(-1)).toMatchObject({
        service: "nzbget-2",
        body: { method: "editqueue", params: ["GroupSetPriority", "-100", [2]], id: 1 }
      })
      accepted = false
      expect(Exit.isFailure(yield* Effect.exit(transfers.setJobPriority({ payload })))).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an unavailable processing list, a refused write and an offline Home cannot report success", () =>
    Effect.gen(function*() {
      let unavailable = true
      const { transfers, home } = yield* phoneOn({
        services: ["sabnzbd"],
        answer: recordedHome({
          "sabnzbd GET /api": ({ path }) => {
            if (!path.includes("mode=history")) return { json: queue("Normal") }
            return unavailable ? { status: 503 } : { json: empty }
          },
          "sabnzbd POST /api": { json: { position: -1 } }
        })
      })
      const read = yield* transfers.torrents()
      expect(read.torrents[0]?.priority).toBeUndefined()
      expect(read.processingUnavailable).toHaveLength(1)
      const attempt = () => Effect.exit(transfers.setJobPriority({ payload: change }))
      expect(Exit.isFailure(yield* attempt())).toBe(true)
      expect(home.calls.some((call) => call.method === "POST")).toBe(false)
      unavailable = false
      expect(Exit.isFailure(yield* attempt())).toBe(true)
      yield* home.disconnect
      expect(Exit.isFailure(yield* attempt())).toBe(true)
      expect(home.calls.filter((call) => call.method === "POST")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/transfers/torrents/:action", () => {
  const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
  const listed = { "qbittorrent GET /api/v2/torrents/info": "qbittorrent/torrents-all.json" } as const
  const done = { status: 200, body: "" }
  const posts = (home: { readonly calls: ReadonlyArray<{ readonly method: string; readonly path: string }> }) =>
    home.calls.filter((call) => call.method === "POST").map((call) => call.path)
  const on = (routes: Readonly<Record<string, Recording>>, services: ReadonlyArray<string> = ["qbittorrent"]) =>
    phoneOn({ answer: recordedHome({ ...listed, ...routes }), services: [...services] as never })

  it.effect("pause and resume: qBittorrent 5 stops and starts the torrent, by its hash", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({
        "qbittorrent POST /api/v2/torrents/stop": done,
        "qbittorrent POST /api/v2/torrents/start": done
      })
      yield* transfers.act({
        params: { action: "pause" },
        payload: { client: "qbittorrent", hash: dune.toUpperCase() }
      })
      yield* transfers.act({ params: { action: "resume" }, payload: { client: "qbittorrent", hash: dune } })
      expect(posts(home)).toEqual(["/api/v2/torrents/stop", "/api/v2/torrents/start"])
      expect(home.calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
        { hashes: dune },
        { hashes: dune }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a qBittorrent before 5 has no stop: it is asked to pause, and to resume", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({
        "qbittorrent POST /api/v2/torrents/pause": done,
        "qbittorrent POST /api/v2/torrents/resume": done
      })
      yield* transfers.act({ params: { action: "pause" }, payload: { client: "qbittorrent", hash: dune } })
      yield* transfers.act({ params: { action: "resume" }, payload: { client: "qbittorrent", hash: dune } })
      expect(posts(home)).toEqual([
        "/api/v2/torrents/stop",
        "/api/v2/torrents/pause",
        "/api/v2/torrents/start",
        "/api/v2/torrents/resume"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("after it, the torrents are read anew: the list asked next says what it does now", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({ "qbittorrent POST /api/v2/torrents/stop": done })
      yield* transfers.torrents()
      // What acts reads the torrents anew, to find the one it acts on; then the list does, after the write.
      yield* transfers.act({ params: { action: "pause" }, payload: { client: "qbittorrent", hash: dune } })
      yield* transfers.torrents()
      expect(home.calls.filter((call) => call.method === "GET")).toHaveLength(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("remove: out of the client with its files, and in the journal by its name", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({ "qbittorrent POST /api/v2/torrents/delete": done })
      yield* transfers.act({ params: { action: "remove" }, payload: { client: "qbittorrent", hash: dune } })
      expect(home.calls.filter((call) => call.method === "POST")).toMatchObject([{
        path: "/api/v2/torrents/delete",
        body: { hashes: dune, deleteFiles: "true" }
      }])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "transfers.remove").map((entry) => [entry.level, entry.text]))
        .toEqual([["info", "Removed a torrent with its files: Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED"]])
      expect(entries.filter((entry) => entry.kind === "transfers.remove").map((entry) => inLanguage(entry.text, "fr")))
        .toEqual(["Torrent retiré avec ses fichiers\u00a0: Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a torrent the client no longer has: 404, and nothing asked of it", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({ "qbittorrent POST /api/v2/torrents/delete": done })
      const error = yield* Effect.flip(
        transfers.act({ params: { action: "remove" }, payload: { client: "qbittorrent", hash: "gone" } })
      )
      expect(error._tag).toBe("NotFound")
      expect(posts(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the client refusing: said in its words; not reached, or not answering: said too", () =>
    Effect.gen(function*() {
      const refusing = yield* on({})
      const refused = yield* Effect.flip(
        refusing.transfers.act({ params: { action: "pause" }, payload: { client: "qbittorrent", hash: dune } })
      )
      expect(refused._tag).toBe("TorrentActionFailed")
      expect(inLanguage(refused.message, "en")).not.toBe("nothing to ask")
      const other = yield* Effect.flip(
        refusing.transfers.act({ params: { action: "pause" }, payload: { client: "deluge", hash: dune } })
      )
      expect(other).toMatchObject({ _tag: "TorrentActionFailed", message: "Deluge isn't reached" })
      expect(inLanguage(other.message, "fr")).toBe("Deluge n'est pas joignable")
      // Past what was kept of its torrents: it is asked again, and doesn't answer.
      yield* TestClock.adjust(movingAnswerKeptMs)
      const silent = yield* phoneOn({ answer: recordedHome({}), services: ["qbittorrent"] })
      const unanswered = yield* Effect.flip(
        silent.transfers.act({ params: { action: "pause" }, payload: { client: "qbittorrent", hash: dune } })
      )
      expect(unanswered).toMatchObject({ _tag: "TorrentActionFailed", message: "qBittorrent didn't answer" })
      expect(inLanguage(unanswered.message, "fr")).toBe("qBittorrent n'a pas répondu")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Transmission: stopped and started by its RPC; one it refuses is said in its words", () =>
    Effect.gen(function*() {
      const rpc = (answers: Parameters<typeof transmissionRpc>[0]) => ({
        [transmissionRoute]: transmissionRpc({ "torrent-get": "transmission/torrent-get-all.json", ...answers })
      })
      const ok = { json: { arguments: {}, result: "success" } }
      const taking = yield* phoneOn({
        answer: recordedHome(rpc({ "torrent-stop": ok, "torrent-start": ok })),
        services: ["transmission"]
      })
      yield* taking.transfers.act({ params: { action: "pause" }, payload: { client: "transmission", hash: dune } })
      yield* taking.transfers.act({ params: { action: "resume" }, payload: { client: "transmission", hash: dune } })
      expect(taking.home.calls.map((call) => (call.body as { readonly method: string }).method)).toEqual([
        "torrent-get",
        "torrent-stop",
        "torrent-get",
        "torrent-start"
      ])
      const refusing = yield* phoneOn({ answer: recordedHome(rpc({})), services: ["transmission"] })
      const refused = yield* Effect.flip(
        refusing.transfers.act({ params: { action: "pause" }, payload: { client: "transmission", hash: dune } })
      )
      expect(refused._tag).toBe("TorrentActionFailed")
    }).pipe(Effect.provide(TestApp)))

  it.effect("rTorrent deletes no file: its torrents say so, and Remove is refused; it stops and starts them", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({
        answer: recordedHome({
          "rtorrent POST /RPC2": { status: 200, body: fixtureText("rtorrent/torrents-all.xml") }
        }),
        services: ["rtorrent"]
      })
      expect((yield* transfers.torrents()).torrents.map((torrent) => torrent.removable)).toEqual([false, false, false])
      const refused = yield* Effect.flip(
        transfers.act({ params: { action: "remove" }, payload: { client: "rtorrent", hash: dune } })
      )
      expect(refused).toMatchObject({ message: "rTorrent can't remove a torrent with its files" })
      expect(inLanguage(refused.message, "fr")).toBe("rTorrent ne peut pas retirer un torrent avec ses fichiers")
      yield* transfers.act({ params: { action: "pause" }, payload: { client: "rtorrent", hash: dune } })
      expect(home.calls.at(-1)?.body).toBe(xmlRpcMulticall([{ method: "d.stop", params: [dune.toUpperCase()] }]))
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* on({})
      yield* home.disconnect
      const error = yield* Effect.flip(
        transfers.act({ params: { action: "pause" }, payload: { client: "qbittorrent", hash: dune } })
      )
      expect(error._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(TestApp)))
})
