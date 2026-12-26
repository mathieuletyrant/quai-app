import { NodeHttpServer } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol, isSaid } from "@quai/api"
import * as HomeId from "@quai/api/HomeId"
import { pairingHash } from "@quai/domain/home/Devices.ts"
import * as DeviceToken from "@quai/domain/home/DeviceToken.ts"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Apns, ApnsError, type ApnsRequest, type BroadcastRequest } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { ConfigProvider, Effect, Fiber, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { TestClock } from "effect/testing"
import { createPublicKey } from "node:crypto"
import { gzipSync } from "node:zlib"
import { maxChannelsPerHome } from "../../src/home/HomeChannels.ts"
import { HomeLinks, HomeRoute, pushLimit, Timing } from "../../src/home/HomeLinks.ts"
import { Homes, HomesRoute, neverAPage } from "../../src/home/Homes.ts"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { settle } from "../fakeHome.ts"
import { type AppAnswer, linkedHomeKey, type LinkedHomeOptions, makeLinkedHome, otherHomeKey } from "./linkedHome.ts"

/**
 * The pushes the Cloud sent to APNs: a token starting with "dead" is gone for good. Channels open
 * as `ch-1`, `ch-2`…; a broadcast or a close on one not open is refused, the channel gone.
 */
const pushes: Array<ApnsRequest> = []
const broadcasts: Array<BroadcastRequest> = []
const channels = new Set<string>()
const apnsSettings = { configured: true, keyId: "KEY123", teamId: "TEAM456", topic: "com.mathieuletyrant.quai" }
const channelGone = new ApnsError({ status: 400, reason: "ChannelNotRegistered", tokenGone: true })
const FakeApns = Layer.sync(Apns, (): Apns["Service"] => {
  pushes.length = 0
  broadcasts.length = 0
  channels.clear()
  return {
    configured: Effect.succeed(true),
    settings: apnsSettings,
    send: (request) =>
      Effect.suspend(() => {
        pushes.push(request)
        return request.deviceToken.startsWith("dead")
          ? Effect.fail(new ApnsError({ status: 410, reason: "Unregistered", tokenGone: true }))
          : Effect.void
      }),
    broadcast: (request) =>
      Effect.suspend(() => {
        broadcasts.push(request)
        return channels.has(request.channelId) ? Effect.void : Effect.fail(channelGone)
      }),
    openChannel: () =>
      Effect.sync(() => {
        const channelId = `ch-${channels.size + 1}`
        channels.add(channelId)
        return channelId
      }),
    closeChannel: (_environment, channelId) =>
      Effect.suspend(() => channels.delete(channelId) ? Effect.void : Effect.fail(channelGone))
  }
})

const accessHeader = { name: "CF-Access-Client-Id", value: Redacted.make("abc.access") }
const publicUrl = "https://cloud.example.com"

/** main.ts's composition, with an APNs that records and a public address. */
const cloudWith = (apns: Layer.Layer<Apns>) =>
  HttpRouter.serve(Layer.mergeAll(HomeRoute, HomesRoute), { disableLogger: true }).pipe(
    Layer.provideMerge(Homes.layer),
    Layer.provideMerge(HomeLinks.layer),
    Layer.provideMerge(Layer.mergeAll(
      apns,
      Layer.succeed(PublicAccess, PublicAccess.make(Option.some(publicUrl), [accessHeader])),
      Layer.succeed(ServerInfo, { version: "test", startedAt: 0 })
    )),
    Layer.provideMerge(NodeHttpServer.layerTest)
  )
const Cloud = cloudWith(FakeApns)
const defaultHomeId = HomeId.homeId(
  createPublicKey(linkedHomeKey).export({ format: "der", type: "spki" }).toString("base64")
)
const pinnedCloud = Cloud.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { QUAI_HOME_ID: defaultHomeId } })))
)

/** A fake Quai Home, connected: its routes answer `answerApp`. */
const homeRunningQuai = (options: LinkedHomeOptions = {}) =>
  Effect.gen(function*() {
    const home = yield* makeLinkedHome(options)
    yield* home.connect
    return home
  })

