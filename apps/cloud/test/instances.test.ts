import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, inLanguage, type InstanceId, QuaiApi } from "@quai/api"
import { Alerts, alertState } from "@quai/domain/alerts/Alerts.ts"
import { plainAddress } from "@quai/domain/home/Instances.ts"
import { deviceKeyOf } from "@quai/domain/home/RequestSignature.ts"
import { makeHealthState } from "@quai/domain/integrations/health.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { iPhoneAuth } from "./iphoneAuth.ts"
import { TestApp } from "./testApp.ts"

const key = deviceKeyOf(Uint8Array.from({ length: 32 }, (_, index) => index + 1))
const everyRead = Object.values(appReads).join(",")
/** What an app from before several instances of a service reads. */
const before = Object.values(appReads).filter((read) => read !== appReads.instances).join(",")

/** A home with two qBittorrents, the second a seedbox the user named. */
const two = {
  services: ["qbittorrent", "qbittorrent-2"],
  instances: {
    qbittorrent: { address: "qbittorrent:8080" },
    "qbittorrent-2": { address: "seedbox.example:443/qbt", name: "Seedbox" }
  }
} satisfies FakeHomeOptions
const seedbox = { id: "qbittorrent-2", name: "Seedbox" }

/** An iPhone paired with a home, its requests signed. */
const phoneOn = ({ reads = everyRead, ...options }: FakeHomeOptions & { readonly reads?: string }) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code, deviceKey: key.publicKey }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["servicesTile", "transfers", "alerts", "storage"]).pipe(
      Effect.provide(iPhoneAuth(token, {
        privateKey: key.privateKey,
        change: (signed) => HttpClientRequest.setHeader(signed, appReadsHeader, reads)
      }))
    )
    return { home, ...api }
  })

const dune = "aa".repeat(20)
const andor = "bb".repeat(20)
const torrent = (hash: string, name: string) => ({
  hash,
  name,
  progress: 1,
  state: "stalledUP",
  size: 100,
  ratio: 1,
  dlspeed: 0,
  upspeed: 10,
  eta: 8_640_000,
  added_on: 1_700_000_000,
  tracker: "",
  category: "radarr",
  seeding_time: 30 * 24 * 3600,
  completion_on: 1_700_000_000,
  save_path: "/downloads"
})
const filesOf: Recording = (call) => ({
  json: [{ name: call.path.includes(dune) ? "Dune.mkv" : "Andor.mkv", size: 100 }]
})
const done = { status: 200, body: "" }

/** Dune in both qBittorrents, Andor in the seedbox alone. */
const torrents: Readonly<Record<string, Recording>> = {
  "qbittorrent GET /api/v2/torrents/info": { json: [torrent(dune, "Dune")] },
  "qbittorrent-2 GET /api/v2/torrents/info": { json: [torrent(dune, "Dune"), torrent(andor, "Andor")] },
  "qbittorrent GET /api/v2/transfer/info": { json: { dl_info_speed: 100, up_info_speed: 1 } },
  "qbittorrent-2 GET /api/v2/transfer/info": { json: { dl_info_speed: 20, up_info_speed: 2 } },
  "qbittorrent GET /api/v2/torrents/files": filesOf,
  "qbittorrent-2 GET /api/v2/torrents/files": filesOf,
  "qbittorrent POST /api/v2/torrents/delete": done,
  "qbittorrent-2 POST /api/v2/torrents/delete": done,
  "qbittorrent-2 POST /api/v2/torrents/stop": done
}

