import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, inLanguage, QuaiApi, type ServicesOverview } from "@quai/api"
import { deviceKeyOf } from "@quai/domain/home/RequestSignature.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { restarting, restartingForMs } from "@quai/domain/services/Restart.ts"
import { Clock, Effect, Fiber } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { iPhoneAuth } from "./iphoneAuth.ts"
import { TestApp } from "./testApp.ts"

const key = deviceKeyOf(Uint8Array.from({ length: 32 }, (_, index) => index + 1))
const everyRead = Object.values(appReads).join(",")
/** What an app from before Restart reads. */
const before = Object.values(appReads).filter((read) => read !== appReads.restart).join(",")

const answering: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/health": { json: [] },
  "sonarr GET /api/v3/health": { json: [] },
  "gluetun GET /v1/vpn/status": { json: { status: "running" } }
}

/**
 * A home with Radarr, Sonarr and Gluetun, and an iPhone on its Services screen. `signs` false: an
 * iPhone paired by an app from before, known by its token alone.
 */
const phoneOn = (
  { reads = everyRead, signs = true, ...options }: FakeHomeOptions & {
    readonly signs?: boolean
    readonly reads?: string
  } = {},
  overrides: Readonly<Record<string, Recording>> = {}
) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({
      services: ["radarr", "sonarr", "gluetun"],
      answer: recordedHome(answering, overrides),
      ...options
    })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: {
        name: "iPhone de Julie",
        apnsEnvironment: "development",
        code: qr.code,
        ...(signs ? { deviceKey: key.publicKey } : {})
      }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["servicesTile"]).pipe(
      Effect.provide(iPhoneAuth(
        token,
        signs
          ? {
            privateKey: key.privateKey,
            change: (signed) => HttpClientRequest.setHeader(signed, appReadsHeader, reads)
          }
          : undefined
      ))
    )
    return { home, api: api.servicesTile }
  })

const containerOf = (overview: ServicesOverview, service: string) =>
  overview.items.find((item) => item.service === service)?.container

const restarts = (home: FakeHome) => home.received.filter((use) => use._tag === "ContainerRestart")

const linesOf = (kind: string) =>
  Effect.gen(function*() {
    return (yield* (yield* Journal).since(undefined)).entries.filter((entry) => entry.kind === kind)
  })

describe("still restarting", () => {
  const asked = { since: 1000, done: true }

  it("until the service answers, once Docker is done", () => {
    expect(restarting(asked, false, 2000)).toBe(true)
    expect(restarting(asked, true, 2000)).toBe(false)
  })

  it("one Docker hasn't stopped yet still answers: that says nothing", () => {
    expect(restarting({ ...asked, done: false }, true, 2000)).toBe(true)
  })

  it("2 minutes at most, and never one nobody asked for", () => {
    expect(restarting(asked, false, 1000 + restartingForMs - 1)).toBe(true)
    expect(restarting(asked, false, 1000 + restartingForMs)).toBe(false)
    expect(restarting(undefined, false, 2000)).toBe(false)
  })
})

