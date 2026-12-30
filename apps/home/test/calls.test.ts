import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import type { CallRequest } from "@quai/domain/home/HomeLink.ts"
import { Effect, Fiber, Layer, Redacted } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Calls, maxBodyBytes } from "../src/Calls.ts"
import { Journal } from "../src/Journal.ts"
import { delugeHangMs, ServiceAuth, sessionCookie } from "../src/ServiceAuth.ts"
import { configLayer, journalLayer } from "./config.ts"
import { fakeHttp, type Seen } from "./fakeHttp.ts"

type Route = Parameters<typeof fakeHttp>[0]

const callsWith = (route: Route, seen: Array<Seen>, config = configLayer()) =>
  Calls.layer.pipe(
    Layer.provide(ServiceAuth.fromConfig),
    Layer.provideMerge(journalLayer),
    Layer.provide([config, fakeHttp(route, seen)])
  )

const request = (call: CallRequest): CallRequest => call

describe("calls", () => {
  it.effect("a service that isn't configured is a failure", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const result = yield* (yield* Calls).run(
        request({ service: "sonarr", method: "GET", path: "/api/v3/system/status" })
      )
      expect(result).toEqual({ _tag: "Failed", reason: "sonarr is not configured" })
      expect(result._tag === "Failed" ? inLanguage(result.reason, "fr") : "").toBe("sonarr n'est pas configuré")
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen, configLayer({ sonarr: null }))))
  })

  it.effect("adds each service's credentials and returns the status and body", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const radarr = yield* calls.run(request({ service: "radarr", method: "GET", path: "/api/v3/system/status" }))
      expect(radarr).toEqual({ _tag: "Answered", status: 200, body: "{\"version\":\"5.0\"}" })
      expect(seen[0]!.url.href).toBe("http://radarr:7878/api/v3/system/status")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")

      yield* calls.run(request({ service: "jellyfin", method: "GET", path: "/Items?Recursive=true&SearchTerm=Dune" }))
      expect(seen[1]!.url.host).toBe("jellyfin:8096")
      expect(seen[1]!.url.pathname).toBe("/Items")
      expect(seen[1]!.url.searchParams.get("SearchTerm")).toBe("Dune")
      expect(seen[1]!.headers["authorization"]).toBe("MediaBrowser Token=\"masked\"")
      expect(seen[1]!.headers["x-api-key"]).toBeUndefined()

      yield* calls.run(
        request({ service: "jellyfin", method: "POST", path: "/Sessions/s-1/Playing/PlayPause", body: { a: 1 } })
      )
      expect(seen[2]!.method).toBe("POST")
      expect(JSON.parse(seen[2]!.body!)).toEqual({ a: 1 })
    }).pipe(Effect.provide(callsWith(() => ({ json: { version: "5.0" } }), seen)))
  })

  it.effect("a service behind a proxy is called with its access headers, beside its key", () => {
    const seen: Array<Seen> = []
    const accessHeaders = {
      radarr: [
        { name: "CF-Access-Client-Id", value: Redacted.make("abc.access") },
        { name: "CF-Access-Client-Secret", value: Redacted.make("s3cr3t") },
        // The service's own key is never replaced by an access header of the same name.
        { name: "X-Api-Key", value: Redacted.make("not-the-key") }
      ]
    }
    return Effect.gen(function*() {
      const calls = yield* Calls
      yield* calls.run(request({ service: "radarr", method: "GET", path: "/api/v3/system/status" }))
      expect(seen[0]!.headers["cf-access-client-id"]).toBe("abc.access")
      expect(seen[0]!.headers["cf-access-client-secret"]).toBe("s3cr3t")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      // A service with none is called as before.
      yield* calls.run(request({ service: "sonarr", method: "GET", path: "/api/v3/system/status" }))
      expect(seen[1]!.headers["cf-access-client-id"]).toBeUndefined()
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen, configLayer({ accessHeaders }))))
  })

  it.effect("a download client behind a proxy gets its access headers on its login too", () => {
    const seen: Array<Seen> = []
    const accessHeaders = { qbittorrent: [{ name: "X-Proxy-Token", value: Redacted.make("let-me-in") }] }
    return Effect.gen(function*() {
      const calls = yield* Calls
      yield* calls.run(request({ service: "qbittorrent", method: "GET", path: "/api/v2/torrents/info" }))
      expect(seen.map((sent) => sent.url.pathname)).toContain("/api/v2/auth/login")
      for (const sent of seen) expect(sent.headers["x-proxy-token"]).toBe("let-me-in")
    }).pipe(
      Effect.provide(
        callsWith(
          (sent) =>
            sent.url.pathname === "/api/v2/auth/login"
              ? { text: "Ok.", headers: { "set-cookie": "SID=abc; HttpOnly; path=/" } }
              : sent.headers["cookie"] === undefined
              ? { status: 403 }
              : { json: [] },
          seen,
          configLayer({ accessHeaders })
        )
      )
    )
  })

  it.effect("Plex is called with its token, and asked for JSON: it answers XML otherwise", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      yield* calls.run(request({ service: "plex", method: "GET", path: "/status/sessions" }))
      expect(seen[0]!.url.href).toBe("http://plex:32400/status/sessions")
      expect(seen[0]!.headers["x-plex-token"]).toBe("masked")
      expect(seen[0]!.headers["accept"]).toBe("application/json")
      expect(seen[0]!.headers["x-api-key"]).toBeUndefined()
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ json: { MediaContainer: { size: 0 } } }),
          seen,
          configLayer({ plex: { url: "http://plex:32400", apiKey: Redacted.make("masked") } })
        )
      )
    )
  })

  it.effect("Silo is called with its administrator's key as a bearer token, a command's identity as JSON", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const body = { command_id: "0b9f6c3e-6c1b-4a51-9b9e-2f4f5f0a8d11", sequence: 1766300000000, reason: "From Quai" }
      yield* calls.run(request({ service: "silo", method: "POST", path: "/api/v2/admin/sessions/s1/pause", body }))
      expect(seen[0]!.url.href).toBe("http://silo:8090/api/v2/admin/sessions/s1/pause")
      expect(seen[0]!.headers["authorization"]).toBe("Bearer masked")
      expect(seen[0]!.headers["x-api-key"]).toBeUndefined()
      expect(JSON.parse(seen[0]!.body!)).toEqual(body)
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ json: { command_id: "x", sequence: 1, outcome: "applied", delivery: "dispatched" } }),
          seen,
          configLayer({ silo: { url: "http://silo:8090", apiKey: Redacted.make("masked") } })
        )
      )
    )
  })

  it.effect("Gluetun is called with its role's key, and told to restart its VPN by PUT, as JSON", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      yield* calls.run(request({ service: "gluetun", method: "GET", path: "/v1/vpn/status" }))
      expect(seen[0]!.url.href).toBe("http://gluetun:8000/v1/vpn/status")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      yield* calls.run(
        request({ service: "gluetun", method: "PUT", path: "/v1/vpn/status", body: { status: "stopped" } })
      )
      expect([seen[1]!.method, seen[1]!.body]).toEqual(["PUT", JSON.stringify({ status: "stopped" })])
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ json: { status: "running" } }),
          seen,
          configLayer({ gluetun: { url: "http://gluetun:8000", apiKey: Redacted.make("masked") } })
        )
      )
    )
  })

  it.effect("Spotarr is called with its API token as a bearer, its RPC by POST", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const path = "/api/spotarr.v1.SpotarrService/GetStatus"
      expect(yield* calls.run(request({ service: "spotarr", method: "POST", path, body: {} }))).toMatchObject({
        _tag: "Answered"
      })
      expect(seen[0]!.url.href).toBe(`http://spotarr:3000${path}`)
      expect(seen[0]!.method).toBe("POST")
      expect(seen[0]!.headers.authorization).toBe("Bearer masked")
      expect(seen[0]!.headers["x-api-key"]).toBeUndefined()
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ status: 200, body: { version: "0.20.0" } }),
          seen,
          configLayer({ spotarr: { url: "http://spotarr:3000", apiKey: Redacted.make("masked") } })
        )
      )
    )
  })

  it.effect("Bazarr is called with its key, and told to search by PATCH, its query as it is", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const path = "/api/movies/subtitles?radarrid=12&language=fr&forced=False&hi=False"
      expect(yield* calls.run(request({ service: "bazarr", method: "PATCH", path }))).toMatchObject({
        _tag: "Answered"
      })
      expect(seen[0]!.url.href).toBe(`http://bazarr:6767${path}`)
      expect(seen[0]!.method).toBe("PATCH")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ status: 204 }),
          seen,
          configLayer({ bazarr: { url: "http://bazarr:6767", apiKey: Redacted.make("masked") } })
        )
      )
    )
  })

  it.effect("Gluetun not set: the call is refused, nothing leaves Quai Home", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const answer = yield* calls.run(request({ service: "gluetun", method: "GET", path: "/v1/vpn/status" }))
      expect(answer._tag).not.toBe("Answered")
      expect(seen).toEqual([])
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen)))
  })

  it.effect("runs the library reads with the service's key", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      for (
        const [service, path] of [["radarr", "/api/v3/movie"], ["radarr", "/api/v3/diskspace"], [
          "sonarr",
          "/api/v3/series"
        ]] as const
      ) {
        expect(yield* calls.run(request({ service, method: "GET", path }))).toMatchObject({
          _tag: "Answered",
          status: 200
        })
      }
      expect(seen.map((recorded) => `${recorded.method} ${recorded.url.host}${recorded.url.pathname}`)).toEqual([
        "GET radarr:7878/api/v3/movie",
        "GET radarr:7878/api/v3/diskspace",
        "GET sonarr:8989/api/v3/series"
      ])
      expect(seen.every((recorded) => recorded.headers["x-api-key"] === "masked")).toBe(true)
    }).pipe(Effect.provide(callsWith(() => ({ json: [] }), seen)))
  })

  it.effect("a service that doesn't answer is a failure, not an error", () =>
    Effect.gen(function*() {
      const result = yield* (yield* Calls).run(
        request({ service: "radarr", method: "GET", path: "/api/v3/system/status" })
      )
      expect(result).toEqual({ _tag: "Failed", reason: "unreachable" })
    }).pipe(Effect.provide(callsWith(() => ({ unreachable: true }), []))))
})

