import { NodeHttpServer } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol, inLanguage, instanceName, InvalidService, takesLogin } from "@quai/api"
import { type ConsoleRequest, HomeLink, isConsolePath } from "@quai/domain/home/HomeLink.ts"
import { Effect, FileSystem, Layer, Redacted } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { TestClock } from "effect/testing"
import { join } from "node:path"
import { type CallAnswer, Calls } from "../src/Calls.ts"
import { CloudSeen } from "../src/CloudSeen.ts"
import { ConsoleAuth, sessionMs, sessionToken, validToken } from "../src/ConsoleAuth.ts"
import { ConsoleRelayLive, HomeApiLive, OpenApiLive, openApiPath } from "../src/ConsoleServer.ts"
import { Containers } from "../src/Containers.ts"
import { ServiceError } from "../src/Errors.ts"
import { HomeKey } from "../src/HomeKey.ts"
import { Link, type LinkDiagnostics } from "../src/Link.ts"
import { LocalHome, startingMessage } from "../src/LocalHome.ts"
import { ServiceAuth } from "../src/ServiceAuth.ts"
import { checkService, verdict } from "../src/ServiceCheck.ts"
import { endpointOf, mergedService, mergedWebAddresses, ServiceSettings } from "../src/ServiceSettings.ts"
import { configLayer, NodeFileSystem, noDocker, tempDir, trackerAccountsLayer } from "./config.ts"
import { fakeHttp, type Seen } from "./fakeHttp.ts"

const secret = Buffer.from("home secret")
const homeKey = Layer.succeed(HomeKey, {
  publicKey: "pk",
  homeId: "0123456789abcdef0123456789abcdef",
  sign: () => "sig",
  webhookToken: "w",
  consoleSecret: secret
})

/** What a Cloud of this version says when it welcomes this home: no APNs key, no public address. */
const welcome = (version: string) =>
  HomeProtocol.Welcome.make({
    homeId: "h",
    version,
    push: { configured: false, topic: "com.mathieuletyrant.quai" },
    publicAccess: { headers: [] }
  })

/** The console routes on an in-memory server: Radarr and Sonarr left to the Services page. */
const consoleServer = (options: {
  readonly password?: string
  /** What the domain's routes answer the console; without it, they aren't up yet. */
  readonly domain?: (request: ConsoleRequest) => { status: number; body: string }
  /** What Quai Cloud said when it welcomed this home; without it, the link is down. */
  readonly welcomed?: HomeProtocol.Welcome
  /** How the link has gone lately; without it, never tried. */
  readonly diagnostics?: LinkDiagnostics
  /** What Prowlarr answers its indexers; without it, Prowlarr doesn't answer. */
  readonly indexers?: unknown
  /** How the trackers' sites answer; without it, they can't be reached. */
  readonly trackerSites?: Parameters<typeof fakeHttp>[0]
  /** How Docker answers at `QUAI_DOCKER_URL`; without it, the home gave Quai Home none. */
  readonly docker?: Parameters<typeof fakeHttp>[0]
}) => {
  const relayed: Array<ConsoleRequest> = []
  const trackerRequests: Array<Seen> = []
  const prowlarr = Layer.succeed(Calls, {
    run: (call) =>
      Effect.succeed<CallAnswer>(
        call.service !== "prowlarr" || call.path !== "/api/v1/indexer"
          ? { _tag: "Answered", status: 404, body: "" }
          : options.indexers === undefined
          ? { _tag: "Failed", reason: "unreachable" }
          : { _tag: "Answered", status: 200, body: JSON.stringify(options.indexers) }
      )
  })
  const trackers = trackerAccountsLayer(
    fakeHttp(options.trackerSites ?? (() => ({ unreachable: true })), trackerRequests)
  ).pipe(Layer.provide(prowlarr))
  const config = configLayer({
    dockerUrl: options.docker === undefined ? null : "http://docker:2375",
    radarr: null,
    sonarr: null,
    reclaimerr: null,
    suggestedUrls: { sonarr: "http://sonarr_server_1:8989" },
    // Sonarr sits behind a proxy, as the environment says.
    accessHeaders: { sonarr: [{ name: "X-Env", value: Redacted.make("from-the-environment") }] },
    // As the Umbrel package sets them: Radarr's two, Sonarr's at home only.
    webAddresses: {
      radarr: { webUrl: "http://umbrel.local:7878", publicUrl: "https://radarr.example.com" },
      sonarr: { webUrl: "http://umbrel.local:8989" }
    },
    password: options.password === undefined ? null : Redacted.make(options.password)
  })
  const link = Layer.mergeAll(
    Layer.succeed(Link, {
      linked: Effect.succeed(options.welcomed !== undefined),
      welcome: () => options.welcomed ?? null,
      diagnostics: () => options.diagnostics ?? { attempts: 0 },
      push: () => Effect.die(new Error("not in this test")),
      broadcast: () => Effect.die(new Error("not in this test")),
      openChannel: () => Effect.die(new Error("not in this test")),
      closeChannel: () => Effect.die(new Error("not in this test")),
      answerApp: () => Effect.void
    }),
    Layer.succeed(LocalHome, {
      link: HomeLink.offline,
      webhook: () => Effect.void,
      webhookSetup: () => Effect.void,
      pairingHashes: Effect.succeed([]),
      pairingChanged: Effect.never,
      console: (request) =>
        Effect.sync(() => {
          relayed.push(request)
          return options.domain?.(request) ??
            { status: 503, body: JSON.stringify({ _tag: "HomeOffline", message: startingMessage }) }
        })
    })
  )
  const radarr = fakeHttp((incoming) => {
    // Reclaimerr: a bearer token with the events:read and tasks:read scopes ("scoped"), only
    // events:read ("events"), or neither ("unscoped").
    if (incoming.url.pathname.startsWith("/api/v1/")) {
      const token = incoming.headers["authorization"]
      if (!["Bearer scoped", "Bearer events", "Bearer unscoped"].includes(token ?? "")) return { status: 401, json: {} }
      if (incoming.url.pathname === "/api/v1/events") {
        return token === "Bearer unscoped" ? { status: 403, json: {} } : { json: { items: [] } }
      }
      if (incoming.url.pathname.startsWith("/api/v1/tasks/")) {
        return token === "Bearer scoped" ? { json: { enabled: true } } : { status: 403, json: {} }
      }
      return { json: { status: "ok", version: "0.6.17" } }
    }
    return incoming.headers["x-api-key"] === "good"
      ? { json: { appName: "Radarr", version: "6.0.4.10291" } }
      : { status: 401, json: {} }
  })
  const files = Layer.mergeAll(
    Layer.effect(ServiceSettings, Effect.flatMap(tempDir, (dir) => ServiceSettings.make(join(dir, "services.json")))),
    Layer.effect(
      CloudSeen,
      Effect.flatMap(tempDir, (dir) => CloudSeen.make(join(dir, "cloud.json"), "ws://cloud:8787/home"))
    )
  ).pipe(Layer.provide(NodeFileSystem.layer))
  const layer = HttpRouter.serve(Layer.mergeAll(HomeApiLive, OpenApiLive, ConsoleRelayLive)).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provide(ServiceAuth.layer.pipe(Layer.provide(radarr))),
    Layer.provide(
      options.docker === undefined ? noDocker : Containers.layer.pipe(Layer.provide(fakeHttp(options.docker)))
    ),
    Layer.provideMerge(ConsoleAuth.layer),
    Layer.provideMerge(trackers),
    Layer.provideMerge(files),
    Layer.provide([link, homeKey]),
    Layer.provideMerge(config)
  )
  return { layer, relayed, trackerRequests }
}