describe("a service's container on GET /api/services", () => {
  it.effect("a home that gave Quai Home no Docker: no service has one", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn()
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => item.container)).toEqual([undefined, undefined, undefined])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the services whose container Quai Home found, answering or not; never Gluetun", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { containers: ["radarr", "gluetun"] },
        { "radarr GET /api/v3/health": { failed: "radarr is unreachable" } }
      )
      const overview = yield* api.overview({ query: {} })
      expect(overview.items.map((item) => [item.service, item.answers, item.container])).toEqual([
        ["radarr", false, {}],
        ["sonarr", true, undefined],
        ["gluetun", true, undefined]
      ])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/services/:service/restart", () => {
  it.effect("Docker restarts the container, and the Journal names the service and the iPhone", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr"] })
      yield* api.restart({ params: { service: "radarr" } })
      expect(restarts(home)).toEqual([{ _tag: "ContainerRestart", service: "radarr" }])
      const journal = yield* Journal
      const line = (yield* journal.since(undefined)).entries.find((entry) => entry.kind === "service.restart")
      expect(line).toMatchObject({ source: "radarr", level: "info", text: "Restarted Radarr" })
      expect(line?.deviceName).toBe("iPhone de Julie")
      expect(inLanguage(line!.text, "fr")).toBe("Radarr redémarré")
    }).pipe(Effect.provide(TestApp)))

  it.effect("what the service answered before is forgotten: it is asked anew", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr"] })
      yield* api.overview({ query: {} })
      const asked = () =>
        home.calls.filter((call) => call.service === "radarr" && call.path === "/api/v3/health").length
      const before = asked()
      yield* api.overview({ query: {} })
      expect(asked()).toBe(before)
      yield* api.restart({ params: { service: "radarr" } })
      yield* api.overview({ query: {} })
      expect(asked()).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone that doesn't sign its requests is refused, and Docker hears nothing", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr"], signs: false })
      const refused = yield* Effect.flip(api.restart({ params: { service: "radarr" } }))
      expect(refused).toMatchObject({ _tag: "CantRestart", message: expect.stringContaining("Pair it again") })
      expect(restarts(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service with no container found, Gluetun, a home without Docker: not found", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr", "gluetun"] })
      for (const service of ["sonarr", "gluetun"] as const) {
        expect(yield* Effect.flip(api.restart({ params: { service } }))).toMatchObject({ _tag: "NotFound" })
      }
      expect(restarts(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Docker refusing: its reason, a warning in the Journal, and the row isn't restarting", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        containers: ["radarr"],
        restartContainer: () => ({ refused: "container is paused" })
      })
      const refused = yield* Effect.flip(api.restart({ params: { service: "radarr" } }))
      expect(refused).toMatchObject({ _tag: "CantRestart", message: "Docker: container is paused" })
      expect(inLanguage(refused.message, "fr")).toBe("Docker\u00a0: container is paused")
      const lines = (yield* (yield* Journal).since(undefined)).entries
      expect(lines.find((entry) => entry.kind === "service.restart.failed")).toMatchObject({ level: "warn" })
      expect(containerOf(yield* api.overview({ query: {} }), "radarr")).toEqual({})
    }).pipe(Effect.provide(TestApp)))

  it.effect("while Docker restarts it, the row is restarting, though the service still answers", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ containers: ["radarr"], restartContainer: () => ({ afterMs: 8000 }) })
      const since = yield* Clock.currentTimeMillis
      const going = yield* Effect.forkChild(api.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(1000)
      expect(containerOf(yield* api.overview({ query: { read: "now" } }), "radarr")).toEqual({
        restartingSince: since
      })
      yield* TestClock.adjust(8000)
      yield* Fiber.join(going)
      // Docker is done and the service answers: it is back.
      expect(containerOf(yield* api.overview({ query: { read: "now" } }), "radarr")).toEqual({})
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service still silent after its restart is restarting for 2 minutes, then not answering again", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn(
        { containers: ["radarr"] },
        { "radarr GET /api/v3/health": { failed: "radarr is unreachable" } }
      )
      const since = yield* Clock.currentTimeMillis
      yield* api.restart({ params: { service: "radarr" } })
      yield* TestClock.adjust(restartingForMs - 1000)
      expect(containerOf(yield* api.overview({ query: { read: "now" } }), "radarr")).toEqual({
        restartingSince: since
      })
      yield* TestClock.adjust(1000)
      expect(containerOf(yield* api.overview({ query: { read: "now" } }), "radarr")).toEqual({})
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home gone: said as it is everywhere", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr"] })
      yield* home.disconnect
      expect(yield* Effect.flip(api.restart({ params: { service: "radarr" } }))).toMatchObject({ _tag: "HomeOffline" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("asked twice at once, Docker restarts it once, and each is told once it is done, with its journal line", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ containers: ["radarr"], restartContainer: () => ({ afterMs: 8000 }) })
      const first = yield* Effect.forkChild(api.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(1000)
      const second = yield* Effect.forkChild(api.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(1000)
      expect(second.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust(6000)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(restarts(home)).toHaveLength(1)
      expect(yield* linesOf("service.restart")).toHaveLength(2)
      // Done: asked again, Docker restarts it again.
      const later = yield* Effect.forkChild(api.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(8000)
      yield* Fiber.join(later)
      expect(restarts(home)).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("asked twice at once and refused by Docker: both hear why", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({
        containers: ["radarr"],
        restartContainer: () => ({ afterMs: 2000, refused: "container is paused" })
      })
      const ask = Effect.forkChild(Effect.flip(api.restart({ params: { service: "radarr" } })))
      const first = yield* ask
      yield* TestClock.adjust(1000)
      const second = yield* ask
      yield* TestClock.adjust(1000)
      expect(yield* Fiber.join(first)).toMatchObject({ _tag: "CantRestart" })
      expect(yield* Fiber.join(second)).toMatchObject({ _tag: "CantRestart" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("given up while Docker works (the iPhone stopped waiting): still restarting, and its journal line comes", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({
        containers: ["radarr"],
        restartContainer: () => ({ afterMs: 30_000 })
      })
      const since = yield* Clock.currentTimeMillis
      const going = yield* Effect.forkChild(api.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(1000)
      yield* Fiber.interrupt(going)
      const now = Effect.map(api.overview({ query: { read: "now" } }), (overview) => containerOf(overview, "radarr"))
      expect(yield* now).toEqual({ restartingSince: since })
      expect(yield* linesOf("service.restart")).toHaveLength(0)
      yield* TestClock.adjust(29_000)
      expect(yield* now).toEqual({})
      expect(yield* linesOf("service.restart")).toHaveLength(1)
      expect(restarts(home)).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Restart reads no container: one would fail its whole answer", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ containers: ["radarr"], reads: before })
      expect(containerOf(yield* api.overview({ query: {} }), "radarr")).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))
})