describe("To fix calls", () => {
  it.effect("removes a queue item with DELETE, and protects in Reclaimerr with its bearer token", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const removed = yield* calls.run(
        request({ service: "radarr", method: "DELETE", path: "/api/v3/queue/41?removeFromClient=true&blocklist=true" })
      )
      expect(removed).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen[0]!.method).toBe("DELETE")
      expect(seen[0]!.url.href).toBe("http://radarr:7878/api/v3/queue/41?removeFromClient=true&blocklist=true")

      yield* calls.run(
        request({
          service: "reclaimerr",
          method: "POST",
          path: "/api/v1/candidates/42/protect",
          body: { reason: "Kept from Quai" }
        })
      )
      expect(seen[1]!.url.href).toBe("http://reclaimerr:8000/api/v1/candidates/42/protect")
      expect(seen[1]!.headers["authorization"]).toBe("Bearer masked")
      expect(seen[1]!.headers["x-api-key"]).toBeUndefined()
      expect(JSON.parse(seen[1]!.body!)).toEqual({ reason: "Kept from Quai" })
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen)))
  })

  it.effect("approves and creates a Seerr request with its API key", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const approved = yield* calls.run(
        request({ service: "seerr", method: "POST", path: "/api/v1/request/12/approve" })
      )
      expect(approved).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen[0]!.url.href).toBe("http://seerr:5055/api/v1/request/12/approve")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      expect(seen[0]!.body).toBeNull()
      const created = yield* calls.run(
        request({ service: "seerr", method: "POST", path: "/api/v1/request", body: { mediaType: "movie", mediaId: 1 } })
      )
      expect(created).toMatchObject({ _tag: "Answered", status: 200 })
      expect(JSON.parse(seen[1]!.body!)).toEqual({ mediaType: "movie", mediaId: 1 })
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen)))
  })

  it.effect("a call given a longer wait (a release search) may take it; a read takes 10 s", () =>
    Effect.gen(function*() {
      const calls = yield* Calls
      const search = yield* Effect.forkChild(
        calls.run(request({ service: "radarr", method: "GET", path: "/api/v3/release?movieId=12" }), {
          timeoutMs: 50_000
        })
      )
      const read = yield* Effect.forkChild(
        calls.run(request({ service: "radarr", method: "GET", path: "/api/v3/queue" }))
      )
      yield* TestClock.adjust("10 seconds")
      expect(yield* Fiber.join(read)).toEqual({ _tag: "Failed", reason: "timed out" })
      yield* TestClock.adjust("39 seconds")
      expect(search.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 second")
      expect(yield* Fiber.join(search)).toEqual({ _tag: "Failed", reason: "timed out" })
    }).pipe(Effect.provide(Calls.layer.pipe(
      Layer.provide(ServiceAuth.fromConfig),
      Layer.provide([
        configLayer(),
        journalLayer,
        Layer.succeed(HttpClient.HttpClient, HttpClient.make(() => Effect.never))
      ])
    ))))

  it.effect("Reclaimerr unset is not configured", () =>
    Effect.gen(function*() {
      const result = yield* (yield* Calls).run(
        request({ service: "reclaimerr", method: "GET", path: "/api/v1/candidates" })
      )
      expect(result).toEqual({ _tag: "Failed", reason: "reclaimerr is not configured" })
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), [], configLayer({ reclaimerr: null })))))
})

