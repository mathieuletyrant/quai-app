import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi } from "@quai/api"
import {
  arrHealthWatchId,
  prowlarrIndexerStatusWatchId,
  prowlarrIndexersWatchId
} from "@quai/domain/integrations/arrHealth.ts"
import { vpnWatchId } from "@quai/domain/integrations/gluetun.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Fiber } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, makeFakeHome, recordedHome, type Recording, routeOf } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

/** What Prowlarr reported on the real home: its indexer and its proxies failing, and an update. */
const prowlarrHealth = [
  {
    source: "IndexerLongTermStatusCheck",
    type: "error",
    message: "Indexers unavailable due to failures for more than 6 hours: TR4KER"
  },
  { source: "IndexerProxyStatusCheck", type: "error", message: "All indexer proxies are unavailable due to failures" },
  { source: "UpdateCheck", type: "error", message: "Cannot install update because startup folder is not writable" }
]

const radarrHealth = [{
  source: "IndexerLongTermStatusCheck",
  type: "error",
  message: "Indexers unavailable due to failures for more than 6 hours: TR4KER (Prowlarr)"
}]

/** TR4KER, Prowlarr's indexer 5: Prowlarr leaves it out, and Radarr, which searches it through Prowlarr, too. */
const prowlarrIndexers = [{ id: 5, name: "TR4KER" }]
const leftOut = (indexerId: number) => [{ indexerId, disabledTill: "2026-11-29T18:00:00Z" }]

const passed = { json: [{ id: 5, isValid: true, isWarning: false, validationFailures: [] }] }

/** Prowlarr's answer to a command, as it gives it: queued, and its id to follow it by. */
const queued = { status: 201, json: { id: 41, name: "CheckHealth", status: "queued", trigger: "manual" } }
const commandIs = (status: string) => ({ json: { id: 41, name: "CheckHealth", status } })

const setUp = (overrides: Readonly<Record<string, Recording>> = {}) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({
      services: ["radarr", "prowlarr"],
      answer: recordedHome({
        "prowlarr POST /api/v1/indexer/testall": passed,
        "prowlarr POST /api/v1/indexerproxy/testall": passed,
        "prowlarr POST /api/v1/command": queued,
        "prowlarr GET /api/v1/command/41": commandIs("completed"),
        "radarr POST /api/v3/indexer/testall": passed
      }, overrides)
    })
    yield* home.connect
    // An iPhone first: the alerts are watched for it.
    const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    yield* (yield* Hub).sync
    yield* home.snapshot(prowlarrIndexersWatchId, prowlarrIndexers)
    yield* home.snapshot(prowlarrIndexerStatusWatchId, leftOut(5))
    yield* home.snapshot(arrHealthWatchId("prowlarr"), prowlarrHealth)
    yield* home.snapshot(arrHealthWatchId("radarr"), radarrHealth)
    const api = yield* HttpApiTest.groups(QuaiApi, ["alerts"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.alerts }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => `${call.service} ${call.method} ${call.path}`)

const watchesSent = (home: FakeHome) => home.received.filter((use) => use._tag === "SetWatches").length

