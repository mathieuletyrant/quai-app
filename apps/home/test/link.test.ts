import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol, inLanguage } from "@quai/api"
import { Effect, Fiber, Layer, Option, Queue } from "effect"
import { Socket } from "effect/socket"
import { TestClock } from "effect/testing"
import { createPublicKey, randomBytes, verify } from "node:crypto"
import { join } from "node:path"
import { Calls } from "../src/Calls.ts"
import { CloudSeen } from "../src/CloudSeen.ts"
import { HomeKey } from "../src/HomeKey.ts"
import { HomeStore } from "../src/HomeStore.ts"
import { Journal } from "../src/Journal.ts"
import {
  Link,
  notLinkedMessage,
  oldCloudMessage,
  pushTimeoutMs,
  Reconnect,
  reconnectDelayMs,
  spreadDelayMs,
  unreachableAfterMs
} from "../src/Link.ts"
import { LocalHome, startingMessage } from "../src/LocalHome.ts"
import { ServiceSettings } from "../src/ServiceSettings.ts"
import { Watches } from "../src/Watches.ts"
import { configLayer, journalLayer, NodeFileSystem, noDocker, tempDir, trackerAccountsLayer } from "./config.ts"
import { close, cloud, type Connection, fakeSocket, noConnection, nothingSent, settle, welcomeOf } from "./fakeCloud.ts"

/** Answers every call with a 200 echoing its path. */
const inFrench = (text: string) => inLanguage(text, "fr")

const echoCalls = Layer.succeed(Calls, {
  run: (call) => Effect.succeed({ _tag: "Answered" as const, status: 200, body: call.path })
})

/** The real home key and store, in a temporary directory. */
const home = Layer.effect(HomeKey, Effect.flatMap(tempDir, (dir) => HomeKey.make(join(dir, "home.key")))).pipe(
  Layer.merge(Layer.effect(HomeStore, Effect.flatMap(tempDir, (dir) => HomeStore.make(join(dir, "home"))))),
  Layer.provide(NodeFileSystem.layer),
  Layer.merge(journalLayer)
)

/** What the Services page saves and the Cloud last linked to, in a temporary directory. */
const saved = Layer.mergeAll(
  Layer.effect(ServiceSettings, Effect.flatMap(tempDir, (dir) => ServiceSettings.make(join(dir, "services.json")))),
  Layer.effect(CloudSeen, Effect.flatMap(tempDir, (dir) => CloudSeen.make(join(dir, "cloud.json"), "ws://cloud/home")))
).pipe(Layer.provide([configLayer({ sonarr: null }), NodeFileSystem.layer]))

const withLink = <A, E>(
  test: (
    fake: Effect.Success<typeof fakeSocket>
  ) => Effect.Effect<A, E, Link | LocalHome | HomeKey | Journal | ServiceSettings>
) =>
  Effect.gen(function*() {
    const fake = yield* fakeSocket
    return yield* test(fake).pipe(
      Effect.provide(Link.layer.pipe(
        Layer.provide([
          configLayer({ sonarr: null }),
          Layer.succeed(Socket.Socket, fake.socket)
        ]),
        Layer.provideMerge(LocalHome.layer),
        Layer.provideMerge(noDocker),
        Layer.provide([
          configLayer({ sonarr: null }),
          Watches.layer.pipe(
            Layer.provideMerge(trackerAccountsLayer()),
            Layer.provideMerge(echoCalls)
          )
        ]),
        Layer.provideMerge(home),
        Layer.provideMerge(saved)
      ))
    )
  })

/** Opens a connection and gets through the handshake: the home then says its open pairing codes (none). */
const linked = (connections: Queue.Queue<Connection>, welcome: object = {}) =>
  Effect.gen(function*() {
    const connection = yield* Queue.take(connections)
    yield* Queue.take(connection.sent)
    yield* cloud(connection, welcomeOf((yield* HomeKey).homeId, welcome))
    yield* settle
    expect(yield* Queue.take(connection.sent)).toEqual({ _tag: "PairingCodes", hashes: [] })
    return connection
  })

const cloudKinds = (page: { readonly entries: ReadonlyArray<{ readonly source: string; readonly kind: string }> }) =>
  page.entries.filter((entry) => entry.source === "cloud").map((entry) => entry.kind)