const echo = (request: HomeProtocol.AppRequest): AppAnswer => ({
  status: 200,
  body: JSON.stringify({ method: request.method, path: request.path, headers: request.headers, body: request.body })
})

const request = (
  method: "GET" | "POST" | "DELETE",
  path: string,
  options: {
    readonly token?: string
    readonly body?: unknown
    readonly headers?: Readonly<Record<string, string>>
  } = {}
) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    let req = HttpClientRequest.make(method)(path)
    if (options.token !== undefined) req = HttpClientRequest.bearerToken(req, options.token)
    if (options.headers !== undefined) req = HttpClientRequest.setHeaders(req, options.headers)
    if (options.body !== undefined) req = HttpClientRequest.bodyJsonUnsafe(req, options.body)
    const response = yield* Effect.orDie(client.execute(req))
    const text = yield* Effect.orDie(response.text)
    return {
      status: response.status,
      text,
      contentType: response.headers["content-type"],
      encoding: response.headers["content-encoding"],
      sniffing: response.headers["x-content-type-options"],
      contentPolicy: response.headers["content-security-policy"]
    }
  })

const json = (text: string) => JSON.parse(text) as Record<string, any>

const welcomeOf = (home: { readonly received: ReadonlyArray<HomeProtocol.CloudMessage> }) =>
  home.received.find((message) => message._tag === "Welcome")

describe("a Quai Home", () => {
  it.effect("is welcomed with the push key's settings and the public access, and asked for nothing", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      expect(welcomeOf(home)).toEqual({
        _tag: "Welcome",
        homeId: home.homeId,
        version: "test",
        push: { ...apnsSettings, channels: true },
        publicAccess: { url: publicUrl, headers: [{ name: "CF-Access-Client-Id", value: "abc.access" }] }
      })
      yield* TestClock.adjust("5 seconds")
      // No document, no call, no watch, no journal: the home keeps them to itself.
      expect(home.received.map((message) => message._tag)).toEqual(["Challenge", "Welcome"])
      expect(yield* (yield* HomeLinks).homeIds).toEqual([home.homeId])
    }).pipe(Effect.provide(Cloud)))
})