describe("Cleanuparr calls", () => {
  const hash = "A1B2C3D4E5F60718293A4B5C6D7E8F9012345678"
  const settings = {
    enabled: true,
    cronExpression: "0 0/5 * * * ?",
    useAdvancedScheduling: false,
    failedImport: {
      maxStrikes: 3,
      ignorePrivate: false,
      deletePrivate: false,
      skipIfNotFoundInClient: true,
      patterns: [],
      patternMode: "Exclude",
      changeCategory: false,
      forceImport: false,
      forceImportMaxTries: 3
    },
    ignoredDownloads: [] as Array<string>,
    processNoContentId: false,
    downloadingMetadataMaxStrikes: 3,
    errored: { maxStrikes: 0, ignorePrivate: false, deletePrivate: false, changeCategory: false }
  }
  const exclude = (body: unknown) =>
    request({ service: "cleanuparr", method: "PUT", path: "/api/configuration/queue_cleaner", body })
  const holding = (current: unknown) => (recorded: Seen) =>
    recorded.method === "GET"
      ? { json: current }
      : { json: { message: "QueueCleaner configuration updated successfully" } }

  it.effect("reads with its API key", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const result = yield* (yield* Calls).run(
        request({ service: "cleanuparr", method: "GET", path: "/api/strikes?page=1&pageSize=500" })
      )
      expect(result).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen[0]!.url.href).toBe("http://cleanuparr:11011/api/strikes?page=1&pageSize=500")
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
    }).pipe(Effect.provide(callsWith(() => ({ json: { items: [] } }), seen)))
  })

  it.effect("writes its queue cleaner's settings with its API key, as they are given", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const result = yield* (yield* Calls).run(exclude({ ...settings, ignoredDownloads: [hash] }))
      expect(result).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen.map((recorded) => `${recorded.method} ${recorded.url.pathname}`)).toEqual([
        "PUT /api/configuration/queue_cleaner"
      ])
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      expect(JSON.parse(seen[0]!.body!).ignoredDownloads).toEqual([hash])
    }).pipe(Effect.provide(callsWith(holding(settings), seen)))
  })
})

