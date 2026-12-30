import { describe, expect, it } from "@effect/vitest"
import { isSaid } from "@quai/api"
import { ConfigProvider, Effect, Layer, Redacted } from "effect"
import { cloudAppUrl, HomeConfig } from "../src/Config.ts"

const configFrom = (env: Record<string, string>) =>
  Effect.service(HomeConfig).pipe(
    Effect.provide(
      HomeConfig.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { QUAI_CLOUD_URL: "ws://cloud/home", ...env } }))
        )
      )
    )
  )

describe("HomeConfig", () => {
  it.effect("where an iPhone opens each service's site: at home, then from outside, without a trailing slash", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({
        QUAI_RADARR_WEB_URL: "http://umbrel.local:7878/",
        QUAI_RADARR_PUBLIC_URL: "https://radarr.example.com",
        QUAI_SONARR_PUBLIC_URL: "https://sonarr.example.com",
        QUAI_JELLYFIN_WEB_URL: " http://umbrel.local:8096 "
      })
      expect(config.webAddresses).toEqual({
        radarr: { webUrl: "http://umbrel.local:7878", publicUrl: "https://radarr.example.com" },
        sonarr: { publicUrl: "https://sonarr.example.com" },
        jellyfin: { webUrl: "http://umbrel.local:8096" }
      })
    }))

  it.effect("the access headers of a service behind a proxy: Name: value pairs, for that service alone", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({
        QUAI_RADARR_HEADERS: "CF-Access-Client-Id: abc.access; CF-Access-Client-Secret: s3cr3t",
        QUAI_QBITTORRENT_HEADERS: "X-Proxy-Token: let-me-in",
        QUAI_SONARR_HEADERS: "  "
      })
      const read = Object.entries(config.accessHeaders).map(([service, headers]) => [
        service,
        headers.map((header) => [header.name, Redacted.value(header.value)])
      ])
      expect(read).toEqual([
        ["radarr", [["CF-Access-Client-Id", "abc.access"], ["CF-Access-Client-Secret", "s3cr3t"]]],
        ["qbittorrent", [["X-Proxy-Token", "let-me-in"]]]
      ])
      expect((yield* configFrom({})).accessHeaders).toEqual({})
    }))

  it.effect("access headers that can't be read stop Quai Home, naming the variable and never a value", () =>
    Effect.gen(function*() {
      const error = yield* Effect.flip(
        configFrom({ QUAI_SONARR_HEADERS: "X-Ok: s3cr3t; Authorization: Bearer hidden" })
      )
      expect(String(error)).toContain("QUAI_SONARR_HEADERS: Authorization can't be set")
      // Printed when Quai Home starts, by no logger that reads a said text: plain English.
      expect(isSaid(String(error))).toBe(false)
      expect(String(error)).not.toContain("s3cr3t")
      expect(String(error)).not.toContain("hidden")
    }))

  it.effect("none set, or set empty (a settings form saved blank): no address", () =>
    Effect.gen(function*() {
      expect((yield* configFrom({})).webAddresses).toEqual({})
      expect((yield* configFrom({ QUAI_RADARR_WEB_URL: "", QUAI_SONARR_PUBLIC_URL: "  " })).webAddresses).toEqual({})
    }))

  it.effect("where the iPhone reaches the Cloud: QUAI_CLOUD_APP_URL when the link's address is one only Quai Home reaches", () =>
    Effect.gen(function*() {
      expect(cloudAppUrl(yield* configFrom({ QUAI_CLOUD_URL: "wss://cloud.example.com/home" }))).toBe(
        "https://cloud.example.com"
      )
      expect(
        cloudAppUrl(
          yield* configFrom({ QUAI_CLOUD_URL: "ws://quai:8787/home", QUAI_CLOUD_APP_URL: "http://umbrel.local:3078/" })
        )
      ).toBe("http://umbrel.local:3078")
      expect(cloudAppUrl(yield* configFrom({ QUAI_CLOUD_URL: "" }))).toBeNull()
    }))

  it.effect("where the console is reached from outside: QUAI_CONSOLE_PUBLIC_URL, if set", () =>
    Effect.gen(function*() {
      expect((yield* configFrom({ QUAI_CONSOLE_PUBLIC_URL: "https://quai.example.com/" })).consolePublicUrl).toBe(
        "https://quai.example.com"
      )
      expect((yield* configFrom({ QUAI_CONSOLE_PUBLIC_URL: "  " })).consolePublicUrl).toBeNull()
      expect((yield* configFrom({})).consolePublicUrl).toBeNull()
    }))

  it.effect("where Quai Home asks Docker: QUAI_DOCKER_URL, if set, without a trailing slash", () =>
    Effect.gen(function*() {
      expect((yield* configFrom({ QUAI_DOCKER_URL: "http://docker:2375/" })).dockerUrl).toBe("http://docker:2375")
      expect((yield* configFrom({ QUAI_DOCKER_URL: " " })).dockerUrl).toBeNull()
      expect((yield* configFrom({})).dockerUrl).toBeNull()
    }))

  it.effect("an address without its key is only a suggestion for the Services page", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({
        QUAI_RADARR_URL: "http://radarr_server_1:7878/",
        QUAI_SONARR_URL: "http://sonarr_server_1:8989",
        QUAI_SONARR_API_KEY: "k"
      })
      expect(config.radarr).toBeNull()
      expect(config.suggestedUrls).toEqual({ radarr: "http://radarr_server_1:7878" })
    }))

  it.effect("Gluetun takes its control server's address and its role's key", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_GLUETUN_URL: "http://gluetun:8000/", QUAI_GLUETUN_API_KEY: "key" })
      expect(config.gluetun?.url).toBe("http://gluetun:8000")
      // Its address alone: not set, but what the Services page fills in.
      const alone = yield* configFrom({ QUAI_GLUETUN_URL: "http://gluetun:8000" })
      expect([alone.gluetun, alone.suggestedUrls]).toEqual([null, { gluetun: "http://gluetun:8000" }])
      expect((yield* configFrom({})).gluetun).toBeNull()
    }))

  it.effect("Spotarr takes its address and its API token; its address alone is only suggested", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_SPOTARR_URL: "http://spotarr:3000/", QUAI_SPOTARR_API_KEY: "token" })
      expect(config.spotarr?.url).toBe("http://spotarr:3000")
      const alone = yield* configFrom({ QUAI_SPOTARR_URL: "http://spotarr:3000" })
      expect([alone.spotarr, alone.suggestedUrls]).toEqual([null, { spotarr: "http://spotarr:3000" }])
      expect((yield* configFrom({})).spotarr).toBeNull()
    }))

  it.effect("Bazarr takes its address and its key; its address alone is only suggested", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_BAZARR_URL: "http://bazarr:6767/", QUAI_BAZARR_API_KEY: "key" })
      expect(config.bazarr?.url).toBe("http://bazarr:6767")
      const alone = yield* configFrom({ QUAI_BAZARR_URL: "http://bazarr:6767" })
      expect([alone.bazarr, alone.suggestedUrls]).toEqual([null, { bazarr: "http://bazarr:6767" }])
    }))

  it.effect("Plex takes its address and its token, as the other services their key", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_PLEX_URL: "http://plex:32400/", QUAI_PLEX_API_KEY: "token" })
      expect(config.plex?.url).toBe("http://plex:32400")
      expect((yield* configFrom({ QUAI_PLEX_URL: "http://plex:32400" })).plex).toBeNull()
      expect((yield* configFrom({ QUAI_PLEX_URL: "http://plex:32400" })).suggestedUrls).toEqual({
        plex: "http://plex:32400"
      })
      expect((yield* configFrom({})).plex).toBeNull()
    }))

  it.effect("Silo takes its address and an administrator's API key", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_SILO_URL: "http://silo:8090/", QUAI_SILO_API_KEY: "sa_key" })
      expect(config.silo?.url).toBe("http://silo:8090")
      expect((yield* configFrom({ QUAI_SILO_URL: "http://silo:8090" })).silo).toBeNull()
      expect((yield* configFrom({ QUAI_SILO_URL: "http://silo:8090" })).suggestedUrls).toEqual({
        silo: "http://silo:8090"
      })
    }))

  it.effect("a download client takes its address alone: its user name and password only when it asks for them", () =>
    Effect.gen(function*() {
      const open = yield* configFrom({ QUAI_TRANSMISSION_URL: "http://transmission:9091/" })
      expect(open.transmission).toEqual({ url: "http://transmission:9091", username: null, password: null })
      expect(open.qbittorrent).toBeNull()
      const locked = yield* configFrom({
        QUAI_TRANSMISSION_URL: "http://transmission:9091",
        QUAI_TRANSMISSION_USERNAME: "quai",
        QUAI_TRANSMISSION_PASSWORD: "secret",
        QUAI_TRANSMISSION_WEB_URL: "http://umbrel.local:9091"
      })
      expect([locked.transmission?.username, Redacted.value(locked.transmission!.password!)]).toEqual([
        "quai",
        "secret"
      ])
      expect(locked.webAddresses).toEqual({ transmission: { webUrl: "http://umbrel.local:9091" } })
      // Deluge's Web UI has a password and no user name; rTorrent, the login of the web server in front of it.
      const others = yield* configFrom({
        QUAI_DELUGE_URL: "http://deluge:8112/",
        QUAI_DELUGE_PASSWORD: "deluge",
        QUAI_RTORRENT_URL: "http://rtorrent:8080"
      })
      expect([others.deluge?.url, others.deluge?.username, Redacted.value(others.deluge!.password!)]).toEqual([
        "http://deluge:8112",
        null,
        "deluge"
      ])
      expect(others.rtorrent).toEqual({ url: "http://rtorrent:8080", username: null, password: null })
      expect([(yield* configFrom({})).deluge, (yield* configFrom({})).rtorrent]).toEqual([null, null])
      expect((yield* configFrom({})).transmission).toBeNull()
    }))

  it.effect("SABnzbd takes a key where the torrent clients take a login; its address alone is only suggested", () =>
    Effect.gen(function*() {
      const set = yield* configFrom({ QUAI_SABNZBD_URL: "http://sabnzbd:8080/", QUAI_SABNZBD_API_KEY: "sab-key" })
      expect([set.sabnzbd?.url, Redacted.value(set.sabnzbd!.apiKey)]).toEqual(["http://sabnzbd:8080", "sab-key"])
      const keyless = yield* configFrom({ QUAI_SABNZBD_URL: "http://sabnzbd:8080" })
      expect([keyless.sabnzbd, keyless.suggestedUrls.sabnzbd]).toEqual([null, "http://sabnzbd:8080"])
      // NZBGet, the other Usenet client, takes its control login, as the torrent clients take theirs.
      const nzbget = yield* configFrom({
        QUAI_NZBGET_URL: "http://nzbget:6789/",
        QUAI_NZBGET_USERNAME: "nzbget",
        QUAI_NZBGET_PASSWORD: "secret"
      })
      expect([nzbget.nzbget?.url, nzbget.nzbget?.username, Redacted.value(nzbget.nzbget!.password!)]).toEqual([
        "http://nzbget:6789",
        "nzbget",
        "secret"
      ])
    }))

  it.effect("Maintainerr takes its address alone: its API has no key", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({ QUAI_MAINTAINERR_URL: "http://maintainerr:6246/" })
      expect(config.maintainerr).toEqual({ url: "http://maintainerr:6246", username: null, password: null })
      expect(config.suggestedUrls).toEqual({})
      expect((yield* configFrom({})).maintainerr).toBeNull()
    }))

  it.effect("a download client's instances: numbered variables, each its login or key, its name, its files, its addresses", () =>
    Effect.gen(function*() {
      const config = yield* configFrom({
        QUAI_QBITTORRENT_URL: "http://qbittorrent:8080",
        QUAI_QBITTORRENT_NAME: " Local ",
        QUAI_QBITTORRENT_2_URL: "https://seedbox.example/qbt/",
        QUAI_QBITTORRENT_2_USERNAME: "me",
        QUAI_QBITTORRENT_2_PASSWORD: "pw",
        QUAI_QBITTORRENT_2_NAME: "Seedbox",
        QUAI_QBITTORRENT_2_FILES_ON_ANOTHER_SERVER: "true",
        QUAI_QBITTORRENT_2_WEB_URL: "http://umbrel.local:8081/",
        QUAI_QBITTORRENT_2_HEADERS: "X-Proxy-Token: let-me-in",
        QUAI_SABNZBD_3_URL: "http://sab:8080",
        QUAI_SABNZBD_3_API_KEY: "k",
        QUAI_SABNZBD_4_URL: "http://sab4:8080",
        // Set empty, as a settings form saves it: not set.
        QUAI_DELUGE_2_URL: "",
        QUAI_DELUGE_2_NAME: "",
        QUAI_DELUGE_2_FILES_ON_ANOTHER_SERVER: ""
      })
      expect(Object.keys(config.laterInstances)).toEqual(["qbittorrent-2", "sabnzbd-3"])
      expect(config.laterInstances["qbittorrent-2"]).toMatchObject({
        url: "https://seedbox.example/qbt",
        username: "me"
      })
      expect(config.instances).toEqual({
        qbittorrent: { name: "Local" },
        "qbittorrent-2": { name: "Seedbox", filesOnAnotherServer: true }
      })
      expect(config.webAddresses).toEqual({ "qbittorrent-2": { webUrl: "http://umbrel.local:8081" } })
      expect(Object.keys(config.accessHeaders)).toEqual(["qbittorrent-2"])
      // Its address without its key: what the Services page fills in.
      expect(config.suggestedUrls).toEqual({ "sabnzbd-4": "http://sab4:8080" })
    }))

  it.effect("two instances with one name or one address, or a yes that is no yes, stop Quai Home, naming the variables", () =>
    Effect.gen(function*() {
      const refused = (env: Record<string, string>) =>
        Effect.map(Effect.flip(configFrom({ QUAI_QBITTORRENT_URL: "http://qbittorrent:8080", ...env })), String)
      const sameAddress = yield* refused({ QUAI_QBITTORRENT_2_URL: "http://QBITTORRENT:8080/" })
      expect(sameAddress).toContain("QUAI_QBITTORRENT_2_* has the same address as QUAI_QBITTORRENT_*")
      expect(isSaid(sameAddress)).toBe(false)
      expect(yield* refused({ QUAI_DELUGE_URL: "http://deluge:8112", QUAI_DELUGE_NAME: "qbittorrent" }))
        .toContain("QUAI_DELUGE_* has the same name as QUAI_QBITTORRENT_*")
      expect(yield* refused({ QUAI_QBITTORRENT_FILES_ON_ANOTHER_SERVER: "seedbox" }))
        .toContain("QUAI_QBITTORRENT_FILES_ON_ANOTHER_SERVER is true or false, not \"seedbox\"")
      // Two services may be reached at one address: a reverse proxy's, told apart by its paths or its ports.
      expect(
        (yield* configFrom({ QUAI_QBITTORRENT_URL: "http://nas:8080", QUAI_DELUGE_URL: "http://nas:8080" })).deluge
      ).not.toBeNull()
    }))
})
