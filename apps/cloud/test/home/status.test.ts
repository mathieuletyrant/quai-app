import { NodeHttpServer } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol } from "@quai/api"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { ConfigProvider, Effect, Layer, Option } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { TestClock } from "effect/testing"
import { HomeLinks, HomeRoute } from "../../src/home/HomeLinks.ts"
import { Homes, HomesRoute } from "../../src/home/Homes.ts"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { carriesToken, StatusRoute } from "../../src/Status.ts"
import { makeLinkedHome, otherHomeKey } from "./linkedHome.ts"

/** main.ts's composition, with this environment. */
const cloudWith = (env: Record<string, string>) =>
  HttpRouter.serve(Layer.mergeAll(HomeRoute, StatusRoute, HomesRoute), { disableLogger: true }).pipe(
    Layer.provideMerge(Homes.layer),
    Layer.provideMerge(HomeLinks.layer),
    Layer.provideMerge(Layer.mergeAll(
      Layer.effect(Apns, makeApns(null)),
      Layer.succeed(PublicAccess, PublicAccess.make(Option.none(), [])),
      Layer.succeed(ServerInfo, { version: "3.16.0", startedAt: 0 })
    )),
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  )

const status = (token?: string) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const base = HttpClientRequest.get("/status")
    const response = yield* Effect.orDie(
      client.execute(token === undefined ? base : HttpClientRequest.bearerToken(base, token))
    )
    const text = yield* Effect.orDie(response.text)
    return { status: response.status, text, cacheControl: response.headers["cache-control"] }
  })

describe("the Cloud's status", () => {
  it.effect("isn't served without QUAI_STATUS_TOKEN", () =>
    Effect.gen(function*() {
      expect((yield* status("anything")).status).toBe(404)
    }).pipe(Effect.provide(cloudWith({}))))

  it.effect("is refused without the token, or with another", () =>
    Effect.gen(function*() {
      expect((yield* status()).status).toBe(401)
      expect((yield* status("not-it")).status).toBe(401)
    }).pipe(Effect.provide(cloudWith({ QUAI_STATUS_TOKEN: "s3cret" }))))

  it.effect("lists the homes linked and those refused lately, with their versions, in ISO time", () =>
    Effect.gen(function*() {
      yield* TestClock.adjust("90 seconds")
      const home = yield* makeLinkedHome({ homeVersion: "3.16.0" })
      yield* home.connect
      const old = yield* makeLinkedHome({
        protocol: HomeProtocol.minProtocolVersion - 1,
        homeVersion: "2.3.1",
        privateKey: otherHomeKey()
      })
      yield* old.open

      const answer = yield* status("s3cret")
      expect(answer.status).toBe(200)
      expect(answer.cacheControl).toBe("no-store")
      expect(JSON.parse(answer.text)).toEqual({
        version: "3.16.0",
        uptimeSeconds: 90,
        push: { configured: false },
        linked: [{
          homeId: home.homeId,
          homeVersion: "3.16.0",
          protocol: HomeProtocol.protocolVersion,
          connectedAt: "1970-01-01T00:01:30.000Z",
          lastHeardAt: "1970-01-01T00:01:30.000Z",
          waiting: 0,
          pushesLastMinute: 0,
          channels: 0,
          pairingCodes: 0
        }],
        refused: [{
          homeId: old.homeId,
          homeVersion: "2.3.1",
          protocol: HomeProtocol.minProtocolVersion - 1,
          reason:
            `this Cloud speaks protocols ${HomeProtocol.minProtocolVersion} to ${HomeProtocol.protocolVersion}, this Quai Home ${
              HomeProtocol.minProtocolVersion - 1
            }`,
          outdated: "quaiHome",
          firstAt: "1970-01-01T00:01:30.000Z",
          lastAt: "1970-01-01T00:01:30.000Z",
          count: 1
        }]
      })
    }).pipe(Effect.provide(cloudWith({ QUAI_STATUS_TOKEN: "s3cret" }))))
})

describe("the status token", () => {
  it("is a bearer token, its scheme in any case, compared whole", () => {
    expect(carriesToken("Bearer s3cret", "s3cret")).toBe(true)
    expect(carriesToken("bearer  s3cret ", "s3cret")).toBe(true)
    expect(carriesToken("Bearer s3cre", "s3cret")).toBe(false)
    expect(carriesToken("Basic s3cret", "s3cret")).toBe(false)
    expect(carriesToken(undefined, "s3cret")).toBe(false)
  })
})