const request = (
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: { body?: unknown; cookie?: string } = {}
) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    let outgoing = HttpClientRequest.make(method)(path)
    if (options.body !== undefined) outgoing = HttpClientRequest.bodyJsonUnsafe(outgoing, options.body)
    if (options.cookie !== undefined) outgoing = HttpClientRequest.setHeader(outgoing, "Cookie", options.cookie)
    const response = yield* client.execute(outgoing)
    const text = yield* response.text
    return {
      status: response.status,
      json: text === "" ? undefined : JSON.parse(text),
      setCookie: response.headers["set-cookie"]
    }
  })

/** A relayed request without the headers the test's own HTTP client added. */
const withoutHeaders = ({ headers: _headers, ...asked }: ConsoleRequest) => asked

/** Signs in and returns the session cookie, `quai_session=…`. */
const signIn = (password: string) =>
  Effect.gen(function*() {
    const response = yield* request("POST", "/home-api/session", { body: { password } })
    expect(response.status).toBe(204)
    const header = String(response.setCookie)
    expect(header).toContain("HttpOnly")
    expect(header).not.toContain("Secure")
    return header.split(";")[0]!
  })

describe("console session", () => {
  it("a token is valid until it expires, and only for the password it was made with", () => {
    const token = sessionToken(secret, "pw", 1000)
    expect(validToken(secret, "pw", token, 999)).toBe(true)
    expect(validToken(secret, "pw", token, 1000)).toBe(false)
    expect(validToken(secret, "other", token, 0)).toBe(false)
    expect(validToken(Buffer.from("another home"), "pw", token, 0)).toBe(false)
    expect(validToken(secret, "pw", "2000.forged", 0)).toBe(false)
    expect(validToken(secret, "pw", "garbage", 0)).toBe(false)
  })

  it.effect("without QUAI_HOME_PASSWORD the console is locked: nothing to sign in with", () => {
    const { layer } = consoleServer({})
    return Effect.gen(function*() {
      expect((yield* request("GET", "/home-api/session")).json).toEqual({ state: "locked" })
      const locked = yield* request("POST", "/home-api/session", { body: { password: "" } })
      expect(locked.status).toBe(401)
      expect(inLanguage(locked.json.message, "en")).toBe("Set QUAI_HOME_PASSWORD on Quai Home first")
      expect(inLanguage(locked.json.message, "fr")).toBe("Définissez d'abord QUAI_HOME_PASSWORD sur Quai Home")
      expect((yield* request("GET", "/home-api/services")).status).toBe(401)
    }).pipe(Effect.provide(layer))
  })

  it.effect("signs in with the password, for 30 days; a wrong one is refused", () => {
    const { layer } = consoleServer({ password: "hunter2" })
    return Effect.gen(function*() {
      expect((yield* request("GET", "/home-api/session")).json).toEqual({ state: "signedOut" })
      const wrong = yield* request("POST", "/home-api/session", { body: { password: "nope" } })
      expect(wrong.status).toBe(401)
      expect(inLanguage(wrong.json.message, "en")).toBe("Wrong password")
      expect(inLanguage(wrong.json.message, "fr")).toBe("Mot de passe incorrect")
      const cookie = yield* signIn("hunter2")
      expect((yield* request("GET", "/home-api/session", { cookie })).json).toEqual({ state: "signedIn" })
      expect((yield* request("GET", "/home-api/home", { cookie })).status).toBe(200)
      yield* TestClock.adjust(sessionMs)
      expect((yield* request("GET", "/home-api/session", { cookie })).json).toEqual({ state: "signedOut" })
      expect((yield* request("GET", "/home-api/home", { cookie })).status).toBe(401)
    }).pipe(Effect.provide(layer))
  })
})

describe("console relay", () => {
  it.effect("has the domain's routes answer /console-api and /api/health, signed in only", () => {
    const { layer, relayed } = consoleServer({
      password: "pw",
      domain: (asked) =>
        asked.method === "DELETE"
          ? { status: 204, body: "" }
          : { status: 200, body: JSON.stringify({ path: asked.path }) }
    })
    return Effect.gen(function*() {
      expect((yield* request("GET", "/console-api/devices")).status).toBe(401)
      expect(relayed).toEqual([])
      const cookie = yield* signIn("pw")
      expect((yield* request("GET", "/console-api/journal?limit=5", { cookie })).json).toEqual({
        path: "/console-api/journal?limit=5"
      })
      expect((yield* request("GET", "/api/health", { cookie })).status).toBe(200)
      expect((yield* request("PUT", "/console-api/alerts", { cookie, body: { on: true } })).status).toBe(200)
      expect((yield* request("DELETE", "/console-api/devices/a", { cookie })).status).toBe(204)
      expect(relayed.map(withoutHeaders)).toEqual([
        { method: "GET", path: "/console-api/journal?limit=5" },
        { method: "GET", path: "/api/health" },
        { method: "PUT", path: "/console-api/alerts", body: JSON.stringify({ on: true }) },
        { method: "DELETE", path: "/console-api/devices/a" }
      ])
      // The languages the browser asks for go with each request: the domain's routes answer in them.
      for (const asked of relayed) expect(asked.headers).toEqual({ "accept-language": expect.any(String) })
    }).pipe(Effect.provide(layer))
  })

  it.effect("answers what the console reads as offline until the domain's routes are up; no other path, no other method", () => {
    const { layer, relayed } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      expect(yield* request("GET", "/console-api/devices", { cookie })).toMatchObject({
        status: 503,
        json: { _tag: "HomeOffline", message: startingMessage }
      })
      expect((yield* request("GET", "/console-api/../api/library", { cookie })).status).toBe(404)
      expect(relayed.map(withoutHeaders)).toEqual([{ method: "GET", path: "/console-api/devices" }])
    }).pipe(Effect.provide(layer))
  })
})