describe("call bodies", () => {
  it.effect("a response over maxBodyBytes is a failure", () =>
    Effect.gen(function*() {
      const calls = yield* Calls
      const status = request({ service: "radarr", method: "GET", path: "/api/v3/system/status" })
      const result = yield* calls.run(status)
      expect(result).toEqual({ _tag: "Failed", reason: "too large" })
      expect(result._tag === "Failed" ? inLanguage(result.reason, "fr") : "").toBe("trop volumineux")
    }).pipe(Effect.provide(callsWith(() => ({ text: "x".repeat(maxBodyBytes + 1) }), []))))

  it.effect("a body of exactly maxBodyBytes goes through", () =>
    Effect.gen(function*() {
      const result = yield* (yield* Calls).run(
        request({ service: "radarr", method: "GET", path: "/api/v3/system/status" })
      )
      expect(result).toMatchObject({ _tag: "Answered", status: 200 })
    }).pipe(Effect.provide(callsWith(() => ({ text: "x".repeat(maxBodyBytes) }), []))))

  it.effect("a big library goes through: 10 000 movies are some 20 MB", () =>
    Effect.gen(function*() {
      const result = yield* (yield* Calls).run(request({ service: "radarr", method: "GET", path: "/api/v3/movie" }))
      expect(result).toMatchObject({ _tag: "Answered", status: 200 })
    }).pipe(Effect.provide(callsWith(() => ({ text: "x".repeat(20_000_000) }), []))))
})

describe("call timeout", () => {
  it.effect("a call that hangs fails after 10 s", () =>
    Effect.gen(function*() {
      const fiber = yield* Effect.forkChild(
        (yield* Calls).run(request({ service: "radarr", method: "GET", path: "/api/v3/system/status" }))
      )
      yield* TestClock.adjust("10 seconds")
      expect(yield* Fiber.join(fiber)).toEqual({ _tag: "Failed", reason: "timed out" })
    }).pipe(Effect.provide(Calls.layer.pipe(
      Layer.provide(ServiceAuth.fromConfig),
      Layer.provide([
        configLayer(),
        journalLayer,
        Layer.succeed(HttpClient.HttpClient, HttpClient.make(() => Effect.never))
      ])
    ))))
})

describe("qBittorrent session", () => {
  const info = request({ service: "qbittorrent", method: "GET", path: "/api/v2/torrents/info?hashes=a|b" })

  it("reads the session cookie of qBittorrent 4 and 5", () => {
    expect(sessionCookie("qbittorrent", "SID=abc; HttpOnly; path=/")).toBe("SID=abc")
    expect(sessionCookie("qbittorrent", ["QBT_SID_8080=xyz; HttpOnly; SameSite=Strict; path=/"])).toBe(
      "QBT_SID_8080=xyz"
    )
    expect(sessionCookie("qbittorrent", undefined)).toBeNull()
  })

  it.effect("a 403 logs in, then retries with the cookie", () => {
    const seen: Array<Seen> = []
    let loggedIn = false
    const route: Route = (incoming) => {
      if (incoming.url.pathname === "/api/v2/auth/login") {
        loggedIn = true
        return { status: 200, headers: { "set-cookie": "QBT_SID_8080=s3ss10n; HttpOnly; path=/" } }
      }
      return loggedIn && incoming.headers["cookie"] === "QBT_SID_8080=s3ss10n" ? { json: [] } : { status: 403 }
    }
    return Effect.gen(function*() {
      const result = yield* (yield* Calls).run(info)
      expect(result).toEqual({ _tag: "Answered", status: 200, body: "[]" })
      expect(seen.map((recorded) => recorded.url.pathname)).toEqual([
        "/api/v2/torrents/info",
        "/api/v2/auth/login",
        "/api/v2/torrents/info"
      ])
      expect(seen[1]!.body).toBe("username=admin&password=pw")
      expect(seen[2]!.url.searchParams.get("hashes")).toBe("a|b")
    }).pipe(Effect.provide(callsWith(route, seen)))
  })

  it.effect("two instances: each its address, its login, its session and its journal line", () => {
    const seen: Array<Seen> = []
    const route: Route = (incoming) => {
      const { host, pathname } = incoming.url
      if (host === "silent:8080") return { unreachable: true }
      if (pathname === "/api/v2/auth/login") return { headers: { "set-cookie": `SID=${host}; path=/` } }
      return incoming.headers["cookie"] === `SID=${host}` ? { json: [host] } : { status: 403 }
    }
    const config = configLayer({
      laterInstances: {
        "qbittorrent-2": { url: "http://seedbox:8080", username: "me", password: Redacted.make("other") },
        "qbittorrent-3": { url: "http://silent:8080", username: null, password: null }
      },
      instances: { "qbittorrent-3": { name: "Attic" } }
    })
    return Effect.gen(function*() {
      const calls = yield* Calls
      const ask = (id: CallRequest["service"]) => calls.run({ ...info, service: id })
      for (const _ of [1, 2]) {
        expect(yield* ask("qbittorrent")).toMatchObject({ body: "[\"qbittorrent:8080\"]" })
        expect(yield* ask("qbittorrent-2")).toMatchObject({ body: "[\"seedbox:8080\"]" })
      }
      // Each logged in once, with its own login: neither's session ends the other's.
      expect(seen.filter((sent) => sent.url.pathname === "/api/v2/auth/login").map((sent) => sent.body)).toEqual([
        "username=admin&password=pw",
        "username=me&password=other"
      ])
      expect(yield* ask("qbittorrent-3")).toMatchObject({ _tag: "Failed" })
      expect(yield* ask("qbittorrent-4")).toMatchObject({ _tag: "Failed", reason: "qbittorrent-4 is not configured" })
      const { entries } = yield* (yield* Journal).read({ limit: 10 })
      expect(entries.map((entry) => [entry.source, inLanguage(entry.text, "en")])).toEqual([
        ["qbittorrent", "Quai Home can't reach Attic: unreachable"]
      ])
    }).pipe(Effect.provide(callsWith(route, seen, config)))
  })

  it.effect("a body to qBittorrent goes as a form, the only way its API reads it; to the others, JSON", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      const removed = yield* calls.run(request({
        service: "qbittorrent",
        method: "POST",
        path: "/api/v2/torrents/delete",
        body: { hashes: "a|b", deleteFiles: "true" }
      }))
      expect(removed).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen[0]!.headers["content-type"]).toBe("application/x-www-form-urlencoded")
      expect(new URLSearchParams(seen[0]!.body!).get("hashes")).toBe("a|b")
      expect(new URLSearchParams(seen[0]!.body!).get("deleteFiles")).toBe("true")
      yield* calls.run(request({ service: "radarr", method: "POST", path: "/api/v3/command", body: { name: "x" } }))
      expect(seen[1]!.headers["content-type"]).toBe("application/json")
      expect(JSON.parse(seen[1]!.body!)).toEqual({ name: "x" })
    }).pipe(Effect.provide(callsWith(() => ({ status: 200 }), seen)))
  })

  it.effect("calls that get a 403 together log in once, and all use the new cookie", () => {
    const seen: Array<Seen> = []
    const route: Route = (incoming) => {
      if (incoming.url.pathname === "/api/v2/auth/login") {
        return { delay: "1 second", headers: { "set-cookie": "QBT_SID_8080=s3ss10n; HttpOnly; path=/" } }
      }
      return incoming.headers["cookie"] === "QBT_SID_8080=s3ss10n" ? { json: [] } : { status: 403 }
    }
    return Effect.gen(function*() {
      const calls = yield* Calls
      const both = yield* Effect.forkChild(Effect.all([calls.run(info), calls.run(info)], { concurrency: "unbounded" }))
      yield* TestClock.adjust("1 second")
      const results = yield* Fiber.join(both)
      expect(results.map((result) => result._tag)).toEqual(["Answered", "Answered"])
      expect(seen.filter((recorded) => recorded.url.pathname === "/api/v2/auth/login")).toHaveLength(1)
    }).pipe(Effect.provide(callsWith(route, seen)))
  })

  it.effect("a wrong password is reported, and never tried again", () => {
    const seen: Array<Seen> = []
    const route: Route = (incoming) =>
      incoming.url.pathname === "/api/v2/auth/login" ? { text: "Fails." } : { status: 403 }
    return Effect.gen(function*() {
      const calls = yield* Calls
      const logins = () => seen.filter((recorded) => recorded.url.pathname === "/api/v2/auth/login").length
      const refused = yield* calls.run(info)
      expect(refused).toEqual({ _tag: "Failed", reason: "wrong username or password" })
      expect(refused._tag === "Failed" ? inLanguage(refused.reason, "fr") : "")
        .toBe("nom d'utilisateur ou mot de passe incorrect")
      yield* TestClock.adjust("1 hour")
      expect(yield* calls.run(info)).toEqual({ _tag: "Failed", reason: "wrong username or password" })
      expect(logins()).toBe(1)
    }).pipe(Effect.provide(callsWith(route, seen)))
  })
})