describe("the app relay", () => {
  it.effect("passes the app's request to the home its token names, and answers what the home answered", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: echo })
      const other = yield* homeRunningQuai({
        answerApp: () => ({ status: 200, body: "\"other\"" }),
        privateKey: otherHomeKey()
      })
      const token = DeviceToken.make(home.homeId)
      const answer = yield* request("POST", "/api/requests/12/approve?season=2", {
        token,
        body: { note: "ok" },
        headers: {
          "accept-language": "fr-FR",
          "accept-encoding": "gzip, deflate",
          "x-forwarded-for": "203.0.113.7",
          cookie: "session=1",
          "x-quai-time": "1795780000000",
          "x-quai-nonce": "n-1",
          "x-quai-signature": "c2lnbmVk"
        }
      })
      expect(answer.status).toBe(200)
      expect(answer.contentType).toBe("application/json")
      expect(json(answer.text)).toEqual({
        method: "POST",
        path: "/api/requests/12/approve?season=2",
        // The token, the body's type, the language, whether it takes a compressed answer and the
        // request's signature: nothing else of the app's request reaches the home.
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "accept-language": "fr-FR",
          "accept-encoding": "gzip, deflate",
          "x-quai-time": "1795780000000",
          "x-quai-nonce": "n-1",
          "x-quai-signature": "c2lnbmVk"
        },
        body: "{\"note\":\"ok\"}"
      })
      expect(other.appRequests).toEqual([])
    }).pipe(Effect.provide(Cloud)))

  it.effect("answers the home's status and body as they came: a 204, an error, another content type", () =>
    Effect.gen(function*() {
      const answers: Record<string, AppAnswer> = {
        "/api/devices/me": { status: 204 },
        "/api/fixes/x": { status: 404, body: "{\"_tag\":\"NotFound\"}" },
        "/api/openapi.json": { status: 200, body: "openapi", contentType: "text/plain" }
      }
      const home = yield* homeRunningQuai({ answerApp: (asked) => answers[asked.path] ?? { status: 500 } })
      const token = DeviceToken.make(home.homeId)
      expect(yield* request("DELETE", "/api/devices/me", { token })).toMatchObject({ status: 204, text: "" })
      expect(yield* request("GET", "/api/fixes/x", { token })).toMatchObject({
        status: 404,
        text: "{\"_tag\":\"NotFound\"}"
      })
      expect(yield* request("GET", "/api/openapi.json", { token })).toMatchObject({
        status: 200,
        text: "openapi",
        contentType: "text/plain"
      })
    }).pipe(Effect.provide(Cloud)))

  it.effect("passes on a body the home compressed as it is, said gzip; any other as it reads", () =>
    Effect.gen(function*() {
      const library = JSON.stringify({ items: Array.from({ length: 200 }, (_, id) => ({ id: `movie:${id}` })) })
      const answers: Record<string, AppAnswer> = {
        "/api/library": { status: 200, body: gzipSync(library).toString("base64"), encoding: "gzip" },
        "/api/health": { status: 200, body: "{\"status\":\"ok\"}" }
      }
      const home = yield* homeRunningQuai({ answerApp: (asked) => answers[asked.path] ?? { status: 500 } })
      const token = DeviceToken.make(home.homeId)
      // The test's client reads a gzip body as the app does: what it reads is the library.
      expect(yield* request("GET", "/api/library", { token })).toEqual({
        status: 200,
        text: library,
        contentType: "application/json",
        encoding: "gzip",
        sniffing: neverAPage["x-content-type-options"],
        contentPolicy: neverAPage["content-security-policy"]
      })
      expect(yield* request("GET", "/api/health", { token })).toMatchObject({
        status: 200,
        text: "{\"status\":\"ok\"}",
        encoding: undefined
      })
    }).pipe(Effect.provide(Cloud)))

  it.effect("relays the API's routes only: the console's never leave the home", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: echo })
      const token = DeviceToken.make(home.homeId)
      expect((yield* request("GET", "/console-api/devices", { token })).status).toBe(404)
      expect((yield* request("GET", "/api/../console-api/devices", { token })).status).toBe(404)
      for (
        const path of [
          "/api/%2e%2e//console-api/devices",
          "/api/%2e%2e/%63onsole-api/devices",
          "/api/%2e%2e/console%2dapi/devices",
          "/api/%2e%2e/CONSOLE-API/devices",
          "/api/%252e%252e/console%252dapi/devices"
        ]
      ) {
        expect((yield* request("GET", path, { token })).status, path).toBe(404)
        expect((yield* request("GET", path)).status, path).toBe(404)
      }
      expect(home.appRequests).toEqual([])
    }).pipe(Effect.provide(Cloud)))

  it.effect("is 503, as the API says a home is offline, when the home is gone or doesn't answer in time", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: () => "silent" })
      const token = DeviceToken.make(home.homeId)
      const waiting = yield* Effect.forkChild(request("GET", "/api/library", { token }))
      yield* settle
      yield* TestClock.adjust(`${HomeProtocol.appRequestTimeoutSeconds} seconds`)
      const late = yield* Fiber.join(waiting)
      expect(late.status).toBe(503)
      expect(json(late.text)).toEqual({ _tag: "HomeOffline", message: "Quai Home: Quai Home didn't answer in time" })

      const dropped = yield* Effect.forkChild(request("GET", "/api/library", { token }))
      yield* settle
      yield* home.disconnect
      expect(json((yield* Fiber.join(dropped)).text)).toEqual({
        _tag: "HomeOffline",
        message: "Quai Home is not connected"
      })
      // Gone: nothing to relay to, the Cloud's own answer for a home that isn't there.
      expect((yield* request("GET", "/api/library", { token })).status).toBe(503)
    }).pipe(Effect.provide(Cloud)))

  it.effect("tells the app to update its Quai Home while the Cloud refuses it for its protocol, until it links", () =>
    Effect.gen(function*() {
      const old = yield* makeLinkedHome({ protocol: HomeProtocol.minProtocolVersion - 1, homeVersion: "2.3.1" })
      yield* old.open
      const token = DeviceToken.make(old.homeId)
      const refused = yield* request("GET", "/api/library", { token })
      expect(refused.status).toBe(503)
      expect(json(refused.text)).toEqual({
        _tag: "UpdateRequired",
        message: "This home's Quai Home 2.3.1 is too old for Quai Cloud test: update Quai Home on your server.",
        outdated: "quaiHome"
      })
      // Another home isn't told so: its own is only offline.
      const other = yield* request("GET", "/api/library", { token: DeviceToken.make("b".repeat(32)) })
      expect(json(other.text)).toMatchObject({ _tag: "HomeOffline" })

      const updated = yield* homeRunningQuai({ privateKey: old.privateKey, answerApp: echo })
      expect(json((yield* request("GET", "/api/library", { token })).text)).toMatchObject({ path: "/api/library" })
      yield* updated.disconnect
      expect(json((yield* request("GET", "/api/library", { token })).text)).toMatchObject({ _tag: "HomeOffline" })
    }).pipe(Effect.provide(Cloud)))

  it.effect("tells the app Quai Cloud is the one to update when its Quai Home is newer", () =>
    Effect.gen(function*() {
      const ahead = yield* makeLinkedHome({ protocol: HomeProtocol.protocolVersion + 1, homeVersion: "9.0.0" })
      yield* ahead.open
      const answer = yield* request("GET", "/api/alerts", { token: DeviceToken.make(ahead.homeId) })
      expect(json(answer.text)).toEqual({
        _tag: "UpdateRequired",
        message: "Quai Cloud test is too old for this home's Quai Home 9.0.0: update Quai Cloud.",
        outdated: "quaiCloud"
      })
    }).pipe(Effect.provide(Cloud)))

  it.effect("tells the app to update in its language: French when it asks for it, English otherwise, never both", () =>
    Effect.gen(function*() {
      const old = yield* makeLinkedHome({ protocol: HomeProtocol.minProtocolVersion - 1, homeVersion: "2.3.1" })
      yield* old.open
      const token = DeviceToken.make(old.homeId)
      const asking = (acceptLanguage?: string) =>
        request("GET", "/api/library", {
          token,
          ...(acceptLanguage === undefined ? {} : { headers: { "accept-language": acceptLanguage } })
        })
      const french = yield* asking("fr-FR,fr;q=0.9,en;q=0.8")
      expect(french.status).toBe(503)
      expect(json(french.text)).toStrictEqual({
        _tag: "UpdateRequired",
        message:
          "Le Quai Home 2.3.1 de cette maison est trop ancien pour Quai Cloud test\u00a0: mettez à jour Quai Home sur votre serveur.",
        outdated: "quaiHome"
      })
      const english = "This home's Quai Home 2.3.1 is too old for Quai Cloud test: update Quai Home on your server."
      // An app from before names no language; one in a language Quai isn't in reads English too.
      for (const acceptLanguage of [undefined, "en-GB", "es-ES"]) {
        const answer = yield* asking(acceptLanguage)
        expect(json(answer.text).message).toBe(english)
        expect(isSaid(answer.text)).toBe(false)
      }
      expect(isSaid(french.text)).toBe(false)
    }).pipe(Effect.provide(Cloud)))

  it.effect("tells the app in French that Quai Cloud is the one to update", () =>
    Effect.gen(function*() {
      const ahead = yield* makeLinkedHome({ protocol: HomeProtocol.protocolVersion + 1, homeVersion: "9.0.0" })
      yield* ahead.open
      const answer = yield* request("GET", "/api/alerts", {
        token: DeviceToken.make(ahead.homeId),
        headers: { "accept-language": "fr" }
      })
      expect(json(answer.text)).toStrictEqual({
        _tag: "UpdateRequired",
        message:
          "Quai Cloud test est trop ancien pour le Quai Home 9.0.0 de cette maison\u00a0: mettez à jour Quai Cloud.",
        outdated: "quaiCloud"
      })
    }).pipe(Effect.provide(Cloud)))

  it.effect("says a home is offline, or didn't answer in time, in the app's language, never both", () =>
    Effect.gen(function*() {
      const french = { "accept-language": "fr-FR" }
      const gone = yield* request("GET", "/api/library", { token: DeviceToken.make("a".repeat(32)), headers: french })
      expect(json(gone.text)).toStrictEqual({ _tag: "HomeOffline", message: "Quai Home n'est pas connecté" })
      // No token, no home named: the same answer.
      const unnamed = yield* request("GET", "/api/library", { headers: french })
      expect(json(unnamed.text)).toStrictEqual({ _tag: "HomeOffline", message: "Quai Home n'est pas connecté" })

      const home = yield* homeRunningQuai({ answerApp: () => "silent" })
      const token = DeviceToken.make(home.homeId)
      const waiting = yield* Effect.forkChild(request("GET", "/api/library", { token, headers: french }))
      const waitingInEnglish = yield* Effect.forkChild(request("GET", "/api/library", { token }))
      yield* settle
      yield* TestClock.adjust(`${HomeProtocol.appRequestTimeoutSeconds} seconds`)
      const late = yield* Fiber.join(waiting)
      expect(json(late.text)).toStrictEqual({
        _tag: "HomeOffline",
        message: "Quai Home\u00a0: Quai Home n'a pas répondu à temps"
      })
      const lateInEnglish = yield* Fiber.join(waitingInEnglish)
      expect(json(lateInEnglish.text).message).toBe("Quai Home: Quai Home didn't answer in time")

      const dropped = yield* Effect.forkChild(request("GET", "/api/library", { token, headers: french }))
      yield* settle
      yield* home.disconnect
      const cut = yield* Fiber.join(dropped)
      expect(json(cut.text)).toStrictEqual({ _tag: "HomeOffline", message: "Quai Home n'est pas connecté" })
      for (const answer of [gone, unnamed, late, lateInEnglish, cut]) expect(isSaid(answer.text)).toBe(false)
    }).pipe(Effect.provide(Cloud)))

  it.effect("the Cloud's own health needs no home", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: echo })
      const health = yield* request("GET", "/api/health")
      expect(json(health.text)).toMatchObject({ status: "ok", version: "test" })
      expect(home.appRequests).toEqual([])
    }).pipe(Effect.provide(Cloud)))

  it.effect("with no home connected: the Cloud's health answers, the API is offline, the rest isn't here", () =>
    Effect.gen(function*() {
      expect(json((yield* request("GET", "/api/health")).text)).toMatchObject({ status: "ok", version: "test" })
      const library = yield* request("GET", "/api/library", { token: DeviceToken.make("a".repeat(32)) })
      expect(library.status).toBe(503)
      expect(json(library.text)).toEqual({ _tag: "HomeOffline", message: "Quai Home is not connected" })
      expect((yield* request("GET", "/api/library")).status).toBe(503)
      expect((yield* request("GET", "/console-api/devices")).status).toBe(404)
      expect((yield* request("GET", "/home-api/home")).status).toBe(404)
    }).pipe(Effect.provide(Cloud)))

  it.effect("a Quai Home at protocol 13 is relayed too; what it still says of its services is left", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ protocol: 13, answerApp: echo })
      yield* home.sendRaw({ _tag: "ServicesChanged", services: ["radarr"] })
      const answer = yield* request("GET", "/api/library", { token: DeviceToken.make(home.homeId) })
      expect(json(answer.text)).toMatchObject({ method: "GET", path: "/api/library" })
      expect(home.state.closed).toBe(false)
    }).pipe(Effect.provide(Cloud)))

  it.effect("a legacy token isn't relayed to an arbitrary home just because it's the only one connected", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: () => ({ status: 200, body: "\"mine\"" }) })
      expect((yield* request("GET", "/api/library", { token: "an-old-secret" })).status).toBe(503)
      expect(home.appRequests).toEqual([])
    }).pipe(Effect.provide(Cloud)))

  it.effect("a request that names no home isn't relayed to the only home connected", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: () => ({ status: 200, body: "\"mine\"" }) })
      expect((yield* request("GET", "/api/library")).status).toBe(503)
      expect((yield* request("POST", "/api/devices", { body: { name: "no code" } })).status).toBe(503)
      expect((yield* request("POST", "/api/devices", { body: { code: 12345678 } })).status).toBe(503)
      expect(home.appRequests).toEqual([])
    }).pipe(Effect.provide(Cloud)))

  it.effect("what a home answers is never a page of the Cloud's: no script of it runs at the Cloud's address", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({
        answerApp: (asked) =>
          asked.path === "/api/library"
            ? { status: 200, contentType: "text/html", body: "<script>alert(1)</script>" }
            : { status: 204 }
      })
      const token = DeviceToken.make(home.homeId)
      // An answer with no body carries them too.
      expect(yield* request("DELETE", "/api/devices/me", { token })).toMatchObject({
        status: 204,
        sniffing: "nosniff",
        contentPolicy: "default-src 'none'; sandbox"
      })
      const answer = yield* request("GET", "/api/library", { token })
      expect(answer.text).toBe("<script>alert(1)</script>")
      expect(answer.contentType).toBe("text/html")
      expect(answer.sniffing).toBe("nosniff")
      expect(answer.contentPolicy).toBe("default-src 'none'; sandbox")
    }).pipe(Effect.provide(Cloud)))

  it.effect("a legacy token goes to the one home QUAI_HOME_ID explicitly pins", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({ answerApp: () => ({ status: 200, body: "\"mine\"" }) })
      expect((yield* request("GET", "/api/library", { token: "an-old-secret" })).text).toBe("\"mine\"")
      const other = yield* makeLinkedHome({
        answerApp: () => ({ status: 200, body: "\"other\"" }),
        privateKey: otherHomeKey()
      })
      yield* other.open
      expect(other.state.refused).not.toBeNull()
      expect((yield* request("GET", "/api/library", { token: "an-old-secret" })).text).toBe("\"mine\"")
      expect(home.appRequests).toHaveLength(2)
    }).pipe(Effect.provide(pinnedCloud)))
})