describe("where the home stands", () => {
  it.effect("says the link to Quai Cloud is down, and no version of a Cloud that never welcomed it", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const overview = yield* request("GET", "/home-api/home", { cookie })
      expect(overview.json.cloud).toEqual({ configured: true, linked: false, url: "http://cloud", attempts: 0 })
      // A build that isn't a release ("dev") is told of no update.
      expect(overview.json).toMatchObject({ version: "dev", protocol: HomeProtocol.protocolVersion })
      expect(overview.json).not.toHaveProperty("update")
    }).pipe(Effect.provide(layer))
  })

  it.effect("says why the Cloud refused this home, when it tries again, and the last drop", () => {
    const diagnostics: LinkDiagnostics = {
      attempts: 3,
      lastDrop: { reason: "connection refused", at: 1_000 },
      refused: { reason: "this Cloud speaks protocols 13 to 15, this Quai Home 16", at: 2_000, retryAt: 3_602_000 }
    }
    const { layer } = consoleServer({ password: "pw", diagnostics })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const overview = yield* request("GET", "/home-api/home", { cookie })
      expect(overview.json.cloud).toEqual({ configured: true, linked: false, url: "http://cloud", ...diagnostics })
    }).pipe(Effect.provide(layer))
  })

  it.effect("says the Cloud's version once it welcomed this home, as the Cloud said it", () => {
    const { layer } = consoleServer({
      password: "pw",
      welcomed: welcome("2.5.0"),
      diagnostics: { linkedSince: 5_000, attempts: 0 }
    })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const overview = yield* request("GET", "/home-api/home", { cookie })
      expect(overview.json.cloud).toEqual({
        configured: true,
        linked: true,
        version: "2.5.0",
        url: "http://cloud",
        linkedSince: 5_000,
        attempts: 0
      })
    }).pipe(Effect.provide(layer))
  })
})

describe("what Quai Home answers, as OpenAPI", () => {
  it.effect("is read by whoever is signed in to the console, and nobody else", () => {
    const { layer, relayed } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      expect(yield* request("GET", openApiPath)).toMatchObject({ status: 401, json: { _tag: "Unauthorized" } })
      const cookie = yield* signIn("pw")
      const answer = yield* request("GET", openApiPath, { cookie })
      expect(answer.status).toBe(200)
      expect(answer.json).toMatchObject({ openapi: "3.1.0", info: { title: "Quai Home", version: "dev" } })
      expect(Object.keys(answer.json.paths)).toEqual(
        expect.arrayContaining(["/health", "/webhooks/{service}", "/home-api/services", "/api/library"])
      )
      // Quai Home's own: the domain's routes aren't asked for it.
      expect(relayed).toEqual([])
      yield* TestClock.adjust(sessionMs)
      expect((yield* request("GET", openApiPath, { cookie })).status).toBe(401)
    }).pipe(Effect.provide(layer))
  })
})