describe("Transmission's session", () => {
  const stats = request({
    service: "transmission",
    method: "POST",
    path: "/transmission/rpc",
    body: { method: "session-stats" }
  })
  const transmission = { url: "http://transmission:9091", username: "quai", password: Redacted.make("secret") }
  /** Transmission as recorded: 401 without its login, 409 with its session id until a request carries it. */
  const rpc = (id: { current: string }): Route => (incoming) => {
    if (incoming.headers["authorization"] !== `Basic ${Buffer.from("quai:secret").toString("base64")}`) {
      return { status: 401, text: "Unauthorized" }
    }
    return incoming.headers["x-transmission-session-id"] === id.current
      ? { json: { arguments: { downloadSpeed: 0, uploadSpeed: 0 }, result: "success" } }
      : { status: 409, text: "<h1>409: Conflict</h1>", headers: { "X-Transmission-Session-Id": id.current } }
  }

  it.effect("an address that names a path is where its RPC is asked, in place of /transmission/rpc", () => {
    const asked = (url: string) => {
      const seen: Array<Seen> = []
      const id = { current: "one" }
      return Effect.flatMap(Calls, (calls) => calls.run(stats)).pipe(
        Effect.provide(callsWith(rpc(id), seen, configLayer({ transmission: { ...transmission, url } }))),
        // The 409 and the request sent again: both at the same address.
        Effect.map(() => seen.map((recorded) => recorded.url.href))
      )
    }
    return Effect.gen(function*() {
      // Its `rpc-url` set to another path.
      const custom = "https://box.example/custom/rpc"
      expect(yield* asked(custom)).toEqual([custom, custom])
      const usual = "http://transmission:9091/transmission/rpc"
      expect(yield* asked(usual)).toEqual([usual, usual])
      expect(yield* asked("http://transmission:9091/")).toEqual([usual, usual])
    })
  })

  it.effect("a 409 gives its session id: the request goes again with it, and the next ones carry it", () => {
    const seen: Array<Seen> = []
    const id = { current: "GYY5yzmVCLHC7Gybw1ZPZ24nMASiTSE5lV0TbLPEoCcMsyEN" }
    return Effect.gen(function*() {
      const calls = yield* Calls
      expect(yield* calls.run(stats)).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen.map((recorded) => [recorded.method, recorded.url.href, recorded.body])).toEqual([
        ["POST", "http://transmission:9091/transmission/rpc", "{\"method\":\"session-stats\"}"],
        ["POST", "http://transmission:9091/transmission/rpc", "{\"method\":\"session-stats\"}"]
      ])
      yield* calls.run(stats)
      expect(seen).toHaveLength(3)
      // Transmission changes it now and then: the new one is taken the same way.
      id.current = "another"
      expect(yield* calls.run(stats)).toMatchObject({ _tag: "Answered", status: 200 })
      expect(seen).toHaveLength(5)
    }).pipe(Effect.provide(callsWith(rpc(id), seen, configLayer({ transmission }))))
  })

  it.effect("a wrong login is its 401, as it answered: nothing is tried again", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(stats)).toEqual({ _tag: "Answered", status: 401, body: "Unauthorized" })
      expect(seen).toHaveLength(1)
    }).pipe(
      Effect.provide(
        callsWith(
          rpc({ current: "id" }),
          seen,
          configLayer({
            transmission: { ...transmission, password: Redacted.make("wrong") }
          })
        )
      )
    )
  })

  it.effect("without a login set, no Authorization is sent", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      yield* (yield* Calls).run(stats)
      expect(seen[0]!.headers["authorization"]).toBeUndefined()
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ json: {} }),
          seen,
          configLayer({
            transmission: { url: "http://transmission:9091", username: null, password: null }
          })
        )
      )
    )
  })

  it.effect("a 409 that keeps coming is answered as it is: one retry, no loop", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(stats)).toMatchObject({ _tag: "Answered", status: 409 })
      expect(seen).toHaveLength(2)
    }).pipe(
      Effect.provide(
        callsWith(
          () => ({ status: 409, headers: { "X-Transmission-Session-Id": String(Math.random()) } }),
          seen,
          configLayer({ transmission })
        )
      )
    )
  })

  it.effect("unset, it is not configured", () =>
    Effect.gen(function*() {
      expect(yield* (yield* Calls).run(stats)).toEqual({ _tag: "Failed", reason: "transmission is not configured" })
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), []))))
})

