import { describe, expect, it } from "@effect/vitest"
import { inLanguage, say } from "@quai/api"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Containers, containersOf } from "../src/Containers.ts"
import { ServiceSettings } from "../src/ServiceSettings.ts"
import { configLayer, NodeFileSystem, tempDir, testConfig } from "./config.ts"
import { fakeHttp, type Seen } from "./fakeHttp.ts"

const docker = "http://docker:2375"

/** A container as Docker lists it. */
const listed = (
  name: string,
  more: { readonly service?: string; readonly aliases?: ReadonlyArray<string>; readonly address?: string } = {}
) => ({
  Names: [`/${name}`],
  Labels: more.service === undefined ? {} : { "com.docker.compose.service": more.service },
  NetworkSettings: {
    Networks: { bridge: { IPAddress: more.address ?? "", Aliases: more.aliases ?? null } }
  }
})

const only = { ...testConfig, sonarr: null, jellyfin: null, reclaimerr: null, seerr: null, cleanuparr: null }

describe("each service's container, from its address", () => {
  it("the container named as the address's host, whatever the case", () => {
    const endpoints = { ...only, radarr: { ...testConfig.radarr, url: "http://Radarr_Server_1:7878/radarr" } }
    expect([...containersOf(endpoints, [listed("radarr_server_1"), listed("other")])]).toEqual([
      ["radarr", "radarr_server_1"]
    ])
  })

  it("each instance of a download client has its own", () => {
    const laterInstances = { "qbittorrent-2": { url: "http://qbit-second:8080", username: null, password: null } }
    expect([...containersOf({ ...only, radarr: null, prowlarr: null, laterInstances }, [
      listed("qbittorrent"),
      listed("qbit-second")
    ])]).toEqual([["qbittorrent", "qbittorrent"], ["qbittorrent-2", "qbit-second"]])
  })

  it("a container named with capitals is found too: a URL's host has none", () => {
    const endpoints = { ...only, radarr: { ...testConfig.radarr, url: "http://Radarr:7878" } }
    expect([...containersOf(endpoints, [listed("Radarr")])]).toEqual([["radarr", "Radarr"]])
  })

  it("never Quai Home's own container, which its hostname names", () => {
    const endpoints = { ...only, radarr: { ...testConfig.radarr, url: "http://quai-home:8788" } }
    const own = { ...listed("quai-home"), Id: "0123456789abcdef" }
    expect([...containersOf(endpoints, [own], "0123456789ab")]).toEqual([])
    expect([...containersOf(endpoints, [own], "quai-home")]).toEqual([])
    expect([...containersOf(endpoints, [own], "another")]).toEqual([["radarr", "quai-home"]])
    expect([...containersOf(endpoints, [own])]).toEqual([["radarr", "quai-home"]])
  })

  it("the one of the Compose service, the alias or the address the host is", () => {
    const containers = [
      listed("stack-radarr-1", { service: "radarr" }),
      listed("stack-qb-1", { aliases: ["qbittorrent", "qb"] }),
      listed("stack-prowlarr-1", { address: "172.18.0.7" })
    ]
    const endpoints = { ...only, prowlarr: { ...testConfig.prowlarr, url: "http://172.18.0.7:9696" } }
    expect(Object.fromEntries(containersOf(endpoints, containers))).toEqual({
      radarr: "stack-radarr-1",
      qbittorrent: "stack-qb-1",
      prowlarr: "stack-prowlarr-1"
    })
  })

  it("none for a host no container answers to, an address that is no URL, a service not set", () => {
    const endpoints = { ...only, radarr: { ...testConfig.radarr, url: "radarr" }, prowlarr: null }
    expect([...containersOf(endpoints, [listed("radarr"), listed("sonarr"), listed("prowlarr")])]).toEqual([])
    expect([...containersOf(only, [])]).toEqual([])
  })

  it("none for a host two containers answer to", () => {
    const twice = [listed("a-radarr-1", { service: "radarr" }), listed("b-radarr-1", { service: "radarr" })]
    expect(containersOf(only, twice).has("radarr")).toBe(false)
  })

  it("none for a container two services' addresses name: a download client behind its VPN's", () => {
    const endpoints = {
      ...only,
      gluetun: { url: "http://gluetun:8000", apiKey: testConfig.radarr.apiKey },
      qbittorrent: { ...testConfig.qbittorrent, url: "http://gluetun:8080" }
    }
    expect([...containersOf(endpoints, [listed("gluetun"), listed("radarr")])]).toEqual([["radarr", "radarr"]])
  })
})