describe("Transfers, with two instances of a download client", () => {
  it.effect("one list: each torrent with the instance that has it, one in both twice; the speeds added up", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ ...two, answer: recordedHome(torrents) })
      const { torrents: listed } = yield* transfers.torrents()
      expect(listed.map((one) => [one.name, one.client, one.instance])).toEqual([
        ["Dune", "qbittorrent", { id: "qbittorrent", name: "qBittorrent" }],
        ["Dune", "qbittorrent", seedbox],
        ["Andor", "qbittorrent", seedbox]
      ])
      expect((yield* transfers.transfers()).speeds).toEqual({ down: 120, up: 3 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an action goes to the instance chosen alone, under its name in the journal", () =>
    Effect.gen(function*() {
      const { home, transfers } = yield* phoneOn({ ...two, answer: recordedHome(torrents) })
      const written = () => home.calls.filter((call) => call.method === "POST").map((call) => [call.service, call.path])
      yield* transfers.act({
        params: { action: "remove" },
        payload: { client: "qbittorrent", instance: "qbittorrent-2", hash: dune }
      })
      expect(written()).toEqual([["qbittorrent-2", "/api/v2/torrents/delete"]])
      const { entries } = yield* (yield* Journal).since(undefined)
      const removed = entries.filter((entry) => entry.kind === "transfers.remove")
      expect(removed.map((entry) => inLanguage(entry.text, "en"))).toEqual([
        "Removed a torrent with its files: Dune · Seedbox"
      ])
      // An app from before names the service alone: the first instance's torrent.
      yield* transfers.act({ params: { action: "remove" }, payload: { client: "qbittorrent", hash: dune } })
      expect(written().at(-1)).toEqual(["qbittorrent", "/api/v2/torrents/delete"])
      // Andor is in the seedbox alone.
      const error = yield* Effect.flip(
        transfers.act({ params: { action: "remove" }, payload: { client: "qbittorrent", hash: andor } })
      )
      expect(error._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("an instance not reached, or that doesn't answer, is said by its name", () =>
    Effect.gen(function*() {
      const { "qbittorrent-2 GET /api/v2/torrents/info": _, ...first } = torrents
      const { transfers } = yield* phoneOn({ ...two, answer: recordedHome(first) })
      const list = yield* transfers.torrents()
      expect(list.torrents.map((one) => one.name)).toEqual(["Dune"])
      expect([list.unavailable, list.unavailableNames]).toEqual([["qbittorrent"], ["Seedbox"]])
      const silent = yield* Effect.flip(transfers.act({
        params: { action: "pause" },
        payload: { client: "qbittorrent", instance: "qbittorrent-2", hash: dune }
      }))
      expect(silent).toMatchObject({ _tag: "TorrentActionFailed", message: "Seedbox didn't answer" })
      const gone = yield* Effect.flip(transfers.act({
        params: { action: "pause" },
        payload: { client: "qbittorrent", instance: "qbittorrent-3", hash: dune }
      }))
      expect(gone).toMatchObject({ _tag: "TorrentActionFailed", message: "qBittorrent 3 isn't reached" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before sees the first instance's torrents, and no field it doesn't know", () =>
    Effect.gen(function*() {
      const { transfers } = yield* phoneOn({ ...two, reads: before, answer: recordedHome(torrents) })
      const list = yield* transfers.torrents()
      expect(list.torrents.map((one) => one.name)).toEqual(["Dune"])
      expect(list.torrents[0]).not.toHaveProperty("instance")
      expect(list).not.toHaveProperty("unavailableNames")
    }).pipe(Effect.provide(TestApp)))

  it.effect.each([["qbittorrent-2", []], ["qbittorrent", ["qbittorrent"]]] as const)(
    "an app from before hears that a client didn't answer only of the first: %s silent",
    ([instance, said]) =>
      Effect.gen(function*() {
        const answer = Object.fromEntries(Object.entries(torrents).filter(([path]) => !path.startsWith(`${instance} `)))
        const { transfers } = yield* phoneOn({ ...two, reads: before, answer: recordedHome(answer) })
        expect((yield* transfers.torrents()).unavailable).toEqual(said)
        const tile = yield* transfers.transfers()
        expect(tile).not.toHaveProperty("silent")
      }).pipe(Effect.provide(TestApp))
  )
})

describe("Services, with two instances of a download client", () => {
  const up: Readonly<Record<string, Recording>> = {
    ...torrents,
    "qbittorrent GET /api/v2/app/version": { body: "v5.1.2" }
  }

  it.effect("each its own state and its own container; the first, unnamed, as it always was", () =>
    Effect.gen(function*() {
      const { servicesTile } = yield* phoneOn({
        ...two,
        containers: ["qbittorrent-2"],
        answer: recordedHome(
          Object.fromEntries(Object.entries(up).filter(([route]) => route.startsWith("qbittorrent ")))
        )
      })
      const { items } = yield* servicesTile.overview({ query: {} })
      expect(items.map((item) => [item.service, item.instance, item.answers, item.container !== undefined])).toEqual([
        ["qbittorrent", undefined, true, false],
        ["qbittorrent", seedbox, false, true]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the first with a name of its own says it", () =>
    Effect.gen(function*() {
      const { servicesTile } = yield* phoneOn({
        services: ["qbittorrent"],
        instances: { qbittorrent: { name: "Local" } },
        answer: recordedHome(up)
      })
      expect((yield* servicesTile.overview({ query: {} })).items.map((item) => item.instance)).toEqual([
        { id: "qbittorrent", name: "Local" }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Restart acts on the instance asked, and the journal says its name", () =>
    Effect.gen(function*() {
      const { home, servicesTile } = yield* phoneOn({
        ...two,
        containers: ["qbittorrent", "qbittorrent-2"],
        answer: recordedHome(up)
      })
      yield* servicesTile.restart({ params: { service: "qbittorrent-2" } })
      expect(home.received.filter((use) => use._tag === "ContainerRestart")).toEqual([
        { _tag: "ContainerRestart", service: "qbittorrent-2" }
      ])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.some((entry) => inLanguage(entry.text, "en").includes("Seedbox"))).toBe(true)
      for (const service of ["qbittorrent-3", "qbittorrent-10", "nothing"]) {
        expect((yield* Effect.flip(servicesTile.restart({ params: { service } })))._tag).toBe("NotFound")
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before sees the first alone", () =>
    Effect.gen(function*() {
      const { servicesTile } = yield* phoneOn({ ...two, reads: before, answer: recordedHome(up) })
      const { items } = yield* servicesTile.overview({ query: {} })
      expect(items.map((item) => item.service)).toEqual(["qbittorrent"])
      expect(items[0]).not.toHaveProperty("instance")
    }).pipe(Effect.provide(TestApp)))
})

describe("Service down, with two instances", () => {
  it("each its own alert, under its own name", () => {
    const state = makeHealthState()
    const [down] = state.observe("qbittorrent-2", false, 1000, two)
    expect(down?.raised.map((alert) => [alert.source, alert.instance, inLanguage(alert.title, "en")])).toEqual([
      ["qbittorrent", seedbox, "Seedbox isn't answering"]
    ])
    // The first answers: the seedbox is still failing.
    state.observe("qbittorrent", true, 2000, two)
    expect(state.failing(two)).toHaveLength(1)
    expect(state.failing({ services: ["qbittorrent"] })).toEqual([])
  })

  it.effect("one taken out of Quai takes its alert with it, without a word", () =>
    Effect.gen(function*() {
      const { alerts: route } = yield* phoneOn({ ...two, answer: recordedHome({}) })
      const alerts = yield* Alerts
      const [down] = makeHealthState().observe("qbittorrent-2", false, 0, two)
      yield* alerts.apply(down!)
      yield* TestClock.adjust("20 minutes")
      yield* alerts.apply(down!)
      const active = yield* route.active()
      expect(active.items.map((alert) => [alert.source, alert.instance])).toEqual([["qbittorrent", seedbox]])
      expect(active.services).toEqual(["qbittorrent"])
      // The app writes the service under the headline: which of its instances is only said there.
      const raised = (yield* (yield* Journal).since(undefined)).entries.filter((entry) => entry.kind === "alert.raised")
      expect(raised.map((entry) => inLanguage(entry.headline ?? "", "en"))).toEqual(["Seedbox isn't answering"])
      yield* alerts.reached(["qbittorrent"])
      expect((yield* alerts.active).items).toEqual([])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.some((entry) => inLanguage(entry.text, "en").includes("answers again"))).toBe(false)
      // Nothing to say of a state no service has.
      yield* alerts.apply(alertState("serviceDown", "qbittorrent-2", []))
      expect((yield* alerts.active).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("where an instance is reached, as two programs write it", () => {
  it("the same whatever its case, its port said or not, its last slash, its login", () => {
    expect(plainAddress("http://qBittorrent:8080/")).toBe("qbittorrent:8080")
    expect(plainAddress("qbittorrent:8080")).toBe("qbittorrent:8080")
    expect(plainAddress("https://seedbox.example/qbt/")).toBe("seedbox.example:443/qbt")
    expect(plainAddress("https://user:secret@seedbox.example:443/qbt")).toBe("seedbox.example:443/qbt")
    expect(plainAddress("http://seedbox.example")).toBe("seedbox.example:80")
    expect(plainAddress("http://")).toBeUndefined()
  })
})

describe("Free up space, with two instances", () => {
  /** Dune, seeded and in no library. */
  const disk: FakeHomeOptions["disk"] = { "/downloads/Dune.mkv": { id: "dune", links: 1 } }
  const list = (
    instances: FakeHomeOptions["instances"],
    routes: Readonly<Record<string, Recording>> = torrents,
    services: ReadonlyArray<InstanceId> = two.services
  ) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2026-12-07T10:00:00Z"))
      const { home, storage } = yield* phoneOn({ services, instances, disk, answer: recordedHome(routes) })
      return { home, storage, list: yield* storage.seedingOnly({ query: { read: "now" } }) }
    })

  it.effect("both here: a title seeded by both is one, its space once, taken out of each", () =>
    Effect.gen(function*() {
      const read = yield* list(two.instances)
      expect(read.list.items.map((item) => [item.id, item.sizeBytes])).toEqual([[dune, 100]])
      expect((yield* read.storage.removeSeedingOnly({ payload: { ids: [dune] } })).torrents).toBe(2)
      expect(read.home.calls.filter((call) => call.path === "/api/v2/torrents/delete").map((call) => call.service))
        .toEqual(["qbittorrent", "qbittorrent-2"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("one of them silent may hold the same files: nothing is promised", () =>
    Effect.gen(function*() {
      const { "qbittorrent-2 GET /api/v2/torrents/info": _, ...first } = torrents
      const read = yield* list(two.instances, first)
      expect([read.list.items, read.list.unavailable, read.list.unavailableNames]).toEqual([
        [],
        ["qbittorrent"],
        ["Seedbox"]
      ])
      const refused = yield* Effect.flip(read.storage.removeSeedingOnly({ payload: { ids: [dune] } }))
      expect(refused).toMatchObject({ _tag: "FreeUpSpaceFailed", message: "Seedbox didn't answer" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the seedbox's files on another server: never asked, never counted, nothing taken out of it", () =>
    Effect.gen(function*() {
      const away = {
        ...two.instances,
        "qbittorrent-2": { ...two.instances["qbittorrent-2"], filesOnAnotherServer: true }
      }
      const read = yield* list(away)
      expect(read.list.items.map((item) => item.id)).toEqual([dune])
      expect((yield* read.storage.removeSeedingOnly({ payload: { ids: [dune] } })).torrents).toBe(1)
      expect(read.home.calls.filter((call) => call.service === "qbittorrent-2")).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the only client's files on another server: nothing to list, nothing missing", () =>
    Effect.gen(function*() {
      const read = yield* list({ qbittorrent: { filesOnAnotherServer: true } }, torrents, ["qbittorrent"])
      expect([read.list.items, read.list.unavailable]).toEqual([[], []])
    }).pipe(Effect.provide(TestApp)))
})