describe("a pairing, relayed", () => {
  const pairing = (code: string) =>
    request("POST", "/api/devices", { body: { code, name: "iPhone", apnsEnvironment: "production" } })

  it.effect("goes to the home that said the code is one of its open ones, however it is typed", () =>
    Effect.gen(function*() {
      const paired = (name: string) => () => ({ status: 200, body: JSON.stringify({ home: name }) })
      const first = yield* homeRunningQuai({ answerApp: paired("first") })
      const second = yield* homeRunningQuai({
        answerApp: paired("second"),
        privateKey: otherHomeKey()
      })
      yield* first.pairingCodes([pairingHash("AAAA1111")])
      yield* second.pairingCodes([pairingHash("BBBB2222"), pairingHash("CCCC3333")])
      expect(json((yield* pairing(" bbbb2222 ")).text)).toEqual({ home: "second" })
      expect(json((yield* pairing("AAAA1111")).text)).toEqual({ home: "first" })
      // The list replaces the one before: a code spent is no longer relayed to another home.
      yield* second.pairingCodes([pairingHash("CCCC3333")])
      expect(yield* (yield* HomeLinks).pairingHome("BBBB2222")).toEqual(Option.none())
      expect((yield* pairing("BBBB2222")).status).toBe(503)
      expect(first.appRequests.length + second.appRequests.length).toBe(2)
    }).pipe(Effect.provide(Cloud)))

  it.effect("a code no home announced isn't relayed; a home gone forgets its codes", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai({
        answerApp: () => ({ status: 401, body: "{\"_tag\":\"InvalidPairingCode\"}" })
      })
      expect((yield* pairing("ZZZZ9999")).status).toBe(503)
      expect(home.appRequests).toEqual([])
      yield* home.pairingCodes([pairingHash("AAAA1111")])
      yield* home.disconnect
      expect(yield* (yield* HomeLinks).pairingHome("AAAA1111")).toEqual(Option.none())
      expect((yield* pairing("AAAA1111")).status).toBe(503)
    }).pipe(Effect.provide(Cloud)))

  it.effect("a code no home announced isn't relayed to either of two homes linked", () =>
    Effect.gen(function*() {
      const refuses = () => ({ status: 401, body: "{\"_tag\":\"InvalidPairingCode\"}" })
      const first = yield* homeRunningQuai({ answerApp: refuses })
      const second = yield* homeRunningQuai({ answerApp: refuses, privateKey: otherHomeKey() })
      const answer = yield* pairing("ZZZZ9999")
      expect(answer.status).toBe(503)
      expect(first.appRequests.length + second.appRequests.length).toBe(0)
    }).pipe(Effect.provide(Cloud)))

  it.effect("remembers at most the protocol's count of codes for a home", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      const codes = Array.from({ length: HomeProtocol.maxPairingCodes + 1 }, (_, index) => `CODE${index}`)
      yield* home.pairingCodes(codes.map(pairingHash))
      const links = yield* HomeLinks
      expect(yield* links.pairingHome(codes[0]!)).toEqual(Option.some(home.homeId))
      expect(yield* links.pairingHome(codes.at(-1)!)).toEqual(Option.none())
    }).pipe(Effect.provide(Cloud)))
})