type Route = Parameters<typeof fakeHttp>[0]

/** Quai Home's `Containers`, Docker answering from `route`. */
const containersOn = (route: Route, seen: Array<Seen> = [], dockerUrl: string | null = docker) =>
  Containers.layer.pipe(
    Layer.provide(fakeHttp(route, seen)),
    Layer.provide(
      Layer.effect(ServiceSettings, Effect.flatMap(tempDir, (dir) => ServiceSettings.make(join(dir, "services.json"))))
    ),
    Layer.provide([configLayer({ ...only, dockerUrl }), NodeFileSystem.layer])
  )

const list = { json: [listed("radarr"), listed("prowlarr"), listed("quai-home")] }
const recordedList = { text: readFileSync(new URL("./fixtures/docker/containers.json", import.meta.url), "utf8") }

describe("Docker's own list, as recorded", () => {
  it("is read: the container of a service set at its name is found", () => {
    const recorded = JSON.parse(
      readFileSync(new URL("./fixtures/docker/containers.json", import.meta.url), "utf8")
    ) as Parameters<typeof containersOf>[1]
    const endpoints = { ...only, radarr: { ...testConfig.radarr, url: "http://mathieu-quai_web_1:3000" } }
    expect([...containersOf(endpoints, recorded)]).toEqual([["radarr", "mathieu-quai_web_1"]])
  })
})

describe("a container another goes out through", () => {
  it("is nobody's: a download client reached at its VPN's container, which Quai doesn't know as Gluetun", () => {
    const vpn = { ...listed("vpn"), Id: "abc123" }
    const client = { ...listed("qbittorrent-behind"), Id: "def456", HostConfig: { NetworkMode: "container:abc123" } }
    const endpoints = { ...only, qbittorrent: { ...testConfig.qbittorrent, url: "http://vpn:8080" } }
    expect([...containersOf(endpoints, [vpn, client, listed("radarr")])]).toEqual([["radarr", "radarr"]])
    // Named, as `docker run --network container:vpn` does, or by the start of its id.
    for (const mode of ["container:vpn", "container:abc"]) {
      const behind = { ...client, HostConfig: { NetworkMode: mode } }
      expect([...containersOf(endpoints, [vpn, behind])]).toEqual([])
    }
  })
})