describe("Deluge's Web UI", () => {
  const version = request({
    service: "deluge",
    method: "POST",
    path: "/json",
    body: { method: "daemon.get_version", params: [], id: 1 }
  })
  const deluge = { url: "http://deluge:8112", username: null, password: Redacted.make("deluge") }
  const cookie = "_session_id=9ed4eac8c407"
  const refusal = (message: string, code: number) => ({ json: { result: null, error: { message, code }, id: 1 } })
  const result = (value: unknown) => ({ json: { result: value, error: null, id: 1 } })
  /**
   * The Web UI as recorded: daemon methods unknown until it is connected to its daemon, session or
   * not; the others refused without its session cookie, which its password gives.
   */
  const webUi =
    (state: { connected: boolean; password?: string; hosts?: ReadonlyArray<unknown> }): Route => (incoming) => {
      const { method, params } = JSON.parse(incoming.body ?? "{}") as { method: string; params: ReadonlyArray<unknown> }
      if (method === "auth.login") {
        return params[0] === (state.password ?? "deluge")
          ? {
            ...result(true),
            headers: { "Set-Cookie": `${cookie}; Expires=Tue, 15 Dec 2026 08:54:39 GMT; Path=/json` }
          }
          : result(false)
      }
      if (method.startsWith("daemon.") && !state.connected) return refusal("Unknown method", 2)
      if (incoming.headers["cookie"] !== cookie) return refusal("Not authenticated", 1)
      if (method === "web.get_hosts") return result(state.hosts ?? [["4479ee00", "127.0.0.1", 58846, "localclient"]])
      if (method === "web.connect") {
        state.connected = true
        return result(["core.add_torrent_file"])
      }
      return result("2.1.2")
    }
  const methods = (seen: ReadonlyArray<Seen>) =>
    seen.map((recorded) => (JSON.parse(recorded.body!) as { method: string }).method)
  const answered = { _tag: "Answered", status: 200, body: JSON.stringify(result("2.1.2").json) }

  it.effect("connected, a call without a session logs in and goes again; the next ones carry its cookie", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const calls = yield* Calls
      expect(yield* calls.run(version)).toEqual(answered)
      expect(methods(seen)).toEqual(["daemon.get_version", "auth.login", "daemon.get_version"])
      expect(JSON.parse(seen[1]!.body!)).toMatchObject({ params: ["deluge"] })
      expect(seen[0]!.url.href).toBe("http://deluge:8112/json")
      yield* calls.run(version)
      expect(seen).toHaveLength(4)
      expect(seen[3]!.headers["cookie"]).toBe(cookie)
    }).pipe(Effect.provide(callsWith(webUi({ connected: true }), seen, configLayer({ deluge }))))
  })

  it.effect("a Web UI not connected to its daemon is had to connect to the first it knows, logged in first", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(version)).toEqual(answered)
      expect(methods(seen)).toEqual([
        "daemon.get_version",
        "web.get_hosts",
        "auth.login",
        "web.get_hosts",
        "web.connect",
        "daemon.get_version"
      ])
      expect(JSON.parse(seen[4]!.body!)).toMatchObject({ params: ["4479ee00"] })
    }).pipe(Effect.provide(callsWith(webUi({ connected: false }), seen, configLayer({ deluge }))))
  })

  it.effect("a Web UI that lost its daemon leaves the call unanswered: asked whether it is connected, it is reconnected", () => {
    const seen: Array<Seen> = []
    const state = { connected: false }
    const lost: Route = (incoming) => {
      const { method } = JSON.parse(incoming.body ?? "{}") as { method: string }
      if (method === "web.connected" && incoming.headers["cookie"] === cookie) return result(state.connected)
      if (method === "daemon.get_version" && !state.connected) return { json: {}, delay: "1 minute" }
      return webUi({ connected: true })(incoming)
    }
    const reconnecting: Route = (incoming) => {
      const answer = lost(incoming)
      if ((JSON.parse(incoming.body ?? "{}") as { method: string }).method === "web.connect") state.connected = true
      return answer
    }
    return Effect.gen(function*() {
      const running = yield* Effect.forkChild((yield* Calls).run(version))
      yield* TestClock.adjust(delugeHangMs)
      yield* TestClock.adjust(1)
      expect(yield* Fiber.join(running)).toEqual(answered)
      expect(methods(seen)).toEqual([
        "daemon.get_version",
        "web.connected",
        "auth.login",
        "web.connected",
        "web.get_hosts",
        "web.connect",
        "daemon.get_version"
      ])
    }).pipe(Effect.provide(callsWith(reconnecting, seen, configLayer({ deluge }))))
  })

  it.effect("a wrong password, none set, no daemon known: each said, and nothing tried again", () => {
    const failed = (reason: string) => ({ _tag: "Failed", reason })
    const run = (route: Route, endpoint: typeof deluge | { url: string; username: null; password: null }) => {
      const seen: Array<Seen> = []
      return Effect.map(
        Effect.flatMap(Calls, (calls) => calls.run(version)).pipe(
          Effect.provide(callsWith(route, seen, configLayer({ deluge: endpoint })))
        ),
        (outcome) => [outcome, methods(seen)] as const
      )
    }
    return Effect.gen(function*() {
      expect(yield* run(webUi({ connected: true, password: "other" }), deluge)).toEqual([
        failed("wrong password"),
        ["daemon.get_version", "auth.login"]
      ])
      expect((yield* run(webUi({ connected: true }), { ...deluge, password: null }))[0]).toEqual(
        failed("access refused and no password set")
      )
      expect((yield* run(webUi({ connected: false, hosts: [] }), deluge))[0]).toEqual(
        failed("its Web UI knows no daemon to connect to")
      )
    })
  })

  it.effect("a method it still doesn't know once connected is answered as it is: one retry, no loop", () => {
    const seen: Array<Seen> = []
    const unknown: Route = (incoming) =>
      (JSON.parse(incoming.body ?? "{}") as { method: string }).method === "daemon.get_version"
        ? refusal("Unknown method", 2)
        : webUi({ connected: true })(incoming)
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(version)).toMatchObject({ _tag: "Answered", status: 200 })
      expect(methods(seen).filter((method) => method === "daemon.get_version")).toHaveLength(2)
    }).pipe(Effect.provide(callsWith(unknown, seen, configLayer({ deluge }))))
  })

  it("its session cookie, among what a login's answer sets", () => {
    expect(sessionCookie("deluge", `${cookie}; Expires=Tue, 15 Dec 2026 08:54:39 GMT; Path=/json`)).toBe(cookie)
    expect(sessionCookie("deluge", ["other=1; Path=/", `${cookie}; Path=/json`])).toBe(cookie)
    expect([sessionCookie("deluge", undefined), sessionCookie("deluge", "other=1"), sessionCookie("deluge", [])])
      .toEqual([null, null, null])
  })
})