describe("a push request", () => {
  const push = (id: string, deviceToken = "token-1") =>
    ({
      id,
      environment: "production",
      deviceToken,
      priority: 10,
      body: { aps: { timestamp: 1, event: "update", "content-state": {} } }
    }) as const

  it.effect("is sent to APNs with the Cloud's key, as the home built it", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      const answer = yield* home.push({ ...push("p1"), pushType: "alert", priority: 5 })
      expect(answer).toEqual(Option.some({ _tag: "PushResponse", id: "p1" }))
      const { id: _, ...sent } = { ...push("p1"), pushType: "alert", priority: 5 }
      expect(pushes).toEqual([sent])
    }).pipe(Effect.provide(Cloud)))

  it.effect("tells the home what APNs refused, and when a token is gone for good", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      expect(yield* home.push(push("p1", "dead-token"))).toEqual(
        Option.some({ _tag: "PushResponse", id: "p1", error: { status: 410, reason: "Unregistered", tokenGone: true } })
      )
    }).pipe(Effect.provide(Cloud)))

  it.effect("is refused past the limit of a minute, and taken again once the minute has passed", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      for (let count = 0; count < pushLimit; count++) {
        expect(Option.getOrThrow(yield* home.push(push(`p${count}`))).error).toBeUndefined()
      }
      const over = Option.getOrThrow(yield* home.push(push("over")))
      expect(over.error).toEqual({ status: null, reason: "too many pushes: try again in a minute", tokenGone: false })
      expect(pushes).toHaveLength(pushLimit)
      // Another home's pushes are counted apart.
      const other = yield* homeRunningQuai({ privateKey: otherHomeKey() })
      expect(Option.getOrThrow(yield* other.push(push("o1"))).error).toBeUndefined()
      yield* TestClock.adjust(Timing.pushWindowMs)
      expect(Option.getOrThrow(yield* home.push(push("again"))).error).toBeUndefined()
    }).pipe(Effect.provide(Cloud)))

  it.effect("is still refused past the limit after the home reconnected", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      for (let count = 0; count < pushLimit; count++) {
        expect(Option.getOrThrow(yield* home.push(push(`p${count}`))).error).toBeUndefined()
      }
      yield* home.disconnect
      yield* home.connect
      const over = Option.getOrThrow(yield* home.push(push("over")))
      expect(over.error).toEqual({ status: null, reason: "too many pushes: try again in a minute", tokenGone: false })
      expect(pushes).toHaveLength(pushLimit)
      const { linked } = yield* (yield* HomeLinks).status
      expect(linked).toMatchObject([{ homeId: home.homeId, pushesLastMinute: pushLimit }])
    }).pipe(Effect.provide(Cloud)))

  it.effect("opens a channel, broadcasts on it and closes it, and tells the home when it's gone", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      expect(welcomeOf(home)).toMatchObject({ push: { channels: true } })
      expect(yield* home.ask(HomeProtocol.OpenChannel.make({ id: "o1", environment: "production" }))).toEqual(
        Option.some({ _tag: "PushResponse", id: "o1", channelId: "ch-1" })
      )

      const update = { aps: { timestamp: 1, event: "update", "content-state": {} } }
      const broadcast = (id: string) =>
        HomeProtocol.BroadcastRequest.make({
          id,
          environment: "production",
          channelId: "ch-1",
          priority: 10,
          body: update
        })
      expect(yield* home.ask(broadcast("b1"))).toEqual(Option.some({ _tag: "PushResponse", id: "b1" }))
      expect(broadcasts).toEqual([{ environment: "production", channelId: "ch-1", priority: 10, body: update }])

      const close = HomeProtocol.CloseChannel.make({ id: "c1", environment: "production", channelId: "ch-1" })
      expect(yield* home.ask(close)).toEqual(Option.some({ _tag: "PushResponse", id: "c1" }))
      expect(Option.getOrThrow(yield* home.ask(broadcast("b2"))).error).toEqual({
        status: 400,
        reason: "ChannelNotRegistered",
        tokenGone: true
      })
    }).pipe(Effect.provide(Cloud)))

  it.effect("opens at most 32 channels for a home, counted across its reconnections", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      const open = (id: string) => home.ask(HomeProtocol.OpenChannel.make({ id, environment: "production" }))
      for (let count = 0; count < maxChannelsPerHome; count++) {
        expect(Option.getOrThrow(yield* open(`o${count}`)).channelId).toBeDefined()
      }
      yield* home.disconnect
      yield* home.connect
      expect(Option.getOrThrow(yield* open("over")).error).toEqual({
        status: null,
        reason: "too many channels open: at most 32 per home",
        tokenGone: false
      })
      // One closed makes room for one more; another home has its own.
      yield* home.ask(HomeProtocol.CloseChannel.make({ id: "c1", environment: "production", channelId: "ch-1" }))
      expect(Option.getOrThrow(yield* open("again")).channelId).toBeDefined()
      const other = yield* homeRunningQuai({ privateKey: otherHomeKey() })
      expect(
        Option.getOrThrow(yield* other.ask(HomeProtocol.OpenChannel.make({ id: "o", environment: "production" })))
          .channelId
      ).toBeDefined()
    }).pipe(Effect.provide(Cloud)))

  it.effect("never broadcasts on, or closes, another home's channel: the home is told it's not its own", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      const other = yield* homeRunningQuai({ privateKey: otherHomeKey() })
      yield* home.ask(HomeProtocol.OpenChannel.make({ id: "o1", environment: "production" }))
      const notYours = { status: null, reason: "not a channel of this home", tokenGone: true }
      const body = { aps: { timestamp: 1, event: "end", "content-state": {} } }
      expect(
        Option.getOrThrow(
          yield* other.ask(
            HomeProtocol.BroadcastRequest.make({
              id: "b",
              environment: "production",
              channelId: "ch-1",
              priority: 10,
              body
            })
          )
        ).error
      ).toEqual(notYours)
      expect(
        Option.getOrThrow(
          yield* other.ask(
            HomeProtocol.CloseChannel.make({ id: "c", environment: "production", channelId: "ch-1" })
          )
        ).error
      ).toEqual(notYours)
      expect(broadcasts).toEqual([])
      expect(channels.has("ch-1")).toBe(true)
    }).pipe(Effect.provide(Cloud)))

  it.effect("closes the channels of a home gone 12 hours", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      yield* home.ask(HomeProtocol.OpenChannel.make({ id: "o1", environment: "production" }))
      yield* home.disconnect
      yield* TestClock.adjust("11 hours")
      expect(channels.has("ch-1")).toBe(true)
      yield* TestClock.adjust("2 hours")
      expect(channels.has("ch-1")).toBe(false)
    }).pipe(Effect.provide(Cloud)))

  it.effect("is refused, in words, by a Cloud that has no APNs key: its Welcome said so", () =>
    Effect.gen(function*() {
      const home = yield* homeRunningQuai()
      expect(welcomeOf(home)).toMatchObject({ push: { configured: false, topic: "com.mathieuletyrant.quai" } })
      expect(Option.getOrThrow(yield* home.push(push("p1"))).error?.reason).toBe("this Quai Cloud has no APNs key")
    }).pipe(Effect.provide(cloudWith(Layer.effect(Apns, makeApns(null))))))
})