describe("services page", () => {
  it.effect("Docker: not set, the services whose container it found, or why it doesn't answer", () => {
    const docker = (route?: Parameters<typeof fakeHttp>[0]) =>
      Effect.gen(function*() {
        const cookie = yield* signIn("pw")
        return (yield* request("GET", "/home-api/docker", { cookie })).json
      }).pipe(
        Effect.provide(consoleServer({ password: "pw", ...(route === undefined ? {} : { docker: route }) }).layer)
      )
    return Effect.gen(function*() {
      expect(yield* docker()).toEqual({ state: "notSet", services: [] })
      expect(yield* docker(() => ({ json: [{ Names: ["/prowlarr"] }, { Names: ["/quai-home"] }] }))).toEqual({
        state: "answering",
        services: ["prowlarr"]
      })
      const silent = yield* docker(() => ({ status: 403, text: "Forbidden" }))
      expect(silent).toEqual({ state: "notAnswering", reason: "Forbidden", services: [] })
    })
  })

  it("checks what it saves, and keeps the saved key when none is sent", () => {
    expect(mergedService("radarr", { url: "radarr:7878", secret: "k" }, undefined)).toMatchObject({
      _tag: "InvalidService"
    })
    expect(mergedService("radarr", { url: "http://radarr:7878" }, undefined)).toMatchObject({ _tag: "InvalidService" })
    const refusal = (url: string, language: "en" | "fr") => {
      const refused = mergedService("radarr", { url }, undefined)
      return refused instanceof InvalidService ? inLanguage(refused.message, language) : ""
    }
    expect(refusal("radarr:7878", "en")).toBe("The address must start with http:// or https://")
    expect(refusal("radarr:7878", "fr")).toBe("L'adresse doit commencer par http:// ou https://")
    expect(refusal("http://radarr:7878", "en")).toBe("The API key is missing")
    expect(refusal("http://radarr:7878", "fr")).toBe("Il manque la clé d'API")
    expect(mergedService("radarr", { url: "http://radarr:7878/", secret: "k" }, undefined)).toEqual({
      url: "http://radarr:7878",
      secret: "k"
    })
    expect(
      mergedService("radarr", { url: "http://radarr2:7878", secret: "" }, { url: "http://radarr:7878", secret: "k" })
    )
      .toEqual({ url: "http://radarr2:7878", secret: "k" })
    expect(mergedService("qbittorrent", { url: "http://qb:8080", username: " admin " }, undefined)).toEqual({
      url: "http://qb:8080",
      username: "admin"
    })
    // Transmission too takes a login, which it may do without.
    expect(mergedService("transmission", { url: "http://transmission:9091/" }, undefined)).toEqual({
      url: "http://transmission:9091"
    })
    expect(
      mergedService("transmission", { url: "http://transmission:9091", username: "quai", secret: "pw" }, undefined)
    )
      .toEqual({ url: "http://transmission:9091", username: "quai", secret: "pw" })
    expect(endpointOf("transmission", { url: "http://transmission:9091" })).toEqual({
      url: "http://transmission:9091",
      username: null,
      password: null
    })
    // Deluge and rTorrent too.
    expect(mergedService("deluge", { url: "http://deluge:8112/", secret: "pw" }, undefined)).toEqual({
      url: "http://deluge:8112",
      secret: "pw"
    })
    expect(endpointOf("rtorrent", { url: "http://rtorrent:8080" })).toEqual({
      url: "http://rtorrent:8080",
      username: null,
      password: null
    })
    // SABnzbd, a download client all the same, takes a key: none, it isn't saved.
    expect(endpointOf("sabnzbd", { url: "http://sabnzbd:8080", secret: "k" })).toMatchObject({
      url: "http://sabnzbd:8080"
    })
    expect(endpointOf("sabnzbd", { url: "http://sabnzbd:8080" })).toBeNull()
    expect([takesLogin("sabnzbd"), takesLogin("nzbget"), takesLogin("rtorrent")]).toEqual([false, true, true])
    expect(mergedService("radarr", { url: "http://radarr:7878", secret: "k", username: "ignored" }, undefined)).toEqual(
      {
        url: "http://radarr:7878",
        secret: "k"
      }
    )
  })

  it.effect("Reclaimerr's key without events:read or tasks:read passes its check, which says what each leaves out", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const unscoped = yield* request("PUT", "/home-api/services/reclaimerr", {
        cookie,
        body: { url: "http://reclaimerr:8000", secret: "unscoped" }
      })
      expect(unscoped.json.check).toEqual({
        outcome: "ok",
        message: "Reclaimerr 0.6.17 · the key lacks events:read: nothing it deletes is said to be gone · " +
          "the key lacks tasks:read: when it deletes is only the earliest",
        version: "0.6.17"
      })
      const events = yield* request("PUT", "/home-api/services/reclaimerr", {
        cookie,
        body: { url: "http://reclaimerr:8000", secret: "events" }
      })
      expect(inLanguage(events.json.check.message, "en")).toBe(
        "Reclaimerr 0.6.17 · the key lacks tasks:read: when it deletes is only the earliest"
      )
      expect(inLanguage(events.json.check.message, "fr")).toBe(
        "Reclaimerr 0.6.17 · il manque tasks:read à la clé\u00a0: le moment où il supprime n'est que le plus proche possible"
      )
      expect(inLanguage(unscoped.json.check.message, "fr")).toBe(
        "Reclaimerr 0.6.17 · il manque events:read à la clé\u00a0: rien de ce qu'il supprime n'est signalé comme parti · " +
          "il manque tasks:read à la clé\u00a0: le moment où il supprime n'est que le plus proche possible"
      )
      const scoped = yield* request("PUT", "/home-api/services/reclaimerr", {
        cookie,
        body: { url: "http://reclaimerr:8000", secret: "scoped" }
      })
      expect(scoped.json.check).toEqual({ outcome: "ok", message: "Reclaimerr 0.6.17", version: "0.6.17" })
      const refused = yield* request("PUT", "/home-api/services/reclaimerr", {
        cookie,
        body: { url: "http://reclaimerr:8000", secret: "wrong" }
      })
      expect(refused.json.check.outcome).toBe("refused")
    }).pipe(Effect.provide(layer))
  })

  it.effect("a check says which failure it is by what Quai Home knows of it, whatever its words", () => {
    // Stands for the services' credentials: every request fails the way given.
    const failing = (error: ServiceError) =>
      Layer.succeed(
        ServiceAuth,
        ServiceAuth.of({
          configured: Effect.succeed([]),
          nameOf: (id) => Effect.succeed(instanceName(id)),
          execute: () => Effect.fail(error)
        })
      )
    const checked = (error: ServiceError) => checkService("radarr").pipe(Effect.provide(failing(error)))
    return Effect.gen(function*() {
      // The words are another module's and may change: the outcome doesn't follow them.
      const unreachable = yield* checked(new ServiceError({ service: "radarr", message: "gone", why: "unreachable" }))
      expect(unreachable.outcome).toBe("unreachable")
      expect(inLanguage(unreachable.message, "fr")).toBe("Radarr ne répond pas à cette adresse")
      const notSet = yield* checked(new ServiceError({ service: "radarr", message: "no key", why: "notConfigured" }))
      expect(notSet).toEqual({ outcome: "failed", message: "Radarr: no key" })
      // A failure Quai Home has no name for is the service refusing, with its own words.
      const refused = yield* checked(new ServiceError({ service: "radarr", message: "unreachable" }))
      expect(refused).toEqual({ outcome: "refused", message: "Radarr: unreachable" })
    })
  })

  it("checks the access headers it saves: left out they stay, none sent they go, one that can't be used is refused", () => {
    const before = { url: "http://radarr:7878", secret: "k", accessHeaders: [{ name: "X-Token", value: "old" }] }
    const save = (accessHeaders?: ReadonlyArray<{ name: string; value?: string }>) =>
      mergedService(
        "radarr",
        { url: "http://radarr:7878", ...(accessHeaders === undefined ? {} : { accessHeaders }) },
        before
      )
    const refused = (message: string) => new InvalidService({ message: `Access headers: ${message}` })
    expect(save()).toEqual(before)
    expect(save([])).toEqual({ url: "http://radarr:7878", secret: "k" })
    // One sent without a value keeps the value saved under its name; a new one comes with its own.
    expect(save([{ name: "x-token" }, { name: " CF-Access-Client-Id ", value: " abc " }])).toEqual({
      ...before,
      accessHeaders: [{ name: "x-token", value: "old" }, { name: "CF-Access-Client-Id", value: "abc" }]
    })
    expect(save([{ name: "X-New" }]))
      .toEqual(refused("X-New has an empty value or one with characters a header can't carry"))
    expect(save([{ name: "Authorization", value: "Bearer hidden" }]))
      .toEqual(refused("Authorization can't be set: Quai or HTTP itself sets it"))
    expect(save([{ name: "X-Token", value: "a" }, { name: "x-token", value: "b" }]))
      .toEqual(refused("x-token is given twice"))
    const twice = save([{ name: "X-Token", value: "a" }, { name: "x-token", value: "b" }])
    expect(inLanguage(twice instanceof InvalidService ? twice.message : "", "fr"))
      .toBe("En-têtes d'accès\u00a0: x-token est donné deux fois")
    // The web addresses saved for the service keep its access headers.
    expect(mergedWebAddresses({ webUrl: "http://umbrel.local:7878" }, before)).toEqual({
      ...before,
      webUrl: "http://umbrel.local:7878"
    })
  })

  it.effect("access headers saved from the Services page: their names are shown, never their values, and the environment's win", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const saved = yield* request("PUT", "/home-api/services/radarr", {
        cookie,
        body: {
          url: "http://radarr:7878",
          secret: "good",
          accessHeaders: [{ name: "CF-Access-Client-Secret", value: "s3cr3t" }]
        }
      })
      expect(saved.json.setup.accessHeaderNames).toEqual(["CF-Access-Client-Secret"])
      expect(saved.json.setup.accessHeadersFromEnvironment).toBe(false)
      expect(JSON.stringify((yield* request("GET", "/home-api/services", { cookie })).json)).not.toContain("s3cr3t")
      const settings = yield* ServiceSettings
      const read = (yield* settings.accessHeaders).radarr ?? []
      expect(read.map((header) => [header.name, Redacted.value(header.value)])).toEqual([
        ["CF-Access-Client-Secret", "s3cr3t"]
      ])
      // Unreadable ones are refused, and nothing is saved.
      const refused = yield* request("PUT", "/home-api/services/radarr", {
        cookie,
        body: { url: "http://radarr:7878", accessHeaders: [{ name: "no name", value: "x" }] }
      })
      expect(refused.status).toBe(400)
      // Empty clears them; a service removed has none.
      yield* request("PUT", "/home-api/services/radarr", {
        cookie,
        body: { url: "http://radarr:7878", accessHeaders: [] }
      })
      expect((yield* settings.accessHeaders).radarr).toBeUndefined()
      // Sonarr's come from the environment: shown as such, and they win over what the page sends.
      const sonarr = yield* request("PUT", "/home-api/services/sonarr", {
        cookie,
        body: { url: "http://sonarr:8989", secret: "good", accessHeaders: [{ name: "X-Token", value: "typed" }] }
      })
      expect(sonarr.json.setup.accessHeaderNames).toEqual(["X-Env"])
      expect(sonarr.json.setup.accessHeadersFromEnvironment).toBe(true)
      expect(((yield* settings.accessHeaders).sonarr ?? []).map((header) => header.name)).toEqual(["X-Env"])
    }).pipe(Effect.provide(layer))
  })

  it("checks the web addresses it saves: each http(s) or empty to clear it; the address and key stay", () => {
    const before = { url: "http://radarr:7878", secret: "k", webUrl: "http://umbrel.local:7878" }
    expect(mergedWebAddresses({ webUrl: "umbrel.local:7878" }, before)).toMatchObject({ _tag: "InvalidService" })
    expect(
      mergedWebAddresses({ webUrl: " http://umbrel.local:7878/ ", publicUrl: "https://radarr.example.com" }, undefined)
    )
      .toEqual({ webUrl: "http://umbrel.local:7878", publicUrl: "https://radarr.example.com" })
    expect(mergedWebAddresses({ webUrl: "", publicUrl: "https://radarr.example.com" }, before)).toEqual({
      url: "http://radarr:7878",
      secret: "k",
      publicUrl: "https://radarr.example.com"
    })
    expect(mergedWebAddresses({}, { webUrl: "http://umbrel.local:7878" })).toEqual({})
    // Saving the address and key keeps the web addresses.
    expect(mergedService("radarr", { url: "http://radarr2:7878" }, before)).toEqual({
      ...before,
      url: "http://radarr2:7878"
    })
  })

  it.effect("saves web addresses, even for a service the environment sets; the environment's own can't be changed", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const saved = yield* request("PUT", "/home-api/services/jellyfin/web", {
        cookie,
        body: { webUrl: "http://umbrel.local:8096", publicUrl: "https://jellyfin.example.com/" }
      })
      expect(saved.json).toMatchObject({
        service: "jellyfin",
        source: "environment",
        web: { webUrl: "http://umbrel.local:8096", publicUrl: "https://jellyfin.example.com" },
        webFromEnvironment: []
      })
      const settings = yield* ServiceSettings
      expect((yield* settings.webUrls).jellyfin).toEqual(["http://umbrel.local:8096", "https://jellyfin.example.com"])
      expect(Redacted.value((yield* settings.current).jellyfin!.apiKey)).toBe("masked")

      expect(
        (yield* request("PUT", "/home-api/services/radarr/web", { cookie, body: { webUrl: "http://r:7878" } })).status
      ).toBe(409)
      expect(
        (yield* request("PUT", "/home-api/services/seerr/web", { cookie, body: { publicUrl: "seerr.example.com" } }))
          .status
      ).toBe(400)

      // Sonarr's address at home is the environment's: the one from outside is set here, the other is left.
      const sonarr = yield* request("PUT", "/home-api/services/sonarr/web", {
        cookie,
        body: { webUrl: "http://elsewhere:8989", publicUrl: "https://sonarr.example.com" }
      })
      expect(sonarr.json).toMatchObject({
        web: { webUrl: "http://umbrel.local:8989", publicUrl: "https://sonarr.example.com" },
        webFromEnvironment: ["webUrl"]
      })
      expect((yield* settings.webUrls).sonarr).toEqual(["http://umbrel.local:8989", "https://sonarr.example.com"])

      // Cleared, they're gone.
      yield* request("PUT", "/home-api/services/jellyfin/web", { cookie, body: { webUrl: "", publicUrl: "" } })
      expect((yield* settings.webUrls).jellyfin).toBeUndefined()
    }).pipe(Effect.provide(layer))
  })

  it.effect("a service removed keeps its web addresses; set again, it has them back", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      yield* request("PUT", "/home-api/services/reclaimerr", {
        cookie,
        body: { url: "http://reclaimerr:8000", secret: "scoped" }
      })
      yield* request("PUT", "/home-api/services/reclaimerr/web", {
        cookie,
        body: { publicUrl: "https://reclaimerr.example.com" }
      })
      expect((yield* request("DELETE", "/home-api/services/reclaimerr", { cookie })).status).toBe(204)
      const settings = yield* ServiceSettings
      expect((yield* settings.current).reclaimerr).toBeNull()
      const list = (yield* request("GET", "/home-api/services", { cookie })).json as ReadonlyArray<{ service: string }>
      expect(list.find((setup) => setup.service === "reclaimerr")).toEqual({
        id: "reclaimerr",
        service: "reclaimerr",
        instanceFromEnvironment: [],
        source: "none",
        hasSecret: false,
        web: { publicUrl: "https://reclaimerr.example.com" },
        webFromEnvironment: [],
        accessHeaderNames: [],
        accessHeadersFromEnvironment: false
      })
      // Nothing left to remove: no change.
      expect((yield* request("DELETE", "/home-api/services/reclaimerr", { cookie })).status).toBe(204)
      expect((yield* settings.webUrls).reclaimerr).toEqual(["https://reclaimerr.example.com"])
    }).pipe(Effect.provide(layer))
  })

  it("reads what a check got back", () => {
    expect(verdict("radarr", 200, JSON.stringify({ version: "6.0.4" }))).toEqual({
      outcome: "ok",
      message: "Radarr 6.0.4",
      version: "6.0.4"
    })
    expect(verdict("qbittorrent", 200, "v5.1.2")).toEqual({
      outcome: "ok",
      message: "qBittorrent 5.1.2",
      version: "5.1.2"
    })
    // Transmission's `session-get`, as recorded: its build is left out.
    expect(
      verdict(
        "transmission",
        200,
        "{\"arguments\":{\"rpc-version\":17,\"version\":\"4.0.5 (a6fe2a64aa)\"},\"result\":\"success\"}"
      )
    ).toEqual({ outcome: "ok", message: "Transmission 4.0.5", version: "4.0.5" })
    expect(verdict("transmission", 401, "Unauthorized")).toEqual({
      outcome: "refused",
      message: "Transmission refused the login (HTTP 401)"
    })
    const french = (...answer: Parameters<typeof verdict>) => inLanguage(verdict(...answer).message, "fr")
    expect(french("transmission", 401, "Unauthorized")).toBe("Transmission a refusé les identifiants (HTTP 401)")
    expect(french("plex", 401, "")).toBe("Plex a refusé la clé (HTTP 401)")
    expect(french("radarr", 502, "")).toBe("Radarr a répondu HTTP 502")
    expect(french("seerr", 200, "{}")).toBe("Seerr joint")
    expect(french("radarr", 200, "{\"version\":\"6.0.4\"}")).toBe("Radarr 6.0.4")
    // Deluge's `daemon.get_version`, rTorrent's `system.client_version`, as recorded.
    expect(verdict("deluge", 200, "{\"result\": \"2.1.2.dev0\", \"error\": null, \"id\": 1}")).toEqual({
      outcome: "ok",
      message: "Deluge 2.1.2.dev0",
      version: "2.1.2.dev0"
    })
    expect(
      verdict(
        "rtorrent",
        200,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><methodResponse><params><param><value><string>0.9.8</string></value></param></params></methodResponse>"
      )
    ).toEqual({ outcome: "ok", message: "rTorrent 0.9.8", version: "0.9.8" })
    // SABnzbd's queue, as recorded: its version with it; a wrong key is a key refused, not a login.
    expect(verdict("sabnzbd", 200, "{\"queue\":{\"version\":\"4.5.5\",\"paused\":false,\"slots\":[]}}")).toEqual({
      outcome: "ok",
      message: "SABnzbd 4.5.5",
      version: "4.5.5"
    })
    expect(verdict("sabnzbd", 403, "API Key Incorrect")).toEqual({
      outcome: "refused",
      message: "SABnzbd refused the key (HTTP 403)"
    })
    // NZBGet's `version`, as recorded; a wrong login is a login refused.
    expect(verdict("nzbget", 200, "{\n\"version\" : \"1.1\",\n\"result\" : \"26.0\"\n}")).toEqual({
      outcome: "ok",
      message: "NZBGet 26.0",
      version: "26.0"
    })
    expect(verdict("nzbget", 401, "")).toEqual({
      outcome: "refused",
      message: "NZBGet refused the login (HTTP 401)"
    })
    // An answer that says no version: reached all the same.
    expect(verdict("rtorrent", 200, "<html>")).toEqual({ outcome: "ok", message: "rTorrent reached" })
    expect(verdict("deluge", 200, "{\"result\": null, \"error\": {\"message\": \"Unknown method\", \"code\": 2}}"))
      .toEqual({ outcome: "ok", message: "Deluge reached" })
    expect(verdict("seerr", 200, "{}")).toEqual({ outcome: "ok", message: "Seerr reached" })
    // Plex's own description of itself: its version, its build left out; a wrong token is a key refused.
    expect(verdict("plex", 200, JSON.stringify({ MediaContainer: { version: "1.41.3.9314-a0bfb8370" } }))).toEqual({
      outcome: "ok",
      message: "Plex 1.41.3.9314",
      version: "1.41.3.9314"
    })
    expect(verdict("plex", 200, "<MediaContainer/>")).toEqual({ outcome: "ok", message: "Plex reached" })
    expect(verdict("plex", 401, "")).toEqual({ outcome: "refused", message: "Plex refused the key (HTTP 401)" })
    // Jellyfin says `Version`, with a capital; an answer without it is reached all the same.
    expect(verdict("jellyfin", 200, JSON.stringify({ Version: "10.10.3" }))).toEqual({
      outcome: "ok",
      message: "Jellyfin 10.10.3",
      version: "10.10.3"
    })
    expect(verdict("jellyfin", 200, "{}")).toEqual({ outcome: "ok", message: "Jellyfin reached" })
    // Only Jellyfin's is read so.
    expect(verdict("radarr", 200, JSON.stringify({ Version: "6.0.4" }))).toEqual({
      outcome: "ok",
      message: "Radarr reached"
    })
    // Silo has no release yet: its build, as its images are tagged; a key that isn't an administrator's is refused.
    expect(verdict("silo", 200, JSON.stringify({ display: "build 2069", build_number: 2069, available: true })))
      .toEqual({ outcome: "ok", message: "Silo build-2069", version: "build-2069" })
    expect(verdict("silo", 200, JSON.stringify({ build_number: 0, available: false }))).toEqual({
      outcome: "ok",
      message: "Silo reached"
    })
    expect(verdict("silo", 403, "")).toEqual({ outcome: "refused", message: "Silo refused the key (HTTP 403)" })
    // Maintainerr's status, recorded from 3.34.0; it has no key: only a web server in front of it refuses.
    expect(
      verdict(
        "maintainerr",
        200,
        "{\"status\":1,\"version\":\"3.34.0\",\"commitTag\":\"latest-26fcb00\",\"updateAvailable\":false}"
      )
    ).toEqual({
      outcome: "ok",
      message: "Maintainerr 3.34.0",
      version: "3.34.0"
    })
    expect(verdict("maintainerr", 401, "")).toEqual({
      outcome: "refused",
      message: "Maintainerr refused the login (HTTP 401)"
    })
    // Gluetun says no version: reached; a key its role doesn't allow the route with is refused.
    expect(verdict("gluetun", 200, JSON.stringify({ status: "running" }))).toEqual({
      outcome: "ok",
      message: "Gluetun reached"
    })
    expect(verdict("gluetun", 401, "Unauthorized")).toEqual({
      outcome: "refused",
      message: "Gluetun refused the key (HTTP 401)"
    })
    expect(verdict("bazarr", 200, JSON.stringify({ data: { bazarr_version: "1.6.3" } }))).toEqual({
      outcome: "ok",
      message: "Bazarr 1.6.3",
      version: "1.6.3"
    })
    expect(verdict("bazarr", 401, "")).toEqual({ outcome: "refused", message: "Bazarr refused the key (HTTP 401)" })
    expect(verdict("spotarr", 200, JSON.stringify({ version: "0.20.0" }))).toEqual({
      outcome: "ok",
      message: "Spotarr 0.20.0",
      version: "0.20.0"
    })
    expect(verdict("spotarr", 401, JSON.stringify({ code: "unauthenticated" }))).toEqual({
      outcome: "refused",
      message: "Spotarr refused the key (HTTP 401)"
    })
    expect(verdict("sonarr", 401, "")).toMatchObject({ outcome: "refused" })
    expect(verdict("sonarr", 500, "")).toMatchObject({ outcome: "failed" })
  })

  it.effect("saves a service in /data (never showing its key), checks it, and removes it; the environment's can't be changed", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const wrong = yield* request("PUT", "/home-api/services/radarr", {
        cookie,
        body: { url: "http://radarr:7878", secret: "bad" }
      })
      expect(wrong.json.check.outcome).toBe("refused")
      const saved = yield* request("PUT", "/home-api/services/radarr", {
        cookie,
        body: { url: "http://radarr:7878", secret: "good" }
      })
      expect(saved.json).toEqual({
        setup: {
          id: "radarr",
          service: "radarr",
          instanceFromEnvironment: [],
          source: "saved",
          url: "http://radarr:7878",
          hasSecret: true,
          web: { webUrl: "http://umbrel.local:7878", publicUrl: "https://radarr.example.com" },
          webFromEnvironment: ["webUrl", "publicUrl"],
          accessHeaderNames: [],
          accessHeadersFromEnvironment: false
        },
        check: { outcome: "ok", message: "Radarr 6.0.4.10291", version: "6.0.4.10291" }
      })
      // A new address alone keeps the key.
      yield* request("PUT", "/home-api/services/radarr", { cookie, body: { url: "http://radarr:7878" } })
      expect((yield* request("POST", "/home-api/services/radarr/check", { cookie })).json.outcome).toBe("ok")

      const list = (yield* request("GET", "/home-api/services", { cookie })).json as ReadonlyArray<
        { service: string; source: string }
      >
      expect(JSON.stringify(list)).not.toContain("good")
      expect(list.find((setup) => setup.service === "radarr")?.source).toBe("saved")
      expect(list.find((setup) => setup.service === "sonarr")).toEqual({
        id: "sonarr",
        service: "sonarr",
        instanceFromEnvironment: [],
        source: "none",
        hasSecret: false,
        suggestedUrl: "http://sonarr_server_1:8989",
        web: { webUrl: "http://umbrel.local:8989" },
        webFromEnvironment: ["webUrl"],
        accessHeaderNames: ["X-Env"],
        accessHeadersFromEnvironment: true
      })
      expect(list.find((setup) => setup.service === "jellyfin")?.source).toBe("environment")

      expect(
        (yield* request("PUT", "/home-api/services/jellyfin", { cookie, body: { url: "http://j:8096", secret: "k" } }))
          .status
      ).toBe(409)
      const fromEnvironment = yield* request("DELETE", "/home-api/services/jellyfin", { cookie })
      expect(fromEnvironment.status).toBe(409)
      expect(inLanguage(fromEnvironment.json.message, "en"))
        .toBe("Set by QUAI_JELLYFIN_* on Quai Home: change it there")
      expect(inLanguage(fromEnvironment.json.message, "fr"))
        .toBe("Défini par QUAI_JELLYFIN_* sur Quai Home\u00a0: modifiez-le là-bas")
      expect(
        (yield* request("PUT", "/home-api/services/sonarr", { cookie, body: { url: "http://sonarr:8989" } })).status
      ).toBe(400)

      expect((yield* request("DELETE", "/home-api/services/radarr", { cookie })).status).toBe(204)
      expect((yield* (yield* ServiceSettings).current).radarr).toBeNull()
    }).pipe(Effect.provide(layer))
  })

  it.effect("a second qBittorrent: added under its number, named, taken out whole; never twice one name or one address", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const put = (path: string, body: unknown) => request("PUT", `/home-api/services/${path}`, { cookie, body })
      const said = (answer: { json: { message: string } }) => [
        inLanguage(answer.json.message, "en"),
        inLanguage(answer.json.message, "fr")
      ]
      const instances = Effect.map(
        request("GET", "/home-api/services", { cookie }),
        ({ json }) =>
          (json as ReadonlyArray<{ id: string; service: string; instance?: unknown }>)
            .filter((setup) => setup.service === "qbittorrent").map((setup) => [setup.id, setup.instance])
      )
      expect(yield* instances).toEqual([["qbittorrent", { filesOnAnotherServer: false }]])

      const seedbox = { url: "https://seedbox.example/qbt/", username: "me", secret: "hidden" }
      const added = yield* put("qbittorrent-2", {
        ...seedbox,
        instance: { name: " Seedbox ", filesOnAnotherServer: true }
      })
      expect(added.json.setup).toMatchObject({
        id: "qbittorrent-2",
        service: "qbittorrent",
        source: "saved",
        url: "https://seedbox.example/qbt",
        instance: { name: "Seedbox", filesOnAnotherServer: true },
        instanceFromEnvironment: []
      })
      expect(JSON.stringify(added.json)).not.toContain("hidden")
      const settings = yield* ServiceSettings
      expect(yield* settings.instances).toEqual({
        qbittorrent: { address: "qbittorrent:8080" },
        "qbittorrent-2": { address: "seedbox.example:443/qbt", name: "Seedbox", filesOnAnotherServer: true }
      })
      // Its address changed alone: its name, its password and where its files are stay.
      yield* put("qbittorrent-2", { url: "https://seedbox.example/other", username: "me" })
      expect((yield* settings.instances)["qbittorrent-2"]).toMatchObject({
        name: "Seedbox",
        filesOnAnotherServer: true
      })

      const sameAddress = yield* put("qbittorrent-3", { url: "http://QBITTORRENT:8080/" })
      expect([sameAddress.status, ...said(sameAddress)]).toEqual([
        400,
        "qBittorrent already has this address",
        "qBittorrent a déjà cette adresse"
      ])
      const sameName = yield* put("qbittorrent-3", {
        url: "http://third:8080",
        instance: { name: "seedbox", filesOnAnotherServer: false }
      })
      expect([sameName.status, ...said(sameName)]).toEqual([
        400,
        "There is already a seedbox",
        "Il y a déjà un seedbox"
      ])
      const long = yield* put("qbittorrent-3", {
        url: "http://third:8080",
        instance: { name: "a".repeat(31), filesOnAnotherServer: false }
      })
      expect(long.status).toBe(400)

      // The environment's own instance has a name from here; another's name is refused.
      const renamed = yield* put("qbittorrent/instance", { name: "Local", filesOnAnotherServer: false })
      expect(renamed.json.instance).toEqual({ name: "Local", filesOnAnotherServer: false })
      expect((yield* put("qbittorrent/instance", { name: "Seedbox", filesOnAnotherServer: false })).status).toBe(400)
      // Quai's own name back: none kept, and one not set has none to take.
      yield* put("qbittorrent/instance", { name: "", filesOnAnotherServer: false })
      expect((yield* settings.instances).qbittorrent).toEqual({ address: "qbittorrent:8080" })
      expect((yield* put("qbittorrent-5/instance", { name: "x", filesOnAnotherServer: false })).status).toBe(400)
      expect((yield* put("radarr/instance", { name: "x", filesOnAnotherServer: false })).status).toBe(400)
      expect((yield* put("qbittorrent-10", { url: "http://ten:8080" })).status).toBe(400)

      // A third, then the second removed: the third keeps its number.
      yield* put("qbittorrent-3", { url: "http://third:8080" })
      expect((yield* request("DELETE", "/home-api/services/qbittorrent-2", { cookie })).status).toBe(204)
      expect((yield* instances).map(([id]) => id)).toEqual(["qbittorrent", "qbittorrent-3"])
      // Added again under that number, nothing of the one before is left.
      yield* put("qbittorrent-2", { url: "http://second:8080" })
      expect((yield* settings.instances)["qbittorrent-2"]).toEqual({ address: "second:8080" })
    }).pipe(Effect.provide(layer))
  })

  it.effect("what the environment says of an instance wins, and can't be changed from the page", () => {
    const config = configLayer({
      laterInstances: { "qbittorrent-2": { url: "http://second:8080", username: null, password: null } },
      instances: {
        qbittorrent: { name: "Local" },
        "qbittorrent-2": { name: "Seedbox", filesOnAnotherServer: true }
      }
    })
    return Effect.gen(function*() {
      const settings = yield* ServiceSettings.make(join(yield* tempDir, "services.json"))
      const setups = (yield* settings.list).filter((setup) => setup.service === "qbittorrent")
      expect(setups.map((setup) => [setup.id, setup.source, setup.instance, setup.instanceFromEnvironment])).toEqual([
        ["qbittorrent", "environment", { name: "Local", filesOnAnotherServer: false }, ["name"]],
        ["qbittorrent-2", "environment", { name: "Seedbox", filesOnAnotherServer: true }, [
          "name",
          "filesOnAnotherServer"
        ]]
      ])
      const change = { name: "Other", filesOnAnotherServer: true }
      const refused = yield* Effect.flip(settings.saveInstance("qbittorrent-2", change))
      expect(inLanguage(refused.message, "en")).toBe("Set by QUAI_QBITTORRENT_2_* on Quai Home: change it there")
      expect((yield* Effect.flip(settings.save("qbittorrent-2", { url: "http://x" })))._tag).toBe("SetByEnvironment")
      // What it leaves unset can be.
      yield* settings.saveInstance("qbittorrent", change)
      expect((yield* settings.instances).qbittorrent).toMatchObject({ name: "Local", filesOnAnotherServer: true })
    }).pipe(Effect.provide([config, NodeFileSystem.layer]))
  })

  it.effect("a client that seeds nothing isn't asked where its files are; its name takes no other service's place", () =>
    Effect.gen(function*() {
      const settings = yield* ServiceSettings.make(join(yield* tempDir, "services.json"))
      yield* settings.save("sabnzbd", { url: "http://sab:8080", secret: "key", instance: { name: "Radarr" } })
      expect((yield* settings.list).find((setup) => setup.id === "sabnzbd")!.instance).toEqual({ name: "Radarr" })
      yield* settings.save("radarr", { url: "http://radarr:7878", secret: "key" })
      expect((yield* settings.list).find((setup) => setup.id === "radarr")!.source).toBe("saved")
    }).pipe(Effect.provide([configLayer({ radarr: null, sabnzbd: null }), NodeFileSystem.layer])))

  it.effect("a saved one the environment sets under another number is not reached twice", () =>
    Effect.gen(function*() {
      const path = join(yield* tempDir, "services.json")
      const before = configLayer({ qbittorrent: null })
      yield* Effect.flatMap(ServiceSettings.make(path), (settings) =>
        settings.save("qbittorrent-2", { url: "http://qbittorrent:8080" })).pipe(Effect.provide(before))
      const after = yield* ServiceSettings.make(path).pipe(Effect.provide(configLayer()))
      expect(Object.keys(yield* after.instances)).toEqual(["qbittorrent"])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("what was saved is back after a restart, in a file only Quai Home's user reads", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = join(yield* tempDir, "services.json")
      const first = yield* ServiceSettings.make(path)
      yield* first.save("sonarr", { url: "http://sonarr:8989", secret: "k" })
      expect(((yield* fs.stat(path)).mode & 0o777).toString(8)).toBe("600")
      const restarted = yield* ServiceSettings.make(path)
      expect(Redacted.value((yield* restarted.current).sonarr!.apiKey)).toBe("k")
    }).pipe(Effect.provide([configLayer({ sonarr: null }), NodeFileSystem.layer])))
})