describe("Maintainerr", () => {
  const status = request({ service: "maintainerr", method: "GET", path: "/api/app/status" })

  it.effect("is called at its address with no key: its API takes none", () => {
    const seen: Array<Seen> = []
    const maintainerr = { url: "http://maintainerr:6246", username: null, password: null }
    return Effect.gen(function*() {
      yield* (yield* Calls).run(status)
      expect(seen[0]!.url.href).toBe("http://maintainerr:6246/api/app/status")
      expect(seen[0]!.headers["x-api-key"]).toBeUndefined()
      expect(seen[0]!.headers["authorization"]).toBeUndefined()
    }).pipe(
      Effect.provide(callsWith(() => ({ json: { status: 1, version: "3.34.0" } }), seen, configLayer({ maintainerr })))
    )
  })

  it.effect("the login of a web server in front of it goes as Basic auth; not set, it isn't configured", () => {
    const seen: Array<Seen> = []
    const maintainerr = { url: "http://maintainerr:6246", username: "quai", password: Redacted.make("secret") }
    return Effect.gen(function*() {
      yield* (yield* Calls).run(status)
      expect(seen[0]!.headers["authorization"]).toBe(`Basic ${Buffer.from("quai:secret").toString("base64")}`)
    }).pipe(Effect.provide(callsWith(() => ({ json: {} }), seen, configLayer({ maintainerr }))))
  })
})

