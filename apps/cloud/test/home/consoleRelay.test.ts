import { describe, expect, it } from "@effect/vitest"
import { QuaiApi } from "@quai/api"
import { ConsoleOnlyThroughHome, ConsoleRelayLive } from "@quai/domain/home/ConsoleRelay.ts"
import { HomeLink } from "@quai/domain/home/HomeLink.ts"
import { Effect, Layer, Option } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { makeFakeHome } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

/** The domain's routes on a port: the console only through Quai Home, which hands its requests over. */
const CloudServer = HttpRouter.serve(
  Layer.mergeAll(HttpApiBuilder.layer(QuaiApi), ConsoleRelayLive, ConsoleOnlyThroughHome)
).pipe(
  Layer.provideMerge(TestApp)
)

describe("console relay", () => {
  it.effect("answers the console's requests with the domain's own routes", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      expect(yield* home.console({ method: "GET", path: "/console-api/devices" })).toEqual({ status: 200, json: [] })
      const qr = yield* home.console({
        method: "POST",
        path: "/console-api/pairing-codes",
        body: JSON.stringify({ serverUrls: ["https://quai.example.com"] })
      })
      expect(qr.status).toBe(200)
      expect((qr.json as { link: string }).link).toContain("url=https%3A%2F%2Fquai.example.com")
      expect((yield* home.console({ method: "GET", path: "/api/health" })).status).toBe(200)
    }).pipe(Effect.provide(CloudServer)))

  it.effect("a route or a parameter it doesn't know is answered as on a port, not as a failure of Quai's", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      expect((yield* home.console({ method: "GET", path: "/api/not-yet-known" })).status).toBe(404)
      expect(
        (yield* home.console({ method: "POST", path: "/console-api/pairing-codes", body: "{\"serverUrls\":3}" })).status
      )
        .toBe(400)
    }).pipe(Effect.provide(CloudServer)))

  it.effect("refuses /console-api on a port: the console is Quai Home's, behind its password", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const client = yield* HttpClient.HttpClient
      expect((yield* client.get("/console-api/devices")).status).toBe(404)
      expect((yield* client.get("/api/health")).status).toBe(200)
    }).pipe(Effect.provide(CloudServer)))

  it.effect("refuses the console's encoded and case-varied paths, including a pairing", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const client = yield* HttpClient.HttpClient
      for (
        const path of [
          "/CONSOLE-API/devices",
          "/console%2dapi/devices",
          "/%63onsole-api/devices",
          "/api/%2e%2e//console-api/devices",
          "/api/%2e%2e/%63onsole-api/devices",
          "/api/%2e%2e/console%2dapi/devices",
          "/api/%2e%2e/CONSOLE-API/devices",
          "/api/%252e%252e/console%252dapi/devices",
          "/api/%"
        ]
      ) {
        expect((yield* client.get(path)).status, path).toBe(404)
      }
      const pairing = yield* client.execute(
        HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post("/api/%2e%2e/console%2dapi/pairing-codes"), {
          serverUrls: []
        })
      )
      expect(pairing.status).toBe(404)
      expect((yield* client.get("/api/health")).status).toBe(200)
    }).pipe(Effect.provide(CloudServer)))

  it.effect("follows the services Quai Home reaches, set from its console", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      yield* home.servicesChanged(["radarr", "sonarr"])
      const linked = yield* (yield* HomeLink).home
      expect(Option.map(linked, (linkedHome) => linkedHome.services)).toEqual(Option.some(["radarr", "sonarr"]))
    }).pipe(Effect.provide(TestApp)))
})