describe("cloud seen", () => {
  it.effect("remembers the first Cloud; another one is a change to acknowledge", () =>
    Effect.gen(function*() {
      const path = join(yield* tempDir, "cloud.json")
      const first = yield* CloudSeen.make(path, "ws://old:8787/home")
      yield* first.linked
      expect((yield* first.previous)._tag).toBe("None")
      const moved = yield* CloudSeen.make(path, "wss://cloud.example.com/home")
      yield* moved.linked
      expect(yield* moved.previous).toMatchObject({ value: "http://old:8787" })
      yield* moved.acknowledge
      expect((yield* moved.previous)._tag).toBe("None")
    }).pipe(Effect.provide(NodeFileSystem.layer)))
})

describe("what the console asks the domain for", () => {
  it("its routes and the health, nothing else", () => {
    expect(isConsolePath("/console-api/devices")).toBe(true)
    expect(isConsolePath("/console-api/journal?limit=5")).toBe(true)
    expect(isConsolePath("/api/health")).toBe(true)
    expect(isConsolePath("/api/activities")).toBe(false)
    expect(isConsolePath("/console-api")).toBe(false)
    expect(isConsolePath("/console-api/../api/activities")).toBe(false)
    expect(isConsolePath("/home")).toBe(false)
  })
})

describe("the Trackers page", () => {
  const indexers = [
    { name: "C411", definitionName: "c411", enable: true, privacy: "private" },
    { name: "t411", definitionName: "t411", enable: true, privacy: "private" }
  ]
  const profile = { transfer: { uploaded: { total: 300 }, downloaded: { total: 200 } } }

  it.effect("lists Prowlarr's private indexers, saves a key and says the ratio it reads with it", () => {
    const { layer, trackerRequests } = consoleServer({
      password: "pw",
      indexers,
      trackerSites: (incoming) =>
        incoming.headers["authorization"] === "Bearer good" ? { json: profile } : { status: 403, json: {} }
    })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      expect((yield* request("GET", "/home-api/trackers")).status).toBe(401)
      expect((yield* request("GET", "/home-api/trackers", { cookie })).json).toEqual({
        prowlarr: true,
        trackers: [
          expect.objectContaining({ name: "C411", tracker: "c411", followed: false }),
          { name: "t411", enabled: true, followed: false }
        ]
      })
      const refused = yield* request("PUT", "/home-api/trackers/c411", { cookie, body: { secret: "bad" } })
      expect(refused.json).toEqual({ outcome: "refused", message: "Key refused (HTTP 403)" })
      const saved = yield* request("PUT", "/home-api/trackers/c411", { cookie, body: { secret: "good" } })
      expect(saved.json).toEqual({ outcome: "ok", message: "Ratio 1.50", ratio: 1.5 })
      expect((yield* request("POST", "/home-api/trackers/c411/check", { cookie })).json).toMatchObject({
        outcome: "ok"
      })
      const listed = (yield* request("GET", "/home-api/trackers", { cookie })).json
      expect(listed.trackers[0]).toMatchObject({ tracker: "c411", followed: true })
      // The key never comes back.
      expect(JSON.stringify(listed)).not.toContain("good")
      expect((yield* request("DELETE", "/home-api/trackers/c411", { cookie })).status).toBe(204)
      expect((yield* request("GET", "/home-api/trackers", { cookie })).json.trackers[0].followed).toBe(false)
      expect(trackerRequests.every((seen) => seen.url.origin === "https://c411.org")).toBe(true)
    }).pipe(Effect.provide(layer))
  })

  it.effect("refuses a tracker Quai doesn't read, and an empty key", () => {
    const { layer } = consoleServer({ password: "pw", indexers })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      const unknown = yield* request("PUT", "/home-api/trackers/t411", { cookie, body: { secret: "key" } })
      expect(unknown.status).toBe(400)
      expect(unknown.json).toMatchObject({ _tag: "InvalidTracker", message: "Quai doesn't read t411" })
      const empty = yield* request("PUT", "/home-api/trackers/v3x", { cookie, body: { secret: " " } })
      expect(empty.status).toBe(400)
      expect((yield* request("DELETE", "/home-api/trackers/t411", { cookie })).status).toBe(400)
      expect((yield* request("POST", "/home-api/trackers/t411/check", { cookie })).status).toBe(400)
    }).pipe(Effect.provide(layer))
  })

  it.effect("says when Prowlarr's indexers can't be read", () => {
    const { layer } = consoleServer({ password: "pw" })
    return Effect.gen(function*() {
      const cookie = yield* signIn("pw")
      expect((yield* request("GET", "/home-api/trackers", { cookie })).json).toEqual({
        prowlarr: true,
        unread: "Prowlarr: unreachable",
        trackers: []
      })
    }).pipe(Effect.provide(layer))
  })
})
