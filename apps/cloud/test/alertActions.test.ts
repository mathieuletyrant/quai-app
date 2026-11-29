import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { arrHealthWatchId } from "@quai/domain/integrations/arrHealth.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { type FakeHome, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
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

const passed = { json: [{ id: 5, isValid: true, isWarning: false, validationFailures: [] }] }

const setUp = (overrides: Readonly<Record<string, Recording>> = {}) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({
      services: ["radarr", "prowlarr"],
      answer: recordedHome({
        "prowlarr POST /api/v1/indexer/testall": passed,
        "prowlarr POST /api/v1/indexerproxy/testall": passed,
        "radarr POST /api/v3/indexer/testall": passed
      }, overrides)
    })
    yield* home.connect
    yield* home.snapshot(arrHealthWatchId("prowlarr"), prowlarrHealth)
    yield* home.snapshot(arrHealthWatchId("radarr"), radarrHealth)
    const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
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
  it.effect("an indexer, proxy or download client failing offers Test again; any other problem doesn't", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      const { items } = yield* api.active()
      expect(items.map((alert) => [alert.id, alert.actions])).toEqual([
        ["arrHealth:prowlarr:IndexerLongTermStatusCheck", ["testAgain"]],
        ["arrHealth:prowlarr:IndexerProxyStatusCheck", ["testAgain"]],
        ["arrHealth:prowlarr:UpdateCheck", undefined],
        ["arrHealth:radarr:IndexerLongTermStatusCheck", ["testAgain"]]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Test again: the *arr tests every provider of that kind, then its health is read again", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const before = watchesSent(home)
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerLongTermStatusCheck" } })
      yield* api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } })
      yield* api.testAgain({ params: { id: "arrHealth:radarr:IndexerLongTermStatusCheck" } })
      expect(writes(home)).toEqual([
        "prowlarr POST /api/v1/indexer/testall",
        "prowlarr POST /api/v1/indexerproxy/testall",
        "radarr POST /api/v3/indexer/testall"
      ])
      // The watches sent again: Quai Home reads them all now.
      expect(watchesSent(home)).toBe(before + 3)
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind === "alert.testAgain").map((entry) => [entry.source, entry.text]))
        .toEqual([
          ["prowlarr", "Tested again: Prowlarr reports a problem"],
          ["prowlarr", "Tested again: Prowlarr reports a problem"],
          ["radarr", "Tested again: Radarr reports a problem"]
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a provider still failing: the *arr's reason, in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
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
      const error = yield* Effect.flip(
        api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerLongTermStatusCheck" } })
      )
      expect(error).toMatchObject({ _tag: "AlertActionFailed", message: "Unable to connect to indexer" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an alert over, or one without the button, is not found and calls nothing", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const unknown = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:Nothing" } }))
      expect(unknown._tag).toBe("NotFound")
      const update = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:UpdateCheck" } }))
      expect(update._tag).toBe("NotFound")
      // Over: Prowlarr no longer reports it.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [])
      const over = yield* Effect.flip(api.testAgain({ params: { id: "arrHealth:prowlarr:IndexerProxyStatusCheck" } }))
      expect(over._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
