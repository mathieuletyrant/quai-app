import { NodeHttpServer } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { HomeLink } from "@quai/domain/home/HomeLink.ts"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { TestClock } from "effect/testing"
import { ensureWebhook, refusal, urlNotSet, webhookBody, WebhookSetupLive } from "../src/ArrWebhooks.ts"
import { HomeKey } from "../src/HomeKey.ts"
import { HomeLogs } from "../src/HomeLogs.ts"
import { Link } from "../src/Link.ts"
import { LocalHome } from "../src/LocalHome.ts"
import { ensureSeerrWebhook, seerrPayloadTemplate } from "../src/SeerrWebhook.ts"
import { ServiceAuth } from "../src/ServiceAuth.ts"
import { ServiceSettings } from "../src/ServiceSettings.ts"
import { WebhooksLive } from "../src/Webhooks.ts"
import { configLayer, journalLayer } from "./config.ts"
import { fakeHttp, type Seen } from "./fakeHttp.ts"

/** The webhooks handed to the domain. */
const sent: Array<{ readonly service: string; readonly receivedAt: number; readonly body: unknown }> = []
const fakeLink = Layer.mergeAll(
  Layer.succeed(Link, {
    linked: Effect.succeed(true),
    welcome: () => null,
    diagnostics: () => ({ attempts: 0 }),
    push: () => Effect.die(new Error("not in this test")),
    broadcast: () => Effect.die(new Error("not in this test")),
    openChannel: () => Effect.die(new Error("not in this test")),
    closeChannel: () => Effect.die(new Error("not in this test")),
    answerApp: () => Effect.void
  }),
  Layer.succeed(LocalHome, {
    link: HomeLink.offline,
    webhook: (service, receivedAt, body) => Effect.sync(() => void sent.push({ service, receivedAt, body })),
    webhookSetup: () => Effect.void,
    console: () => Effect.die(new Error("not in this test")),
    pairingHashes: Effect.succeed([]),
    pairingChanged: Effect.never
  })
)

const homeKey = Layer.succeed(HomeKey, {
  publicKey: "pk",
  homeId: "0123456789abcdef0123456789abcdef",
  sign: () => "sig",
  webhookToken: "s3cret",
  consoleSecret: Buffer.from("console")
})

const server = HttpRouter.serve(WebhooksLive).pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide([fakeLink, homeKey, journalLayer])
)