describe("Docker, asked by Quai Home", () => {
  it.effect("every container is listed, a stopped one too, and the services' are found", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const containers = yield* Containers
      expect(yield* containers.found).toEqual(["radarr", "prowlarr"])
      expect(yield* containers.state).toMatchObject({ _tag: "Answering" })
      expect(seen.map((request) => `${request.method} ${request.url.href}`)).toEqual([
        "GET http://docker:2375/containers/json?all=true"
      ])
    }).pipe(Effect.provide(containersOn(() => list, seen)))
  })

  it.effect("Docker's own answer, as recorded, is read", () =>
    Effect.gen(function*() {
      expect(yield* (yield* Containers).state).toEqual({ _tag: "Answering", containers: new Map() })
    }).pipe(Effect.provide(containersOn(() => recordedList))))

  it.effect("what it listed is kept 20 seconds: the Services screen asks at every read", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const containers = yield* Containers
      yield* containers.found
      yield* TestClock.adjust("19 seconds")
      yield* containers.found
      expect(seen).toHaveLength(1)
      yield* TestClock.adjust("2 seconds")
      yield* containers.found
      expect(seen).toHaveLength(2)
    }).pipe(Effect.provide(containersOn(() => list, seen)))
  })

  it.effect("a restart is one POST to the service's container, by its name", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      yield* (yield* Containers).restart("radarr")
      expect(seen.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
        "GET /containers/json",
        "POST /containers/radarr/restart"
      ])
    }).pipe(Effect.provide(containersOn((request) => request.method === "GET" ? list : { status: 204 }, seen)))
  })

  it.effect("a restart Docker refuses fails with its reason; one its proxy refuses, with the proxy's word", () =>
    Effect.gen(function*() {
      const refusedBy = (answer: ReturnType<Route>) =>
        Effect.flip(Effect.flatMap(Effect.service(Containers), (containers) => containers.restart("radarr"))).pipe(
          Effect.provide(containersOn((request) => request.method === "GET" ? list : answer))
        )
      expect(yield* refusedBy({ status: 409, json: { message: "container is marked for removal" } })).toMatchObject({
        reason: "failed",
        message: "container is marked for removal"
      })
      // Gone since it was listed: said without its name.
      const gone = yield* refusedBy({ status: 404, json: { message: "No such container: radarr" } })
      expect(inLanguage(gone.message, "en")).toBe("no container found")
      // A proxy's page is no reason: cut.
      expect((yield* refusedBy({ status: 502, text: "x".repeat(5000) })).message).toHaveLength(200)
      expect((yield* refusedBy({ status: 403, text: "Forbidden\n" })).message).toBe("Forbidden")
      expect((yield* refusedBy({ status: 500, text: "" })).message).toBe("HTTP 500")
      expect(inLanguage((yield* refusedBy({ unreachable: true })).message, "fr")).toBe("injoignable")
    }))

  it.effect("Docker silent for 3 seconds when asked its list: not answering, timed out", () =>
    Effect.gen(function*() {
      const state = yield* Effect.forkChild((yield* Containers).state)
      yield* TestClock.adjust("3 seconds")
      expect(yield* Fiber.join(state)).toEqual({ _tag: "NotAnswering", reason: say("calls.timedOut") })
    }).pipe(Effect.provide(containersOn(() => ({ ...list, delay: "1 minute" })))))

  it.effect("a restart Docker doesn't end within 40 seconds: timed out, before the app's request is", () =>
    Effect.gen(function*() {
      const containers = yield* Containers
      const restart = yield* Effect.forkChild(Effect.flip(containers.restart("radarr")))
      yield* TestClock.adjust("40 seconds")
      expect(inLanguage((yield* Fiber.join(restart)).message, "en")).toBe("timed out")
    }).pipe(
      Effect.provide(containersOn((request) => request.method === "GET" ? list : { status: 204, delay: "5 minutes" }))
    ))

  it.effect("no container found for the service: nothing is asked of Docker", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const refused = yield* Effect.flip((yield* Containers).restart("qbittorrent"))
      expect(inLanguage(refused.message, "en")).toBe("no container found")
      expect(seen.filter((request) => request.method === "POST")).toEqual([])
    }).pipe(Effect.provide(containersOn(() => list, seen)))
  })

  it.effect("Docker not answering, or answering no list: no container, and why", () =>
    Effect.gen(function*() {
      const stateOn = (route: Route) =>
        Effect.flatMap(Effect.service(Containers), (containers) => Effect.all([containers.state, containers.found]))
          .pipe(
            Effect.provide(containersOn(route))
          )
      expect(yield* stateOn(() => ({ unreachable: true }))).toEqual([
        { _tag: "NotAnswering", reason: say("serviceAuth.unreachable") },
        []
      ])
      expect(yield* stateOn(() => ({ status: 403, text: "Forbidden" }))).toEqual([
        { _tag: "NotAnswering", reason: "Forbidden" },
        []
      ])
      expect(yield* stateOn(() => ({ json: { message: "not a list" } }))).toEqual([
        { _tag: "NotAnswering", reason: say("calls.unreadable") },
        []
      ])
    }))

  it.effect("QUAI_DOCKER_URL not set: no container, no restart, and nothing is asked", () => {
    const seen: Array<Seen> = []
    return Effect.gen(function*() {
      const containers = yield* Containers
      expect(yield* containers.state).toEqual({ _tag: "NotSet" })
      expect(yield* containers.found).toEqual([])
      expect(inLanguage((yield* Effect.flip(containers.restart("radarr"))).message, "fr")).toBe(
        "aucun conteneur trouvé"
      )
      expect(seen).toEqual([])
    }).pipe(Effect.provide(containersOn(() => list, seen, null)))
  })
})