describe("SABnzbd's API", () => {
  const queue = request({ service: "sabnzbd", method: "GET", path: "/api?mode=queue&output=json" })
  const sabnzbd = { url: "http://sabnzbd:8080", apiKey: Redacted.make("sab-key") }

  it.effect("its key goes in a form, by POST: in no address, the question as it was asked", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(queue)).toMatchObject({ _tag: "Answered", status: 200 })
      expect([seen[0]!.method, seen[0]!.url.href, seen[0]!.body]).toEqual([
        "POST",
        "http://sabnzbd:8080/api?mode=queue&output=json",
        "apikey=sab-key"
      ])
      expect(seen[0]!.headers["content-type"]).toContain("application/x-www-form-urlencoded")
      expect(seen[0]!.headers["x-api-key"]).toBeUndefined()
    }).pipe(Effect.provide(callsWith(() => ({ json: { queue: {} } }), seen, configLayer({ sabnzbd }))))
  })

  it.effect("a pause it is asked by POST goes the same way; unset, it is not configured", () => {
    const seen: Array<Seen> = []
    const pause = request({
      service: "sabnzbd",
      method: "POST",
      path: "/api?mode=queue&name=pause&value=SABnzbd_nzo_a&output=json"
    })
    return Effect.gen(function*() {
      const run = Effect.flatMap(Calls, (calls) => calls.run(pause))
      yield* run.pipe(Effect.provide(callsWith(() => ({ json: { status: true } }), seen, configLayer({ sabnzbd }))))
      expect([seen[0]!.method, seen[0]!.url.search, seen[0]!.body]).toEqual([
        "POST",
        "?mode=queue&name=pause&value=SABnzbd_nzo_a&output=json",
        "apikey=sab-key"
      ])
      expect(yield* run.pipe(Effect.provide(callsWith(() => ({ json: {} }), [])))).toEqual({
        _tag: "Failed",
        reason: "sabnzbd is not configured"
      })
    })
  })
})

describe("NZBGet's JSON-RPC", () => {
  const groups = request({
    service: "nzbget",
    method: "POST",
    path: "/jsonrpc",
    body: { method: "listgroups", params: [0], id: 1 }
  })

  it.effect("its question goes as JSON, with its control login as Basic auth; without one, none is sent", () => {
    const seen: Array<Seen> = []
    const nzbget = { url: "http://nzbget:6789", username: "nzbget", password: Redacted.make("secret") }
    const open = { url: "http://nzbget:6789", username: null, password: null }
    return Effect.gen(function*() {
      const run = Effect.flatMap(Calls, (calls) => calls.run(groups))
      yield* run.pipe(Effect.provide(callsWith(() => ({ json: { result: [] } }), seen, configLayer({ nzbget }))))
      expect([seen[0]!.method, seen[0]!.url.href, seen[0]!.body]).toEqual([
        "POST",
        "http://nzbget:6789/jsonrpc",
        "{\"method\":\"listgroups\",\"params\":[0],\"id\":1}"
      ])
      expect(seen[0]!.headers["authorization"]).toBe(`Basic ${Buffer.from("nzbget:secret").toString("base64")}`)
      yield* run.pipe(Effect.provide(callsWith(() => ({ json: { result: [] } }), seen, configLayer({ nzbget: open }))))
      expect(seen[1]!.headers["authorization"]).toBeUndefined()
    })
  })
})

describe("rTorrent's XML-RPC", () => {
  const body =
    "<?xml version=\"1.0\"?><methodCall><methodName>system.client_version</methodName><params></params></methodCall>"
  const version = request({ service: "rtorrent", method: "POST", path: "/RPC2", body })
  const answer =
    "<methodResponse><params><param><value><string>0.9.8</string></value></param></params></methodResponse>"

  it.effect("its question goes as the XML it is, with the web server's login as Basic auth", () => {
    const seen: Array<Seen> = []
    const rtorrent = { url: "http://rtorrent:8080", username: "quai", password: Redacted.make("secret") }
    return Effect.gen(function*() {
      expect(yield* (yield* Calls).run(version)).toEqual({ _tag: "Answered", status: 200, body: answer })
      expect([seen[0]!.method, seen[0]!.url.href, seen[0]!.body]).toEqual(["POST", "http://rtorrent:8080/RPC2", body])
      expect(seen[0]!.headers["content-type"]).toBe("text/xml")
      expect(seen[0]!.headers["authorization"]).toBe(`Basic ${Buffer.from("quai:secret").toString("base64")}`)
    }).pipe(Effect.provide(callsWith(() => ({ text: answer }), seen, configLayer({ rtorrent }))))
  })

  it.effect("an address that names a path is where its XML-RPC is asked, in place of /RPC2", () => {
    const asked = (url: string) => {
      const seen: Array<Seen> = []
      const rtorrent = { url, username: null, password: null }
      return Effect.flatMap(Calls, (calls) => calls.run(version)).pipe(
        Effect.provide(callsWith(() => ({ text: answer }), seen, configLayer({ rtorrent }))),
        Effect.map(() => seen[0]!.url.href)
      )
    }
    return Effect.gen(function*() {
      // A seedbox serves it at a path of its own; ruTorrent's plugin at a deeper one.
      expect(yield* asked("https://box.example/xmlrpc")).toBe("https://box.example/xmlrpc")
      expect(yield* asked("http://rutorrent/plugins/httprpc/action.php")).toBe(
        "http://rutorrent/plugins/httprpc/action.php"
      )
      // No path, or the root alone: its /RPC2.
      expect(yield* asked("http://rtorrent:8080/")).toBe("http://rtorrent:8080/RPC2")
      expect(yield* asked("http://rtorrent:8080/RPC2")).toBe("http://rtorrent:8080/RPC2")
    })
  })

  it.effect("without a login set, no Authorization is sent; unset, it is not configured", () => {
    const seen: Array<Seen> = []
    const open = configLayer({ rtorrent: { url: "http://rtorrent:8080", username: null, password: null } })
    return Effect.gen(function*() {
      const run = Effect.flatMap(Calls, (calls) => calls.run(version))
      yield* run.pipe(Effect.provide(callsWith(() => ({ text: answer }), seen, open)))
      expect(seen[0]!.headers["authorization"]).toBeUndefined()
      expect(yield* run.pipe(Effect.provide(callsWith(() => ({ text: answer }), [])))).toEqual({
        _tag: "Failed",
        reason: "rtorrent is not configured"
      })
    })
  })
})