describe("alert actions", () => {
  it.effect("every *arr health alert offers Test again", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      const { items } = yield* api.active()
      expect(items.map((alert) => [alert.id, alert.title, alert.actions])).toEqual([
        ["arrHealth:prowlarr:IndexerProxyStatusCheck", "Prowlarr reports a problem", ["testAgain"]],
        ["arrHealth:prowlarr:UpdateCheck", "Prowlarr reports a problem", ["testAgain"]],
        ["arrHealth:indexers:prowlarr-5", "TR4KER is failing", ["testAgain"]],
        // Radarr's own backoff on it: its own alert, as Radarr words it.
        ["arrHealth:radarr:IndexerLongTermStatusCheck", "Radarr reports a problem", ["testAgain"]]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again: the *arr tests every provider of that kind, then its health is read again", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const before = watchesSent(home)
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      // An indexer alert: Prowlarr tests its indexers, then Radarr, which left it out on its own.
      yield* api.testAgain({ params: { id: "arrHealth:indexers:prowlarr-5" } })
      expect(writes(home)).toEqual([
        "prowlarr POST /api/v1/indexerproxy/testall",
        "prowlarr POST /api/v1/command",
        "prowlarr POST /api/v1/indexer/testall",
        "radarr POST /api/v3/indexer/testall"
      ])
      // The watches sent again: Quai Home reads them all now.
      expect(watchesSent(home)).toBe(before + 2)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "alert.testAgain").map((entry) => [entry.source, entry.text]))
        .toEqual([
          ["prowlarr", "Tested again: Prowlarr reports a problem"],
          ["prowlarr", "Tested again: TR4KER is failing"]
        ])
      expect(
        entries.filter((entry) => entry.kind === "alert.testAgain").map((entry) => inLanguage(entry.text, "fr"))[1]
      ).toMatch(/^Testé de nouveau\u00a0: /)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a provider still failing: the *arr's reason, in its words", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        "prowlarr POST /api/v1/indexer/testall": {
          status: 400,
          json: [
            { id: 7, isValid: true, isWarning: false, validationFailures: [] },
            {
              id: 5,
              isValid: false,
              isWarning: false,
              validationFailures: [{
                propertyName: "",
                errorMessage: "Unable to connect to indexer",
                severity: "error"
              }]
            }
          ]
        }
      })
      const error = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:indexers:prowlarr-5" } }))
      // Several *arrs to test: the reason says which, and the ones after it aren't tested.
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Prowlarr: Unable to connect to indexer" })
      expect(writes(home)).toEqual(["prowlarr POST /api/v1/indexer/testall"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr still failing after Prowlarr passed: Radarr's reason", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        "radarr POST /api/v3/indexer/testall": {
          status: 400,
          json: [{
            id: 1,
            isValid: false,
            isWarning: false,
            validationFailures: [{ propertyName: "", errorMessage: "Unable to connect to indexer", severity: "error" }]
          }]
        }
      })
      const error = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:indexers:prowlarr-5" } }))
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Radarr: Unable to connect to indexer" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("one *arr tested: its reason in its words alone", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        "prowlarr POST /api/v1/indexerproxy/testall": {
          status: 400,
          json: [{
            id: 2,
            isValid: false,
            isWarning: false,
            validationFailures: [{ propertyName: "", errorMessage: "Proxy refused", severity: "error" }]
          }]
        }
      })
      const error = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } }))
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Proxy refused" })
      // Still failing: Prowlarr's health check would only say so again.
      expect(writes(home)).toEqual(["prowlarr POST /api/v1/indexerproxy/testall"])
    }).pipe(Effect.provide(TestApp)))

  // Prowlarr keeps no failure for a proxy: its health check tests them live, but only on its own
  // timer or at startup, never after a test. Its CheckHealth runs it now; the health is read once it's done.
  it.effect("a proxy passing: Prowlarr runs its health check, and its health is read once it's done", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const before = watchesSent(home)
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      const prowlarr = home.calls.filter((call) => call.service === "prowlarr" && call.path.includes("command"))
      expect(prowlarr.map((call) => [call.method, call.path, call.body])).toEqual([
        ["POST", "/api/v1/command", { name: "CheckHealth" }],
        ["GET", "/api/v1/command/41", undefined]
      ])
      expect(watchesSent(home)).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  // What Sonarr and Radarr said on a tester's home, their stack just restarted: qBittorrent answers
  // again, but they only check it on their own timer (hours).
  it.effect("a problem about no provider: the *arr runs its health check, nothing else, and its health is read", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        "radarr POST /api/v3/command": queued,
        "radarr GET /api/v3/command/41": commandIs("completed")
      })
      yield* home.snapshot(arrHealthWatchId("radarr"), [{
        source: "DownloadClientCheck",
        type: "error",
        message: "Unable to communicate with qBittorrent. Connection refused (localhost:8080)"
      }])
      const before = watchesSent(home)
      yield* api.testAgain({ params: { id: "arrHealth:radarr:DownloadClientCheck" } })
      // A check without a source is told apart by its message: the same.
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:UpdateCheck" } })
      expect(home.calls.filter((call) => call.path.includes("command")).map((call) => [routeOf(call), call.body]))
        .toEqual([
          ["radarr POST /api/v3/command", { name: "CheckHealth" }],
          ["radarr GET /api/v3/command/41", undefined],
          ["prowlarr POST /api/v1/command", { name: "CheckHealth" }],
          ["prowlarr GET /api/v1/command/41", undefined]
        ])
      expect(writes(home)).toEqual(["radarr POST /api/v3/command", "prowlarr POST /api/v1/command"])
      expect(watchesSent(home)).toBe(before + 2)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "alert.testAgain").map((entry) => [entry.source, entry.text]))
        .toEqual([
          ["radarr", "Tested again: Radarr reports a problem"],
          ["prowlarr", "Tested again: Prowlarr reports a problem"]
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the *arr refusing its health check on a problem about no provider: its reason", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        "prowlarr POST /api/v1/command": { status: 500, json: { message: "Database is locked" } }
      })
      const error = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:UpdateCheck" } }))
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Database is locked" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the health check still running: followed every second until it's done", () =>
    Effect.gen(function*() {
      let asked = 0
      const { home, api } = yield* setUp({
        "prowlarr GET /api/v1/command/41": () => commandIs(++asked < 3 ? "started" : "completed")
      })
      const before = watchesSent(home)
      const tested = yield* Effect.forkChild(
        api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      )
      yield* TestClock.adjust("1 second")
      expect(watchesSent(home)).toBe(before)
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(tested)
      expect(asked).toBe(3)
      expect(watchesSent(home)).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a health check that never ends, or a command Quai can't follow: the health is read all the same", () =>
    Effect.gen(function*() {
      const stuck = yield* setUp({ "prowlarr GET /api/v1/command/41": commandIs("started") })
      const before = watchesSent(stuck.home)
      const tested = yield* Effect.forkChild(
        stuck.api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      )
      yield* TestClock.adjust("1 minute")
      yield* Fiber.join(tested)
      expect(watchesSent(stuck.home)).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr not saying how its health check goes: asked again, and the health read after a minute", () =>
    Effect.gen(function*() {
      let asked = 0
      const { home, api } = yield* setUp({
        "prowlarr GET /api/v1/command/41": () => (++asked, { status: 503, json: { message: "Service Unavailable" } })
      })
      const before = watchesSent(home)
      const tested = yield* Effect.forkChild(
        api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      )
      yield* TestClock.adjust("30 seconds")
      expect(watchesSent(home)).toBe(before)
      yield* TestClock.adjust("30 seconds")
      yield* Fiber.join(tested)
      expect(asked).toBeGreaterThan(1)
      expect(watchesSent(home)).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a command without an id: nothing to follow, the health is read at once", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ "prowlarr POST /api/v1/command": { status: 201, json: {} } })
      const before = watchesSent(home)
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      expect(home.calls.some((call) => call.path.startsWith("/api/v1/command/"))).toBe(false)
      expect(watchesSent(home)).toBe(before + 1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr refusing its health check: its reason, in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        "prowlarr POST /api/v1/command": { status: 500, json: { message: "Database is locked" } }
      })
      const error = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } }))
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Database is locked" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an alert over, or one Quai doesn't know, is not found and calls nothing", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const unknown = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:Nothing" } }))
      expect(unknown._tag).toBe("NotFound")
      // Over: Prowlarr no longer reports it.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [])
      const over = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } }))
      expect(over._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("Restart the VPN", () => {
  const vpnDown = "vpnDown:gluetun:vpnDown"
  const done = (outcome: string) => ({ json: { outcome } })

  /** A home with Gluetun, its VPN stopped, and an iPhone signed in to the alerts. */
  const setUpVpn = (overrides: Readonly<Record<string, Recording>> = {}) =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["gluetun", "radarr"],
        answer: recordedHome({
          "gluetun PUT /v1/vpn/status": (call) => done((call.body as { readonly status: string }).status)
        }, overrides)
      })
      yield* home.connect
      const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
      const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      yield* (yield* Hub).sync
      yield* home.snapshot(vpnWatchId, fixture("gluetun/vpn-status-stopped.json"))
      yield* home.snapshot(arrHealthWatchId("radarr"), radarrHealth)
      const api = yield* HttpApiTest.groups(QuaiApi, ["alerts"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      return { home, api: api.alerts }
    })

  const vpnCalls = (home: FakeHome) =>
    home.calls.filter((call) => call.method === "PUT").map((call) => [routeOf(call), call.body])

  it.effect("Gluetun stops its VPN, then starts it, and its status is read again", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUpVpn()
      const before = watchesSent(home)
      yield* api.restartVpn({ params: { id: vpnDown } })
      expect(vpnCalls(home)).toEqual([
        ["gluetun PUT /v1/vpn/status", { status: "stopped" }],
        ["gluetun PUT /v1/vpn/status", { status: "running" }]
      ])
      expect(watchesSent(home)).toBe(before + 1)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "alert.restartVpn").map((entry) => [entry.source, entry.text]))
        .toEqual([["gluetun", "Restarted the VPN"]])
      expect(entries.filter((entry) => entry.kind === "alert.restartVpn").map((entry) => inLanguage(entry.text, "fr")))
        .toEqual(["VPN redémarré"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Gluetun refusing (a role that doesn't allow the route): its reason, and nothing started", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUpVpn({ "gluetun PUT /v1/vpn/status": { status: 401, body: "Unauthorized" } })
      const error = yield* Effect.flip(api.restartVpn({ params: { id: vpnDown } }))
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Gluetun: Unauthorized" })
      // Stopping was refused: starting isn't asked.
      expect(vpnCalls(home)).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an alert that is over, or that doesn't offer it: not found, Gluetun isn't asked", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUpVpn()
      // Radarr's alert offers Test again, not this.
      const other = yield* Effect.flip(
        api.restartVpn({ params: { id: "arrHealth:radarr:IndexerLongTermStatusCheck" } })
      )
      expect(other).toMatchObject({ _tag: "NotFound" })
      yield* home.snapshot(vpnWatchId, fixture("gluetun/vpn-status-running.json"))
      const over = yield* Effect.flip(api.restartVpn({ params: { id: vpnDown } }))
      expect(over).toMatchObject({ _tag: "NotFound" })
      expect(vpnCalls(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
