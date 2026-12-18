import { describe, expect, it } from "@effect/vitest"
import { type ActiveAlert, appReads, appReadsHeader, DeviceAuth, type HomeProtocol, QuaiApi } from "@quai/api"
import { speed, speeds } from "@quai/domain/integrations/downloadClient.ts"
import { playingFrom } from "@quai/domain/integrations/jellyfin.ts"
import { qbittorrentClient } from "@quai/domain/integrations/qbittorrent.ts"
import { glanceOf, serviceState, siteOf } from "@quai/domain/services/Services.ts"
import { Effect, Exit, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import {
  type FakeHomeOptions,
  makeFakeHome,
  recordedHome,
  type Recording,
  transmissionRoute,
  transmissionRpc
} from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

describe("the Services tile's line", () => {
  it("speeds in decimal units", () => {
    expect([speed(12_400_000), speed(1_000_000), speed(850_400), speed(0)]).toEqual([
      "12.4 MB/s",
      "1.0 MB/s",
      "850 KB/s",
      "0 KB/s"
    ])
    expect(speeds(qbittorrentClient, { dl_info_speed: 12_400_000, up_info_speed: 1_100_000 })).toBe(
      "↓ 12.4 MB/s · ↑ 1.1 MB/s"
    )
  })

  it("qBittorrent's speeds then what the media servers play; nothing playing, or not answering, says nothing", () => {
    const transfer = Option.some([qbittorrentClient, { dl_info_speed: 1_000_000, up_info_speed: 0 }] as const)
    const playing = Option.some(playingFrom([{ Id: "s1", NowPlayingItem: { Id: "i1", Name: "Dune" } }, { Id: "s2" }]))
    expect(glanceOf(transfer, playing)).toEqual({ glance: "↓ 1.0 MB/s · ↑ 0 KB/s · 1 playing" })
    expect(glanceOf(transfer, Option.some(playingFrom([{ Id: "s2" }])))).toEqual({ glance: "↓ 1.0 MB/s · ↑ 0 KB/s" })
    expect(glanceOf(Option.none(), playing)).toEqual({ glance: "1 playing" })
    expect(glanceOf(Option.none(), Option.none())).toEqual({})
  })
})

describe("a service on the tile", () => {
  const alert = (kind: ActiveAlert["kind"], source: HomeProtocol.HomeService, since: number): ActiveAlert => ({
    id: `${kind}:${source}`,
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
  "prowlarr GET /api/v1/health": { json: [] },
  "qbittorrent GET /api/v2/transfer/info": "qbittorrent/transfer-info.json",
  "jellyfin GET /Sessions": { json: [{ Id: "s1", NowPlayingItem: { Id: "i1", Name: "Dune" } }] },
  "seerr GET /api/v1/request": "seerr/requests-pending.json",
  "reclaimerr GET /api/v1/candidates": "reclaimerr/candidates.json",
  "cleanuparr GET /api/strikes": "cleanuparr/strikes.json"
}

/** Connects a fake home with every service, pairs an iPhone, and returns its signed-in client. */
const phoneOn = (
  options: FakeHomeOptions,
  app: "current" | "before" | "beforePlex" | "beforeVpn" | "beforeSubtitles" = "current"
) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ services: allServices, ...options })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["servicesTile"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(
          // The app says what it reads; one from before the later download clients says nothing.
          app === "before"
            ? HttpClientRequest.bearerToken(request, token)
            : HttpClientRequest.setHeader(
              HttpClientRequest.bearerToken(request, token),
              appReadsHeader,
              app === "beforePlex"
                ? appReads.downloadClients
                : app === "beforeVpn"
                ? `${appReads.downloadClients},${appReads.mediaServers}`
                : app === "beforeSubtitles"
                ? `${appReads.downloadClients},${appReads.mediaServers},${appReads.vpn}`
                : Object.values(appReads).join(",")
            )
        )))
    )
    return { home, api: api.servicesTile }
  })

