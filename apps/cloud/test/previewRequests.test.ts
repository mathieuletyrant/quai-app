import { NodeHttpServer } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter, HttpServerResponse } from "effect/http"
import { PreviewRequestsLive } from "./previewRequests.ts"

const server = HttpRouter.serve(
  Layer.mergeAll(HttpRouter.add("*", "/api/*", HttpServerResponse.empty({ status: 204 })), PreviewRequestsLive)
).pipe(Layer.provideMerge(NodeHttpServer.layerTest))

describe("the preview server's count of each iPhone's requests", () => {
  it.effect("says how many times this iPhone asked each route, whatever its query, not another iPhone's", () =>
    Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      const as = (token: string, request: HttpClientRequest.HttpClientRequest) =>
        client.execute(HttpClientRequest.bearerToken(request, token))
      yield* as("first", HttpClientRequest.get("/api/library"))
      yield* as("first", HttpClientRequest.get("/api/fixes?unavailable=since"))
      yield* as("first", HttpClientRequest.get("/api/fixes?library=id"))
      yield* as("first", HttpClientRequest.patch("/api/devices/me"))
      yield* as("second", HttpClientRequest.get("/api/library"))
      const counted = yield* as("first", HttpClientRequest.get("/preview/requests"))
      expect(yield* counted.json).toEqual({ "GET /api/library": 1, "GET /api/fixes": 2, "PATCH /api/devices/me": 1 })
      // Asking for the count is not counted.
      expect(yield* (yield* as("second", HttpClientRequest.get("/preview/requests"))).json).toEqual({
        "GET /api/library": 1
      })
    }).pipe(Effect.provide(server)))

  it.effect("counts nothing without a token, and tells an iPhone that asked nothing so", () =>
    Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      yield* client.get("/api/library")
      const counted = yield* client.execute(
        HttpClientRequest.bearerToken(HttpClientRequest.get("/preview/requests"), "new")
      )
      expect(yield* counted.json).toEqual({})
      expect((yield* client.get("/preview/requests")).status).toBe(401)
    }).pipe(Effect.provide(server)))
})