describe("webhook receiver", () => {
  it.effect("hands a webhook with the right token to the domain, refuses the others", () =>
    Effect.gen(function*() {
      sent.length = 0
      const client = yield* HttpClient.HttpClient
      const post = (token: string) =>
        client.execute(
          HttpClientRequest.post(`/webhooks/sonarr?token=${token}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ eventType: "Download" })
          )
        )
      expect((yield* post("nope")).status).toBe(401)
      expect(sent).toEqual([])
      yield* TestClock.adjust("1234 millis")
      expect((yield* post("s3cret")).status).toBe(204)
      expect(sent).toEqual([{
        service: "sonarr",
        receivedAt: 1234,
        body: { eventType: "Download" }
      }])
      // Jellyfin is polled: no webhook route.
      const jellyfin = yield* client.execute(
        HttpClientRequest.post("/webhooks/jellyfin?token=s3cret").pipe(HttpClientRequest.bodyJsonUnsafe({}))
      )
      expect(jellyfin.status).toBe(404)
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(server)))

  it.effect("/health says whether the home is linked, and its id", () =>
    Effect.gen(function*() {
      const response = yield* (yield* HttpClient.HttpClient).get("/health")
      expect(yield* response.json).toEqual({ status: "ok", linked: true, homeId: "0123456789abcdef0123456789abcdef" })
    }).pipe(Effect.provide(server)))

  it.effect("logs no line for /health, which Docker asks every 30 s, and one for any other request", () =>
    Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      const logs = yield* HomeLogs
      const responses = () => logs.lines().filter((line) => line.text === "Sent HTTP response")
      yield* client.get("/health")
      yield* client.get("/health")
      expect(responses()).toEqual([])
      yield* client.execute(HttpClientRequest.post("/webhooks/sonarr?token=nope"))
      expect(responses()).toHaveLength(1)
    }).pipe(Effect.provide(server.pipe(Layer.provideMerge(HomeLogs.layer)))))
})

describe("webhook setup", () => {
  it.effect("creates Quai's webhook once, then updates it in place", () => {
    const seen: Array<Seen> = []
    let existing: Array<object> = [{ id: 3, name: "Discord", implementation: "Discord" }]
    const http = fakeHttp((incoming) => {
      if (incoming.method === "GET") return { json: existing }
      existing = [...existing, { id: 9, name: "Quai", implementation: "Webhook" }]
      return { status: incoming.method === "POST" ? 201 : 202, json: {} }
    }, seen)
    const url = "http://quai-home:8788/webhooks/radarr?token=t"
    return Effect.gen(function*() {
      expect(yield* ensureWebhook("radarr", url)).toBe("created")
      expect(yield* ensureWebhook("radarr", url)).toBe("updated")
      expect(seen.map((recorded) => `${recorded.method} ${recorded.url.href}`)).toEqual([
        "GET http://radarr:7878/api/v3/notification",
        "POST http://radarr:7878/api/v3/notification",
        "GET http://radarr:7878/api/v3/notification",
        "PUT http://radarr:7878/api/v3/notification/9"
      ])
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      const body = JSON.parse(seen[1]!.body!)
      expect(body).toMatchObject({
        name: "Quai",
        implementation: "Webhook",
        onGrab: true,
        onDownload: true,
        onManualInteractionRequired: true,
        onMovieAdded: true,
        onMovieDelete: true
      })
      expect(body.fields).toContainEqual({ name: "url", value: url })
    }).pipe(Effect.provide(ServiceAuth.fromConfig.pipe(Layer.provide([configLayer(), http]))))
  })
})

describe("what the domain hears of Radarr's and Sonarr's webhooks", () => {
  /** What Quai Home told of each webhook, in order: a service, and why it has none. */
  const told = (
    route: Parameters<typeof fakeHttp>[0],
    overrides: Parameters<typeof configLayer>[0] = {},
    /** What happens after the start's setup, before what was told is read. */
    later: Effect.Effect<void> = Effect.void
  ) => {
    const heard: Array<readonly [string, string | undefined]> = []
    const seen: Array<Seen> = []
    const localHome = Layer.succeed(LocalHome, {
      link: HomeLink.offline,
      webhook: () => Effect.void,
      webhookSetup: (service, missing) => Effect.sync(() => void heard.push([service, missing])),
      console: () => Effect.die(new Error("not in this test")),
      pairingHashes: Effect.succeed([]),
      pairingChanged: Effect.never
    })
    const config = configLayer(overrides)
    const settings = ServiceSettings.fromConfig.pipe(Layer.provide(config))
    const layer = WebhookSetupLive.pipe(
      Layer.provide(ServiceAuth.layer.pipe(Layer.provide(fakeHttp(route, seen)))),
      Layer.provide([settings, config, homeKey, journalLayer, localHome])
    )
    // The setup runs on its own fiber: three services, a few calls each.
    const settle = Effect.gen(function*() {
      for (let turn = 0; turn < 200; turn++) yield* Effect.yieldNow
    })
    return Effect.gen(function*() {
      yield* settle
      yield* later
      yield* settle
      return { heard, seen }
    }).pipe(Effect.provide(layer))
  }
  const accepts = (incoming: Seen) => incoming.method === "GET" ? { json: [] } : { status: 201, json: {} }

  it.effect("set up in both: neither misses its webhook", () =>
    Effect.gen(function*() {
      const { heard } = yield* told(accepts)
      expect(heard).toEqual([["radarr", undefined], ["sonarr", undefined]])
    }))

  it.effect("QUAI_INTERNAL_URL not set: both miss it, and neither is asked anything", () =>
    Effect.gen(function*() {
      const { heard, seen } = yield* told(accepts, { internalUrl: null })
      expect(heard).toEqual([["radarr", urlNotSet], ["sonarr", urlNotSet]])
      expect(inLanguage(urlNotSet, "en")).toBe("QUAI_INTERNAL_URL isn't set")
      expect(inLanguage(urlNotSet, "fr")).toBe("QUAI_INTERNAL_URL n'est pas défini")
      expect(seen).toEqual([])
    }))

  it.effect("one that refuses the URL misses it, in its own words; the other is set up", () =>
    Effect.gen(function*() {
      const { heard } = yield* told((incoming) =>
        incoming.url.host === "sonarr:8989" && incoming.method === "POST"
          ? {
            status: 400,
            json: [{ propertyName: "Url", errorMessage: "Unable to send test message: Connection refused" }]
          }
          : accepts(incoming)
      )
      expect(heard).toEqual([
        ["radarr", undefined],
        ["sonarr", "Unable to send test message: Connection refused"]
      ])
    }))

  it.effect("one that doesn't answer says nothing of its webhook: it may be there from before", () =>
    Effect.gen(function*() {
      const { heard } = yield* told((incoming) =>
        incoming.url.host === "radarr:7878" ? { unreachable: true } : accepts(incoming)
      )
      expect(heard).toEqual([["sonarr", undefined]])
    }))

  it.effect("one that didn't answer at start is asked again every minute, until it answers", () =>
    Effect.gen(function*() {
      let down = true
      const { heard, seen } = yield* told(
        (incoming) => down && incoming.url.host === "radarr:7878" ? { unreachable: true } : accepts(incoming),
        {},
        Effect.gen(function*() {
          yield* TestClock.adjust("1 minute")
          down = false
          yield* TestClock.adjust("1 minute")
          // Answered: not asked again.
          yield* TestClock.adjust("5 minutes")
        })
      )
      expect(heard).toEqual([["sonarr", undefined], ["radarr", undefined]])
      expect(seen.filter((incoming) => incoming.url.host === "radarr:7878" && incoming.method === "POST")).toHaveLength(
        1
      )
      // Sonarr answered at start: once is enough.
      expect(seen.filter((incoming) => incoming.url.host === "sonarr:8989" && incoming.method === "POST")).toHaveLength(
        1
      )
    }))

  it.effect("a service the home doesn't have has no webhook to miss, the URL set or not", () =>
    Effect.gen(function*() {
      expect((yield* told(accepts, { sonarr: null })).heard).toEqual([["radarr", undefined], ["sonarr", undefined]])
      expect((yield* told(accepts, { sonarr: null, internalUrl: null })).heard).toEqual([
        ["radarr", urlNotSet],
        ["sonarr", undefined]
      ])
    }))

  it("a refusal is what the service says of the URL, else its status, never longer than a line", () => {
    expect(refusal(400, JSON.stringify([{ errorMessage: " Unable to post to webhook " }]))).toBe(
      "Unable to post to webhook"
    )
    expect(refusal(401, "")).toBe("HTTP 401")
    expect(refusal(500, "<html>")).toBe("HTTP 500")
    expect(refusal(400, JSON.stringify([{ errorMessage: "" }]))).toBe("HTTP 400")
    const long = refusal(400, JSON.stringify([{ errorMessage: "x".repeat(500) }]))
    expect([long.length, long.endsWith("…")]).toEqual([160, true])
  })
})

describe("Seerr webhook setup", () => {
  const token = "t"
  const url = `http://quai-home:8788/webhooks/seerr?token=${token}`
  const run = (current: object) => {
    const seen: Array<Seen> = []
    const http = fakeHttp((incoming) => incoming.method === "GET" ? { json: current } : { json: {} }, seen)
    return Effect.map(
      ensureSeerrWebhook(url, token).pipe(
        Effect.provide(ServiceAuth.fromConfig.pipe(Layer.provide([configLayer(), http])))
      ),
      (result) => ({ result, seen })
    )
  }

  it.effect("takes the webhook agent when it has no URL: pending, approved and declined, with Quai's template", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* run({ enabled: false, types: 0, options: { webhookUrl: "", jsonPayload: "" } })
      expect(result).toBe("created")
      expect(seen.map((recorded) => `${recorded.method} ${recorded.url.href}`)).toEqual([
        "GET http://seerr:5055/api/v1/settings/notifications/webhook",
        "POST http://seerr:5055/api/v1/settings/notifications/webhook"
      ])
      expect(seen[0]!.headers["x-api-key"]).toBe("masked")
      const body = JSON.parse(seen[1]!.body!)
      expect(body).toMatchObject({ enabled: true, types: 2 | 4 | 64, options: { webhookUrl: url } })
      expect(JSON.parse(Buffer.from(body.options.jsonPayload, "base64").toString("utf8"))).toEqual(seerrPayloadTemplate)
      expect((yield* run({ enabled: true, types: 4, options: { webhookUrl: "" } })).result).toBe("created")
      expect((yield* run({ enabled: false, types: 0 })).result).toBe("created")
    }))

  it.effect("updates it when it's already Quai's receiver", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* run({
        enabled: true,
        types: 2,
        options: { webhookUrl: "http://old-host:8788/webhooks/seerr?token=t" }
      })
      expect(result).toBe("updated")
      expect(JSON.parse(seen[1]!.body!).options.webhookUrl).toBe(url)
    }))

  it.effect("leaves someone else's webhook untouched", () =>
    Effect.gen(function*() {
      for (
        const other of ["https://hooks.example.com/seerr", "http://quai-home:8788/webhooks/seerr?token=another-home"]
      ) {
        for (const enabled of [true, false]) {
          // Turned off is still someone's: they may turn it back on.
          const { result, seen } = yield* run({ enabled, types: 222, options: { webhookUrl: other } })
          expect(result).toBe("taken")
          expect(seen.map((recorded) => recorded.method)).toEqual(["GET"])
        }
      }
    }))

  it.effect("a Seerr that refuses is a ServiceError, logged and skipped at start", () =>
    Effect.gen(function*() {
      const http = fakeHttp(() => ({ status: 401, json: { message: "Unauthorized" } }))
      const error = yield* Effect.flip(
        ensureSeerrWebhook(url, token).pipe(
          Effect.provide(ServiceAuth.fromConfig.pipe(Layer.provide([configLayer(), http])))
        )
      )
      expect(error).toMatchObject({
        _tag: "ServiceError",
        service: "seerr",
        message: "could not set up the webhook: HTTP 401"
      })
      expect(inLanguage(error.message, "fr")).toBe("le webhook n'a pas pu être mis en place\u00a0: HTTP 401")
    }))
})

describe("what Quai asks Sonarr for", () => {
  it("a series added and deleted, as Sonarr names them; nothing of Radarr's", () => {
    const body = webhookBody("sonarr", "http://quai-home:8788/webhooks/sonarr")
    expect(body).toMatchObject({ onSeriesAdd: true, onSeriesDelete: true })
    expect(body).not.toHaveProperty("onMovieDelete")
  })
})