describe("GET /api/services", () => {
  it.effect("every service Quai Home reaches, in the tile's order, and the line of figures", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome(routes) })
      const overview = yield* api.overview()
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
      expect(overview.glance).toBe("↓ 12.4 MB/s · ↑ 1.1 MB/s · 1 playing")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Jellyfin and Plex: both answer, and what plays on either is added up", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ ...routes, "plex GET /status/sessions": "plex/sessions.json" }),
        services: ["jellyfin", "plex"]
      })
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "jellyfin", answers: true }, { service: "plex", answers: true }])
      expect(overview.glance).toBe("3 playing")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex alone, playing nothing: it answers, and nothing on the line", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ "plex GET /status/sessions": "plex/sessions-none.json" }),
        services: ["plex"]
      })
      expect(yield* api.overview()).toEqual({ items: [{ service: "plex", answers: true }] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex not answering: its row says so", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ answer: recordedHome({}), services: ["plex"] })
      expect(yield* api.overview()).toEqual({ items: [{ service: "plex", answers: false }] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Plex can't read it: its row is left out, what it plays stays on the line", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ "plex GET /status/sessions": "plex/sessions.json" }),
        services: ["radarr", "plex"]
      }, "beforePlex")
      const overview = yield* api.overview()
      expect(overview.items.map((item) => item.service)).toEqual(["radarr"])
      expect(overview.glance).toBe("2 playing")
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
      const overview = yield* api.overview()
      expect(overview.items).toEqual([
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

  it.effect("Gluetun saying its VPN runs without an address: down, no way out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        services: ["gluetun"],
        answer: recordedHome({ ...gluetunRoutes, "gluetun GET /v1/publicip/ip": "gluetun/publicip-none.json" })
      })
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{
        service: "gluetun",
        answers: true,
        details: ["VPN down · no way out", "port 51413 forwarded"]
      }])
      expect(overview.vpn).toEqual({ status: "no way out", up: false, forwardedPort: 51413 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun answering its VPN's status alone (a role that allows nothing else), or not at all", () =>
    Effect.gen(function*() {
      const only = yield* phoneOn({
        services: ["gluetun"],
        answer: recordedHome({ "gluetun GET /v1/vpn/status": "gluetun/vpn-status-stopped.json" })
      })
      const overview = yield* only.api.overview()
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
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "gluetun", answers: false }])
      expect(overview.vpn).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the VPN can't read Gluetun: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { services: ["radarr", "gluetun"], answer: recordedHome(routes, gluetunRoutes) },
        "beforeVpn"
      )
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "radarr", answers: true }])
      expect(overview.vpn).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  const bazarrRoutes = { "bazarr GET /api/system/status": "bazarr/status.json" }

  it.effect("a home with Bazarr: whether it answers", () =>
    Effect.gen(function*() {
      const up = yield* phoneOn({ services: ["radarr", "bazarr"], answer: recordedHome(routes, bazarrRoutes) })
      expect((yield* up.api.overview()).items).toEqual([
        { service: "radarr", answers: true },
        { service: "bazarr", answers: true }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Bazarr not answering: its row says so", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ services: ["bazarr"], answer: recordedHome({}) })
      expect((yield* api.overview()).items).toEqual([{ service: "bazarr", answers: false }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the subtitles can't read Bazarr: its row is left out", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { services: ["radarr", "bazarr"], answer: recordedHome(routes, bazarrRoutes) },
        "beforeSubtitles"
      )
      expect((yield* api.overview()).items).toEqual([{ service: "radarr", answers: true }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Transmission: its speeds on the line, and whether it answers", () =>
    Effect.gen(function*() {
      const stats = { arguments: { downloadSpeed: 2_500_000, uploadSpeed: 40_000 }, result: "success" }
      const { api, home } = yield* phoneOn({
        answer: recordedHome({ ...routes, [transmissionRoute]: transmissionRpc({ "session-stats": { json: stats } }) }),
        services: ["radarr", "transmission"]
      })
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "radarr", answers: true }, { service: "transmission", answers: true }])
      expect(overview.glance).toBe("↓ 2.5 MB/s · ↑ 40 KB/s")
      // One call for both: the line and the state read the same answer.
      expect(home.calls.filter((call) => call.service === "transmission")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Transmission can't read it: its row is left out, its speeds stay on the line", () =>
    Effect.gen(function*() {
      const stats = { arguments: { downloadSpeed: 2_500_000, uploadSpeed: 40_000 }, result: "success" }
      const { api } = yield* phoneOn({
        answer: recordedHome({ ...routes, [transmissionRoute]: transmissionRpc({ "session-stats": { json: stats } }) }),
        services: ["radarr", "transmission"]
      }, "before")
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "radarr", answers: true }])
      expect(overview.glance).toBe("↓ 2.5 MB/s · ↑ 40 KB/s")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Transmission refusing what it is asked (a 200 that isn't a success) doesn't answer", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome({ ...routes, [transmissionRoute]: transmissionRpc({}) }),
        services: ["transmission"]
      })
      const overview = yield* api.overview()
      expect(overview.items).toEqual([{ service: "transmission", answers: false }])
      expect(overview.glance).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("only the services Quai Home reaches; one that didn't answer is said so, and leaves the line", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        answer: recordedHome(routes, { "qbittorrent GET /api/v2/transfer/info": { status: 500 } }),
        services: ["radarr", "qbittorrent"]
      })
      const overview = yield* api.overview()
      expect(overview.items).toEqual([
        { service: "radarr", answers: true },
        { service: "qbittorrent", answers: false }
      ])
      expect(overview.glance).toBeUndefined()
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
      expect((yield* api.overview()).items).toEqual([
        { service: "radarr", answers: true, webUrls: ["http://umbrel.local:7878", "https://radarr.example.com"] },
        { service: "qbittorrent", answers: false, webUrls: ["http://umbrel.local:8080"] },
        { service: "seerr", answers: true }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: 503, nothing partial", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ answer: recordedHome(routes) })
      yield* home.disconnect
      expect(Exit.isFailure(yield* Effect.exit(api.overview()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})