/** Stands for the home's routes: records what was asked, answers the contract's file as text, 204 for the rest. */
const routes = (asked: Array<unknown>, request: { readonly path: string }) => {
  asked.push(request)
  return request.path === "/api/openapi.json"
    ? { status: 200, body: "openapi", contentType: "text/plain" }
    : { status: 204, body: "" }
}

const push = {
  environment: "production",
  deviceToken: "token-1",
  priority: 10,
  body: { aps: { event: "update" } }
} as const

describe("link", () => {
  it.effect("says Hello with its protocol and public key, proves the key, and is linked on Welcome", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const key = yield* HomeKey
        const connection = yield* Queue.take(connections)
        expect(yield* Queue.take(connection.sent)).toEqual({
          _tag: "Hello",
          protocol: HomeProtocol.protocolVersion,
          homeVersion: "dev",
          publicKey: key.publicKey
        })
        const nonce = randomBytes(32).toString("base64")
        yield* cloud(connection, { _tag: "Challenge", nonce })
        const proof = yield* Queue.take(connection.sent)
        expect(proof._tag).toBe("Proof")
        const publicKey = createPublicKey({ key: Buffer.from(key.publicKey, "base64"), format: "der", type: "spki" })
        expect(
          verify(
            null,
            Buffer.from(HomeProtocol.challengePayload(nonce)),
            publicKey,
            Buffer.from(proof.signature, "base64")
          )
        ).toBe(true)

        const link = yield* Link
        expect(yield* link.linked).toBe(false)
        yield* cloud(connection, welcomeOf(key.homeId))
        yield* settle
        expect(yield* link.linked).toBe(true)
      })
    ))

  it.effect("answers the app's requests the Cloud relays with the home's routes, and ignores what it can't read", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const asked: Array<unknown> = []
        yield* link.answerApp((request) => Effect.succeed(routes(asked, request)))
        const connection = yield* linked(connections)
        yield* cloud(connection, "not json")
        yield* cloud(connection, { _tag: "Unknown" })
        yield* cloud(connection, {
          _tag: "AppRequest",
          id: "a1",
          method: "DELETE",
          path: "/api/devices/me?x=1",
          headers: { authorization: "Bearer t" }
        })
        expect(yield* Queue.take(connection.sent)).toEqual({ _tag: "AppResponse", id: "a1", status: 204, body: "" })
        yield* cloud(connection, {
          _tag: "AppRequest",
          id: "a2",
          method: "GET",
          path: "/api/openapi.json",
          headers: {}
        })
        expect(yield* Queue.take(connection.sent)).toEqual({
          _tag: "AppResponse",
          id: "a2",
          status: 200,
          contentType: "text/plain",
          body: "openapi"
        })
        expect(asked).toEqual([
          { method: "DELETE", path: "/api/devices/me?x=1", headers: { authorization: "Bearer t" } },
          { method: "GET", path: "/api/openapi.json", headers: {} }
        ])
      })
    ))

  it.effect("answers 500 in place of an answer too large for the home link, and stays linked", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        yield* link.answerApp((request) =>
          Effect.succeed({
            status: 200,
            body: "x".repeat(Number(new URLSearchParams(request.path.split("?")[1]).get("bytes")))
          })
        )
        const connection = yield* linked(connections)
        const ask = (id: string, bytes: number) =>
          Effect.andThen(
            cloud(connection, {
              _tag: "AppRequest",
              id,
              method: "GET",
              path: `/api/library?bytes=${bytes}`,
              headers: {}
            }),
            Queue.take(connection.sent)
          )
        const envelope = Buffer.byteLength(
          JSON.stringify(HomeProtocol.AppResponse.make({ id: "a1", status: 200, body: "" }))
        )
        const fits = HomeProtocol.maxMessageBytes - envelope
        expect((yield* ask("a1", fits)).body).toHaveLength(fits)
        expect(yield* ask("a2", fits + 1)).toEqual({ _tag: "AppResponse", id: "a2", status: 500, body: "" })
        expect((yield* ask("a3", 2)).body).toBe("xx")
      })
    ))

  it.effect("answers only the API's routes to the Cloud: never the console's, and 503 until its routes are up", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const connection = yield* linked(connections)
        const ask = (id: string, path: string) =>
          Effect.andThen(
            cloud(connection, { _tag: "AppRequest", id, method: "GET", path, headers: {} }),
            Queue.take(connection.sent)
          )
        expect(yield* ask("a1", "/api/library")).toEqual({
          _tag: "AppResponse",
          id: "a1",
          status: 503,
          body: JSON.stringify({ _tag: "HomeOffline", message: startingMessage })
        })
        let answered = 0
        const answer = Effect.sync(() => (answered++, { status: 200, body: "{}" }))
        yield* link.answerApp(() => answer)
        expect((yield* ask("a2", "/console-api/devices")).status).toBe(404)
        expect((yield* ask("a3", "/api/../console-api/devices")).status).toBe(404)
        expect(answered).toBe(0)
        expect((yield* ask("a4", "/api/library")).status).toBe(200)
      })
    ))

  it.effect("has the Cloud send a push, and reads what APNs answered", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const connection = yield* linked(connections)
        const sent = yield* Effect.forkChild(Effect.exit(link.push({ ...push, pushType: "alert" })))
        const asked = yield* Queue.take(connection.sent)
        expect(asked).toEqual({ _tag: "PushRequest", id: asked.id, ...push, pushType: "alert" })
        yield* cloud(connection, { _tag: "PushResponse", id: asked.id })
        expect((yield* Fiber.join(sent))._tag).toBe("Success")

        const gone = yield* Effect.forkChild(Effect.flip(link.push(push)))
        const second = yield* Queue.take(connection.sent)
        expect(second.id).not.toBe(asked.id)
        yield* cloud(connection, {
          _tag: "PushResponse",
          id: second.id,
          error: { status: 410, reason: "Unregistered", tokenGone: true }
        })
        expect(yield* Fiber.join(gone)).toMatchObject({ status: 410, reason: "Unregistered", tokenGone: true })
        // An answer to a push nobody waits for is left alone: the link stays up.
        yield* cloud(connection, { _tag: "PushResponse", id: "unknown" })
        yield* settle
        expect(yield* link.linked).toBe(true)
      })
    ))

  it.effect("has the Cloud open a channel, broadcast on it and close it", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const connection = yield* linked(connections, { push: { configured: true, topic: "t", channels: true } })

        const opening = yield* Effect.forkChild(link.openChannel("production"))
        const open = yield* Queue.take(connection.sent)
        expect(open).toEqual({ _tag: "OpenChannel", id: open.id, environment: "production" })
        yield* cloud(connection, { _tag: "PushResponse", id: open.id, channelId: "ch-1" })
        expect(yield* Fiber.join(opening)).toBe("ch-1")

        const update = { environment: "production", channelId: "ch-1", priority: 10, body: push.body } as const
        const broadcasting = yield* Effect.forkChild(Effect.flip(link.broadcast(update)))
        const broadcast = yield* Queue.take(connection.sent)
        expect(broadcast).toEqual({ _tag: "BroadcastRequest", id: broadcast.id, ...update })
        yield* cloud(connection, {
          _tag: "PushResponse",
          id: broadcast.id,
          error: { status: 400, reason: "ChannelNotRegistered", tokenGone: true }
        })
        expect(yield* Fiber.join(broadcasting)).toMatchObject({ reason: "ChannelNotRegistered", tokenGone: true })

        const closing = yield* Effect.forkChild(link.closeChannel("production", "ch-1"))
        const close = yield* Queue.take(connection.sent)
        expect(close).toEqual({ _tag: "CloseChannel", id: close.id, environment: "production", channelId: "ch-1" })
        yield* cloud(connection, { _tag: "PushResponse", id: close.id })
        yield* Fiber.join(closing)

        // A Cloud that opened none: the channel fails as APNs never opened it.
        const none = yield* Effect.forkChild(Effect.flip(link.openChannel("production")))
        const empty = yield* Queue.take(connection.sent)
        yield* cloud(connection, { _tag: "PushResponse", id: empty.id })
        expect(yield* Fiber.join(none)).toMatchObject({ status: null, reason: "Quai Cloud opened no channel" })
      })
    ))

  it.effect("asks a Cloud older than channels for none: a Live Activity fails to start at once, without waiting", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const connection = yield* linked(connections, { push: { configured: true, topic: "t" } })
        expect(yield* Effect.flip(link.openChannel("production"))).toMatchObject({
          status: null,
          reason: oldCloudMessage,
          tokenGone: false
        })
        expect(
          yield* Effect.flip(link.broadcast({ environment: "production", channelId: "c", priority: 10, body: {} }))
        )
          .toMatchObject({ reason: oldCloudMessage })
        expect(yield* nothingSent(connection)).toBe(true)
      })
    ))

  it.effect("a push fails, as one APNs never got, while not linked, when the link drops and when the Cloud is too slow", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        const unsent = { status: null, tokenGone: false }
        expect(yield* Effect.flip(link.push(push))).toMatchObject({ ...unsent, reason: notLinkedMessage })
        const connection = yield* linked(connections)

        const slow = yield* Effect.forkChild(Effect.flip(link.push(push)))
        yield* Queue.take(connection.sent)
        yield* TestClock.adjust(pushTimeoutMs)
        expect(yield* Fiber.join(slow)).toMatchObject({ ...unsent, reason: "Quai Cloud didn't answer in time" })

        const dropped = yield* Effect.forkChild(Effect.flip(link.push(push)))
        yield* Queue.take(connection.sent)
        yield* Queue.offer(connection.incoming, close)
        expect(yield* Fiber.join(dropped)).toMatchObject({ ...unsent, reason: notLinkedMessage })
      })
    ))

  it.effect("keeps what the Cloud says of itself in its Welcome: the push key's settings, the public access", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        expect(link.welcome()).toBeNull()
        const said = {
          push: { configured: true, keyId: "KEY123", teamId: "TEAM456", topic: "com.mathieuletyrant.quai" },
          publicAccess: { url: "https://cloud.example.com", headers: [{ name: "X-Key", value: "secret" }] }
        }
        yield* linked(connections, said)
        expect(link.welcome()).toMatchObject(said)
      })
    ))

  it.effect("tells the Cloud its open pairing codes on each Welcome, and each time one opens or is spent", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const { link: home } = yield* LocalHome
        yield* TestClock.setTime(1_000)
        yield* home.documents.put("pairing/aaa", { expiresAt: 5_000 })
        yield* home.documents.put("pairing/old", { expiresAt: 500 })
        const first = yield* Queue.take(connections)
        yield* Queue.take(first.sent)
        yield* cloud(first, welcomeOf(home.homeId))
        expect(yield* Queue.take(first.sent)).toEqual({ _tag: "PairingCodes", hashes: ["aaa"] })
        yield* home.documents.put("pairing/bbb", { expiresAt: 9_000 })
        expect(yield* Queue.take(first.sent)).toEqual({ _tag: "PairingCodes", hashes: ["aaa", "bbb"] })
        yield* home.documents.delete("pairing/aaa")
        expect(yield* Queue.take(first.sent)).toEqual({ _tag: "PairingCodes", hashes: ["bbb"] })
        // Another document changes nothing the Cloud needs to hear.
        yield* home.documents.put("devices/x", { id: "x" })
        expect(yield* nothingSent(first)).toBe(true)

        yield* Queue.offer(first.incoming, close)
        yield* TestClock.adjust("1 second")
        const second = yield* Queue.take(connections)
        yield* Queue.take(second.sent)
        yield* cloud(second, welcomeOf(home.homeId))
        expect(yield* Queue.take(second.sent)).toEqual({ _tag: "PairingCodes", hashes: ["bbb"] })
      })
    ))

  it.effect("says in the journal when the Cloud is out of reach for a minute, and when it is back; never for a short drop", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const journal = yield* Journal
        const said = Effect.map(
          journal.read({ limit: 10 }),
          cloudKinds
        )
        const first = yield* linked(connections)
        // A drop of a second: linked again, nothing to say.
        yield* Queue.offer(first.incoming, close)
        yield* TestClock.adjust("1 second")
        const second = yield* linked(connections)
        expect(yield* said).toEqual([])

        // Out of reach: each try fails, 1 s, 2 s, 4 s, then 5 s apart.
        yield* Queue.offer(second.incoming, close)
        for (let waited = 0; waited < unreachableAfterMs + 64_000; waited += 1_000) {
          yield* TestClock.adjust("1 second")
          const attempt = yield* Queue.poll(connections)
          if (Option.isSome(attempt)) yield* Queue.offer(attempt.value.incoming, close)
        }
        expect(yield* said).toEqual(["cloud.unreachable"])
        yield* TestClock.adjust("1 minute")
        yield* linked(connections)
        expect(yield* said).toEqual(["cloud.reachable", "cloud.unreachable"])
        const texts = (yield* journal.read({ limit: 10 })).entries.map((entry) => entry.text)
        expect(texts).toEqual([
          "Quai Cloud is reachable again",
          "Quai Cloud isn't reachable: the app can't reach this home from outside, and nothing is pushed"
        ])
        expect(texts.map(inFrench)).toEqual([
          "Quai Cloud est de nouveau joignable",
          "Quai Cloud est injoignable\u00a0: l'app ne peut pas joindre cette maison de l'extérieur, et aucun push n'est envoyé"
        ])
      })
    ))

  it.effect("writes a refusal to the journal once per reason: a Cloud too old for this Quai Home says so there", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const journal = yield* Journal
        const reason = "this Cloud speaks protocols 1 to 12, this Quai Home 13"
        for (let attempt = 0; attempt < 2; attempt++) {
          const connection = yield* Queue.take(connections)
          yield* cloud(connection, { _tag: "Refused", reason, retryAfterSeconds: 60 })
          yield* settle
          yield* TestClock.adjust("60 seconds")
        }
        const lines = (yield* journal.read({ limit: 10 })).entries.filter((entry) => entry.kind === "cloud.refused")
        expect(lines.map((entry) => entry.text)).toEqual([`Quai Cloud refused this Quai Home: ${reason}`])
        expect(lines.map((entry) => entry.text).map(inFrench)).toEqual([
          `Quai Cloud a refusé ce Quai Home\u00a0: ${reason}`
        ])
      })
    ))

  it.effect("answers Ping with Pong, and reconnects after 60 s without one", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const connection = yield* linked(connections)
        for (let ping = 0; ping < 4; ping++) {
          yield* TestClock.adjust("20 seconds")
          yield* cloud(connection, { _tag: "Ping", at: ping })
          expect(yield* Queue.take(connection.sent)).toEqual({ _tag: "Pong", at: ping })
        }
        expect(yield* noConnection(connections)).toBe(true)

        yield* TestClock.adjust("59 seconds")
        expect(yield* noConnection(connections)).toBe(true)
        expect(yield* (yield* Link).linked).toBe(true)
        yield* TestClock.adjust("1 second")
        yield* settle
        expect(yield* (yield* Link).linked).toBe(false)
        yield* TestClock.adjust("1 second")
        const next = yield* Queue.take(connections)
        expect(yield* Queue.take(next.sent)).toMatchObject({ _tag: "Hello" })
      })
    ))

  it.effect("reconnects within 1 s, 2 s, 4 s…, at most 5 s apart while the Cloud restarts, and starts over after a Welcome", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        // Each wait is spread between half and all of it: no try before half, one by the end.
        const reconnectsWithin = (seconds: number) =>
          Effect.gen(function*() {
            yield* TestClock.adjust(`${seconds * 500 - 1} millis`)
            expect(yield* noConnection(connections)).toBe(true)
            yield* TestClock.adjust(`${seconds * 500 + 1} millis`)
            return yield* Queue.take(connections)
          })
        const first = yield* Queue.take(connections)
        yield* Queue.offer(first.incoming, close)
        let attempt = yield* reconnectsWithin(1)
        for (const seconds of [2, 4, 5, 5]) {
          yield* Queue.offer(attempt.incoming, close)
          attempt = yield* reconnectsWithin(seconds)
        }
        yield* cloud(attempt, welcomeOf((yield* HomeKey).homeId))
        yield* Queue.offer(attempt.incoming, close)
        yield* reconnectsWithin(1)
      })
    ))

  it.effect("tries at most every 5 s for the first 5 minutes down, then backs off to a minute", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const tries: Array<number> = []
        const first = yield* Queue.take(connections)
        yield* Queue.offer(first.incoming, close)
        for (let waited = 0; waited < Reconnect.quickForMs + 10 * 60_000; waited += 250) {
          yield* TestClock.adjust("250 millis")
          const next = yield* Queue.poll(connections)
          if (Option.isSome(next)) {
            tries.push(waited + 250)
            yield* Queue.offer(next.value.incoming, close)
          }
        }
        const gaps = tries.slice(1).map((at, index) => at - tries[index]!)
        const quickGaps = gaps.filter((_, index) => tries[index + 1]! <= Reconnect.quickForMs)
        expect(Math.max(...quickGaps)).toBeLessThanOrEqual(Reconnect.quickMaxMs)
        // Past five minutes, the waits grow to a minute, never past it.
        expect(Math.max(...gaps)).toBeGreaterThan(Reconnect.quickMaxMs)
        expect(Math.max(...gaps)).toBeLessThanOrEqual(Reconnect.slowMaxMs)
      })
    ))

  it.effect("waits retryAfterSeconds after a Refused", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const first = yield* Queue.take(connections)
        yield* cloud(first, { _tag: "Refused", reason: "bad proof", retryAfterSeconds: 120 })
        yield* settle
        yield* TestClock.adjust("119 seconds")
        expect(yield* noConnection(connections)).toBe(true)
        yield* TestClock.adjust("1 second")
        const second = yield* Queue.take(connections)
        expect(yield* Queue.take(second.sent)).toMatchObject({ _tag: "Hello" })
      })
    ))

  it.effect("keeps for the console why the Cloud refused it and when it tries again, until a Welcome", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const link = yield* Link
        expect(link.diagnostics()).toEqual({ attempts: 0 })
        yield* TestClock.adjust("10 seconds")
        const first = yield* Queue.take(connections)
        yield* cloud(first, { _tag: "Refused", reason: "too old", retryAfterSeconds: 3600 })
        yield* settle
        expect(link.diagnostics()).toEqual({
          attempts: 1,
          refused: { reason: "too old", at: 10_000, retryAt: 3_610_000 }
        })

        yield* TestClock.adjust("3600 seconds")
        const second = yield* Queue.take(connections)
        yield* Queue.offer(second.incoming, close)
        yield* settle
        // The drop says why this try ended; the refusal stands until a Welcome.
        expect(link.diagnostics()).toMatchObject({
          attempts: 2,
          lastDrop: { at: 3_610_000 },
          refused: { reason: "too old" }
        })

        yield* TestClock.adjust("1 second")
        const third = yield* Queue.take(connections)
        yield* cloud(third, welcomeOf((yield* HomeKey).homeId))
        yield* settle
        expect(link.diagnostics()).toEqual({
          attempts: 0,
          linkedSince: 3_611_000,
          lastDrop: link.diagnostics().lastDrop
        })
        expect(link.diagnostics().refused).toBeUndefined()
      })
    ))

  it.effect("tells the Cloud nothing of its services: one set from the console stays at home", () =>
    withLink(({ connections }) =>
      Effect.gen(function*() {
        const connection = yield* linked(connections)
        const settings = yield* ServiceSettings
        yield* settings.save("sonarr", { url: "http://sonarr:8989", secret: "k" })
        expect(yield* nothingSent(connection)).toBe(true)
      })
    ))
})

describe("reconnectDelayMs", () => {
  it("doubles from 1 s, to 5 s while the link is down for less than 5 minutes", () => {
    expect([0, 1, 2, 3, 4, 10].map((failures) => reconnectDelayMs(failures, 0))).toEqual([
      1_000,
      2_000,
      4_000,
      5_000,
      5_000,
      5_000
    ])
    expect(reconnectDelayMs(10, Reconnect.quickForMs - 1)).toBe(Reconnect.quickMaxMs)
  })

  it("doubles to a minute once down for 5 minutes", () => {
    expect([3, 5, 6, 20].map((failures) => reconnectDelayMs(failures, Reconnect.quickForMs))).toEqual([
      8_000,
      32_000,
      60_000,
      60_000
    ])
  })
})

describe("spreadDelayMs", () => {
  it("spreads a wait between half and all of it", () => {
    expect(spreadDelayMs(4_000, 0)).toBe(2_000)
    expect(spreadDelayMs(4_000, 0.5)).toBe(3_000)
    expect(spreadDelayMs(4_000, 0.9999)).toBeLessThanOrEqual(4_000)
  })
})
