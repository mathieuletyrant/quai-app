import { describe, expect, it } from "@effect/vitest"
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

  it.effect("Radarr and Sonarr take, with their key, the login of a web server in front of them", () =>
    Effect.gen(function*() {
      const arr = { QUAI_RADARR_URL: "https://box.example.com/radarr/", QUAI_RADARR_API_KEY: "k" }
      const behind = yield* configFrom({ ...arr, QUAI_RADARR_USERNAME: "quai", QUAI_RADARR_PASSWORD: "secret" })
      expect([behind.radarr?.url, behind.radarr?.login?.username, Redacted.value(behind.radarr!.login!.password)])
        .toEqual(["https://box.example.com/radarr", "quai", "secret"])
      // No login without both its user name and its password; none for a service that isn't Radarr or Sonarr.
      expect((yield* configFrom(arr)).radarr?.login).toBeUndefined()
      expect((yield* configFrom({ ...arr, QUAI_RADARR_USERNAME: "quai" })).radarr?.login).toBeUndefined()
      expect((yield* configFrom({ ...arr, QUAI_RADARR_PASSWORD: "secret" })).radarr?.login).toBeUndefined()
      const prowlarr = yield* configFrom({
        QUAI_PROWLARR_URL: "http://prowlarr:9696",
        QUAI_PROWLARR_API_KEY: "k",
        QUAI_PROWLARR_USERNAME: "quai",
        QUAI_PROWLARR_PASSWORD: "secret"
      })
      expect(Object.keys(prowlarr.prowlarr!)).toEqual(["url", "apiKey"])
      // The login without the key: still not configured.
      expect((yield* configFrom({ QUAI_SONARR_URL: "http://sonarr:8989", QUAI_SONARR_USERNAME: "quai" })).sonarr)
        .toBeNull()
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
})
