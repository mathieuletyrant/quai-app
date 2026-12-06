import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings } from "@quai/api"
import { AlertActions } from "@quai/domain/alerts/AlertActions.ts"
import { Alerts } from "@quai/domain/alerts/Alerts.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import {
  arrHealthStates,
  arrHealthWatchId,
  arrIndexerStatusWatchId,
  arrIndexersWatchId,
  type ArrReadings,
  type ArrService,
  type HealthCheck,
  healthCheckedAfter,
  testAgainCalls
} from "@quai/domain/integrations/arrHealth.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import {
  type ArrIndexer,
  type IndexerStatus,
  indexerWhat,
  prowlarrIdOf,
  type Readout
} from "@quai/domain/integrations/indexerAlert.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect } from "effect"
import { makeFakeHome, recordedHome } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

/** An iPhone paired with the *arr health on, from warnings up: what is raised is its alert, and watched. */
const anIphone = (arrHealth: { enabled: boolean; level: "warning" | "error" } = { enabled: true, level: "warning" }) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const paired = yield* devices.pair({ code, name: "Mathieu", apnsEnvironment: "development" })
    if (paired._tag === "None") return yield* Effect.die("pairing failed")
    yield* devices.setPreferences(paired.value.deviceId, { alerts: { ...defaultAlertSettings, arrHealth } })
    yield* (yield* Hub).sync
    return paired.value.deviceId
  })

const now = Date.parse("2026-11-29T12:00:00Z")
const later = "2026-11-29T18:00:00Z"
const earlier = "2026-11-29T11:00:00Z"

/** What each *arr says when an indexer fails, as the real ones word it. */
const failing = (service: ArrService, name: string): HealthCheck => ({
  source: "IndexerLongTermStatusCheck",
  type: "error",
  message: `Indexers unavailable due to failures for more than 6 hours: ${
    service === "prowlarr" ? name : `${name} (Prowlarr)`
  }`
})
const downloadClient: HealthCheck = {
  source: "DownloadClientCheck",
  type: "error",
  message: "Unable to communicate with Transmission. Connection refused (transmission:9091)"
}

/** Prowlarr's indexers, and the same as Prowlarr syncs them to Radarr and Sonarr (their own ids). */
const prowlarrIndexers: ReadonlyArray<ArrIndexer> = [
  { id: 5, name: "C411", fields: [{ name: "definitionFile", value: "c411" }] },
  { id: 6, name: "TR4KER", fields: [{ name: "definitionFile", value: "tr4ker" }] }
]
const synced = (id: number, prowlarrId: number, name: string): ArrIndexer => ({
  id,
  name: `${name} (Prowlarr)`,
  fields: [{ name: "baseUrl", value: `http://prowlarr:9696/${prowlarrId}/` }, { name: "apiPath", value: "/api" }]
})
const arrIndexers: ReadonlyArray<ArrIndexer> = [
  synced(1, 5, "C411"),
  synced(2, 6, "TR4KER"),
  {
    id: 3,
    name: "My Jackett",
    fields: [{ name: "baseUrl", value: "http://jackett:9117/api/v2.0/indexers/all/results/torznab/" }]
  }
]
const indexersOf = (service: ArrService) => service === "prowlarr" ? prowlarrIndexers : arrIndexers
/** C411's id in each *arr. */
const c411 = (service: ArrService) => service === "prowlarr" ? 5 : 1

const statuses = (...ids: ReadonlyArray<number>): ReadonlyArray<IndexerStatus> =>
  ids.map((indexerId) => ({ indexerId, disabledTill: later }))

const allThree: ReadonlyArray<ArrService> = ["radarr", "sonarr", "prowlarr"]

/** Each *arr's health and statuses; their indexer lists read. */
const readingsOf = (
  health: Partial<Record<ArrService, ReadonlyArray<HealthCheck>>>,
  failingIds: Partial<Record<ArrService, ReadonlyArray<IndexerStatus>>>
): ArrReadings => ({
  health: new Map(Object.entries(health) as Array<[ArrService, ReadonlyArray<HealthCheck>]>),
  statuses: new Map(allThree.map((service) => [service, failingIds[service] ?? []])),
  indexers: new Map(allThree.map((service) => [service, indexersOf(service)]))
})

/** The states, the *arrs reached being those read unless said. */
const states = (readings: ArrReadings, services: ReadonlyArray<string> = [...readings.health.keys()]) =>
  arrHealthStates(readings, { services, now }).map((state) => [
    state.scope,
    state.raised.map((raised) =>
      raised.source === undefined
        ? [raised.what, raised.title, raised.detail]
        : [raised.what, raised.title, raised.detail, raised.source]
    )
  ])

const radarrOwn = (message: string) => ["IndexerLongTermStatusCheck", "Radarr reports a problem", message]

describe("indexer alerts", () => {
  it("an indexer failing in Prowlarr, Radarr and Sonarr is one alert, about Prowlarr, named as Prowlarr names it", () => {
    const readings = readingsOf(
      {
        radarr: [failing("radarr", "C411"), downloadClient],
        sonarr: [failing("sonarr", "C411")],
        prowlarr: [failing("prowlarr", "C411")]
      },
      { radarr: statuses(c411("radarr")), sonarr: statuses(c411("sonarr")), prowlarr: statuses(c411("prowlarr")) }
    )
    expect(states(readings)).toEqual([
      ["radarr", [["DownloadClientCheck", "Radarr reports a problem", downloadClient.message]]],
      ["sonarr", []],
      ["prowlarr", []],
      ["indexers", [["prowlarr-5", "C411 is failing", "Unavailable in Prowlarr, Radarr and Sonarr", "prowlarr"]]]
    ])
  })

  it("Prowlarr recovered, Radarr still leaves it out: the alert goes on, saying so", () => {
    const readings = readingsOf(
      { radarr: [failing("radarr", "C411")], prowlarr: [] },
      { radarr: statuses(c411("radarr")) }
    )
    expect(states(readings).at(-1)).toEqual([
      "indexers",
      [["prowlarr-5", "C411 is failing", "Radarr can't reach it through Prowlarr", "prowlarr"]]
    ])
  })

  it("two indexers failing are two alerts, in Prowlarr's order", () => {
    const readings = readingsOf(
      { radarr: [failing("radarr", "C411, TR4KER")], prowlarr: [failing("prowlarr", "TR4KER, C411")] },
      { radarr: statuses(2, 1), prowlarr: statuses(6, 5) }
    )
    expect(states(readings).at(-1)).toEqual(["indexers", [
      ["prowlarr-5", "C411 is failing", "Unavailable in Prowlarr and Radarr", "prowlarr"],
      ["prowlarr-6", "TR4KER is failing", "Unavailable in Prowlarr and Radarr", "prowlarr"]
    ]])
  })

  it("without Prowlarr: the same indexer set up in Radarr and Sonarr (the same baseUrl) is one alert", () => {
    const nzbgeek = (id: number): ArrIndexer => ({
      id,
      name: "NZBgeek",
      implementation: "Newznab",
      fields: [{ name: "baseUrl", value: id === 1 ? "https://api.nzbgeek.info" : "https://API.nzbgeek.info/" }]
    })
    const jackett = (id: number, tracker: string): ArrIndexer => ({
      id,
      name: `${tracker} (Jackett)`,
      implementation: "Torznab",
      fields: [{ name: "baseUrl", value: `http://jackett:9117/api/v2.0/indexers/${tracker}/results/torznab/` }]
    })
    const readings: ArrReadings = {
      health: new Map([["radarr", [failing("radarr", "x")]], ["sonarr", [failing("sonarr", "x")]]]),
      statuses: new Map([["radarr", statuses(1, 2)], ["sonarr", statuses(1, 3)]]),
      indexers: new Map([
        ["radarr", [nzbgeek(1), jackett(2, "yggtorrent")]],
        ["sonarr", [nzbgeek(1), jackett(2, "yggtorrent"), jackett(3, "torrent9")]]
      ])
    }
    const [radarr, sonarr, indexers] = states(readings)
    expect([radarr, sonarr]).toEqual([["radarr", []], ["sonarr", []]])
    const raised = indexers?.[1] as ReadonlyArray<ReadonlyArray<string>>
    expect(indexers?.[0]).toBe("indexers")
    // NZBgeek in both (its baseUrl written two ways); yggtorrent left out by Radarr only, torrent9 by Sonarr only.
    expect(raised.map(([, title, detail, source]) => [title, detail, source]).sort()).toEqual([
      ["NZBgeek is failing", "Unavailable in Radarr and Sonarr", "radarr"],
      ["torrent9 (Jackett) is failing", "Unavailable in Sonarr", "sonarr"],
      ["yggtorrent (Jackett) is failing", "Unavailable in Radarr", "radarr"]
    ])
  })

  it("an indexer only one *arr has is an indexer alert about it", () => {
    const readings = readingsOf({ radarr: [failing("radarr", "My Jackett")], prowlarr: [] }, { radarr: statuses(3) })
    const [what, title, detail, source] = (states(readings).at(-1)?.[1] as ReadonlyArray<ReadonlyArray<string>>)[0]!
    expect([what?.startsWith("shared-"), title, detail, source]).toEqual([
      true,
      "My Jackett is failing",
      "Unavailable in Radarr",
      "radarr"
    ])
  })

  it("Radarr alone has no other *arr to share an indexer with: its alert, as before, and no lists watched", () => {
    const readings = readingsOf({ radarr: [failing("radarr", "C411")] }, { radarr: statuses(1) })
    expect(states(readings)).toEqual([["radarr", [radarrOwn(failing("radarr", "C411").message)]]])
  })

  it("a baseUrl ending with an id Prowlarr doesn't have is not Prowlarr's", () => {
    expect(prowlarrIdOf(synced(1, 5, "C411"), new Set([5]))).toBe(5)
    expect(prowlarrIdOf(synced(1, 5, "C411"), new Set([6]))).toBeUndefined()
    expect(prowlarrIdOf({ id: 1 }, new Set([5]))).toBeUndefined()
  })

  it("an indexer without a baseUrl is told apart by its kind and name", () => {
    const builtIn = (id: number, name: string): ArrIndexer => ({ id, name, implementation: "PassThePopcorn" })
    expect(indexerWhat("radarr", builtIn(1, "PTP"), undefined)).toEqual(
      indexerWhat("sonarr", builtIn(9, "PTP"), undefined)
    )
    expect(indexerWhat("radarr", builtIn(1, "PTP"), undefined)).not.toEqual(
      indexerWhat("radarr", builtIn(1, "Other"), undefined)
    )
  })

  it("a recovered indexer (disabledTill past or cleared) is not failing: the health a step behind says nothing", () => {
    const readings = readingsOf(
      { radarr: [failing("radarr", "C411")], prowlarr: [failing("prowlarr", "C411")] },
      { radarr: [{ indexerId: 1, disabledTill: earlier }], prowlarr: [{ indexerId: 5, disabledTill: null }] }
    )
    expect(states(readings)).toEqual([["radarr", []], ["prowlarr", []], ["indexers", []]])
  })

  it("an indexer status that names an indexer since deleted says nothing", () => {
    const readings = readingsOf({ radarr: [], prowlarr: [failing("prowlarr", "Gone")] }, { prowlarr: statuses(99) })
    expect(states(readings).at(-1)).toEqual(["indexers", []])
  })

  it("lists not read yet: an *arr reporting an indexer failing says nothing yet, the others as ever", () => {
    const readings: ArrReadings = {
      health: new Map([["radarr", [failing("radarr", "C411"), downloadClient]], ["prowlarr", [
        failing("prowlarr", "C411")
      ]]]),
      statuses: new Map(),
      indexers: new Map()
    }
    expect(states(readings)).toEqual([])
    const quiet: ArrReadings = { ...readings, health: new Map([["radarr", [downloadClient]], ["prowlarr", []]]) }
    expect(states(quiet)).toEqual([
      ["radarr", [["DownloadClientCheck", "Radarr reports a problem", downloadClient.message]]],
      ["prowlarr", []],
      ["indexers", []]
    ])
  })

  it("lists an *arr doesn't answer: its alert says what it says, as before", () => {
    const readings: ArrReadings = {
      ...readingsOf({ radarr: [failing("radarr", "C411")], prowlarr: [failing("prowlarr", "C411")] }, {
        prowlarr: statuses(5)
      }),
      statuses: new Map<ArrService, Readout<ReadonlyArray<IndexerStatus>>>([
        ["radarr", "unreadable"],
        ["prowlarr", statuses(5)]
      ])
    }
    expect(states(readings)).toEqual([
      ["radarr", [radarrOwn(failing("radarr", "C411").message)]],
      ["prowlarr", []],
      ["indexers", [["prowlarr-5", "C411 is failing", "Unavailable in Prowlarr", "prowlarr"]]]
    ])
  })

  it("an *arr reached but not answering (Prowlarr down): the indexer alerts stay as they are", () => {
    const readings = readingsOf({ radarr: [failing("radarr", "C411")] }, { radarr: statuses(1) })
    expect(states(readings, allThree)).toEqual([["radarr", []]])
  })

  it("an indexer alert has the highest level of the checks reporting it: each iPhone compares it with its own", () => {
    const warning = { ...failing("prowlarr", "C411"), type: "warning" }
    const levels = (readings: ArrReadings) =>
      arrHealthStates(readings, { services: [...readings.health.keys()], now }).at(-1)?.raised.map((raised) =>
        raised.measure
      )
    expect(levels(readingsOf({ radarr: [], prowlarr: [warning] }, { prowlarr: statuses(5) }))).toEqual([
      { _tag: "Level", level: "warning" }
    ])
    expect(levels(readingsOf({ radarr: [failing("radarr", "C411")], prowlarr: [warning] }, {
      radarr: statuses(1),
      prowlarr: statuses(5)
    }))).toEqual([{ _tag: "Level", level: "error" }])
  })

  it("each indexer alert's level comes from the *arrs where that indexer fails, not from another's checks", () => {
    const warning = { ...failing("sonarr", "TR4KER"), type: "warning" }
    const readings = readingsOf(
      { radarr: [failing("radarr", "C411")], sonarr: [warning], prowlarr: [] },
      { radarr: statuses(1), sonarr: statuses(2) }
    )
    const indexers = arrHealthStates(readings, { services: allThree, now }).at(-1)?.raised
    expect(indexers?.map((raised) => [raised.what, raised.measure])).toEqual([
      ["prowlarr-5", { _tag: "Level", level: "error" }],
      ["prowlarr-6", { _tag: "Level", level: "warning" }]
    ])
  })

  it("Test again on an indexer alert: each *arr reached, Prowlarr first for its own; on any other, that one alone", () => {
    const paths = (scope: string, what: string, services: ReadonlyArray<string>) =>
      testAgainCalls(scope, what, services).map((call) => `${call.service} ${call.path}`)
    expect(paths("indexers", "prowlarr-5", ["sonarr", "radarr", "prowlarr", "qbittorrent"])).toEqual([
      "prowlarr /api/v1/indexer/testall",
      "radarr /api/v3/indexer/testall",
      "sonarr /api/v3/indexer/testall"
    ])
    expect(paths("indexers", "prowlarr-5", ["prowlarr"])).toEqual(["prowlarr /api/v1/indexer/testall"])
    expect(paths("indexers", "shared-0a1b2c3d", allThree)).toEqual([
      "radarr /api/v3/indexer/testall",
      "sonarr /api/v3/indexer/testall"
    ])
    expect(paths("indexers", "nonsense", allThree)).toEqual([])
    expect(paths("radarr", "IndexerStatusCheck", allThree)).toEqual(["radarr /api/v3/indexer/testall"])
    expect(paths("prowlarr", "UpdateCheck", allThree)).toEqual([])
  })

  it("the health check runs again after Test again on Prowlarr's proxies alone", () => {
    expect(healthCheckedAfter("prowlarr", "IndexerProxyStatusCheck")).toBe("prowlarr")
    // Radarr's and Sonarr's tests clear their failures themselves.
    expect(healthCheckedAfter("radarr", "IndexerProxyStatusCheck")).toBeUndefined()
    expect(healthCheckedAfter("sonarr", "IndexerProxyStatusCheck")).toBeUndefined()
    expect(healthCheckedAfter("prowlarr", "IndexerStatusCheck")).toBeUndefined()
    expect(healthCheckedAfter("indexers", "prowlarr-5")).toBeUndefined()
  })
})

describe("indexer alerts, watched", () => {
  const titles = Effect.gen(function*() {
    const going = yield* (yield* Alerts).conditions
    return going.map((alert) => [alert.id, alert.title, alert.detail])
  })
  const indexerAlert = "arrHealth:indexers:prowlarr-5"

  const failingEverywhere = Effect.gen(function*() {
    const home = yield* makeFakeHome({ services: ["radarr", "sonarr", "prowlarr"] })
    yield* home.connect
    yield* anIphone()
    for (const service of allThree) yield* home.snapshot(arrIndexersWatchId(service), indexersOf(service))
    return home
  })

  it.effect("each *arr's indexers and statuses are watched with two *arrs reached or more, not one alone", () =>
    Effect.gen(function*() {
      const home = yield* failingEverywhere
      const watched = home.state.watches.map((watch) => `${watch.id} ${watch.path} ${watch.everySeconds}`)
      expect(watched).toContain("arr-indexer-status:radarr /api/v3/indexerstatus 300")
      expect(watched).toContain("arr-indexers:sonarr /api/v3/indexer 300")
      expect(watched).toContain("arr-indexer-status:prowlarr /api/v1/indexerstatus 300")

      const alone = yield* makeFakeHome({ services: ["radarr"] })
      yield* alone.connect
      yield* anIphone()
      expect(alone.state.watches.map((watch) => watch.id).filter((id) => id.startsWith("arr-indexer"))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("however the readings arrive, one alert starts, follows who reports it, and ends when the last one recovers", () =>
    Effect.gen(function*() {
      const home = yield* failingEverywhere
      const blocked = (id: number) => statuses(id)
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      // Radarr's health first, its statuses after: nothing until they agree, then the alert.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      yield* home.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "C411")])
      expect(yield* titles).toEqual([])
      yield* home.snapshot(arrIndexerStatusWatchId("radarr"), blocked(1))
      // Prowlarr's statuses not read yet either: still nothing, then the alert, once.
      expect(yield* titles).toEqual([])
      yield* home.snapshot(arrIndexerStatusWatchId("prowlarr"), blocked(5))
      expect(yield* titles).toEqual([[indexerAlert, "C411 is failing", "Unavailable in Prowlarr and Radarr"]])
      // Sonarr's statuses, then its health: the same alert, its text following.
      yield* home.snapshot(arrIndexerStatusWatchId("sonarr"), blocked(1))
      yield* home.snapshot(arrHealthWatchId("sonarr"), [failing("sonarr", "C411")])
      expect(yield* titles).toEqual([[indexerAlert, "C411 is failing", "Unavailable in Prowlarr, Radarr and Sonarr"]])
      // Prowlarr recovers; Radarr and Sonarr still leave it out.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [])
      yield* home.snapshot(arrIndexerStatusWatchId("prowlarr"), [])
      expect(yield* titles).toEqual([[
        indexerAlert,
        "C411 is failing",
        "Radarr and Sonarr can't reach it through Prowlarr"
      ]])
      yield* home.snapshot(arrHealthWatchId("radarr"), [])
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      expect(yield* titles).toEqual([])

      // One start and one end in the journal, nothing per *arr.
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => [entry.kind, entry.text]))
        .toEqual([
          ["alert.raised", "C411 is failing: Unavailable in Prowlarr and Radarr"],
          ["alert.over", "C411 works again"]
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an *arr not answering (Prowlarr down): the indexer alerts stay as they are until it answers again", () =>
    Effect.gen(function*() {
      const home = yield* failingEverywhere
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      yield* home.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "C411")])
      yield* home.snapshot(arrIndexerStatusWatchId("radarr"), statuses(1))
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      yield* home.snapshot(arrIndexerStatusWatchId("prowlarr"), statuses(5))
      expect((yield* titles).map(([id]) => id)).toEqual([indexerAlert])
      // Prowlarr stops answering, and Radarr marks every indexer of Prowlarr's failing: no new alert, none ended.
      yield* home.failWatch(arrHealthWatchId("prowlarr"))
      yield* home.snapshot(arrIndexerStatusWatchId("radarr"), statuses(1, 2))
      yield* home.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "C411, TR4KER")])
      expect(yield* titles).toEqual([[indexerAlert, "C411 is failing", "Unavailable in Prowlarr and Radarr"]])
      // Back: what it says counts again.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      expect((yield* titles).map(([id]) => id)).toEqual([indexerAlert, "arrHealth:indexers:prowlarr-6"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("statuses an *arr doesn't serve (404): its own alert, as before", () =>
    Effect.gen(function*() {
      const home = yield* failingEverywhere
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [])
      yield* home.snapshot(arrIndexerStatusWatchId("prowlarr"), [])
      yield* home.snapshot(arrIndexerStatusWatchId("radarr"), { message: "NotFound" }, 404)
      yield* home.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "C411")])
      expect(yield* titles).toEqual([[
        "arrHealth:radarr:IndexerLongTermStatusCheck",
        "Radarr reports a problem",
        failing("radarr", "C411").message
      ]])
      // A 5xx passes: what was read stays.
      yield* home.snapshot(arrIndexerStatusWatchId("radarr"), "oops", 500)
      expect((yield* titles).map(([id]) => id)).toEqual(["arrHealth:radarr:IndexerLongTermStatusCheck"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Prowlarr, Radarr and Sonarr's shared indexer is one alert, and Test again has both test theirs", () =>
    Effect.gen(function*() {
      const nzbgeek = [{
        id: 4,
        name: "NZBgeek",
        implementation: "Newznab",
        fields: [{ name: "baseUrl", value: "https://api.nzbgeek.info" }]
      }]
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: recordedHome({
          "radarr POST /api/v3/indexer/testall": { json: [] },
          "sonarr POST /api/v3/indexer/testall": { json: [] }
        })
      })
      yield* home.connect
      yield* anIphone()
      for (const service of ["radarr", "sonarr"] as const) {
        yield* home.snapshot(arrIndexersWatchId(service), nzbgeek)
        yield* home.snapshot(arrIndexerStatusWatchId(service), statuses(4))
        yield* home.snapshot(arrHealthWatchId(service), [failing(service, "NZBgeek")])
      }
      const active = yield* (yield* Alerts).conditions
      expect(active.map((alert) => [alert.title, alert.detail, alert.source])).toEqual([[
        "NZBgeek is failing",
        "Unavailable in Radarr and Sonarr",
        "radarr"
      ]])
      yield* (yield* AlertActions).testAgain(active[0]!.id)
      expect(home.calls.filter((call) => call.method === "POST").map((call) => `${call.service} ${call.path}`)).toEqual(
        [
          "radarr /api/v3/indexer/testall",
          "sonarr /api/v3/indexer/testall"
        ]
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("after a restart, an *arr's own indexer alert doesn't end before its lists are read", () =>
    Effect.gen(function*() {
      const own = "arrHealth:radarr:IndexerLongTermStatusCheck"
      const stored = [{
        id: own,
        kind: "arrHealth",
        scope: "radarr",
        title: "Radarr reports a problem",
        detail: failing("radarr", "C411").message,
        over: "Radarr: fixed",
        actions: ["testAgain"],
        since: 0
      }]
      // Quai Home restarted with an alert of Radarr's own going: Radarr's lists are read anew.
      const restarted = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      restarted.documents.set("alerts/active", stored)
      yield* restarted.connect
      yield* anIphone()
      yield* restarted.snapshot(arrHealthWatchId("sonarr"), [])
      yield* restarted.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "C411")])
      expect((yield* titles).map(([id]) => id)).toEqual([own])
      // Its statuses served nowhere (404): still its own alert, never ended.
      yield* restarted.snapshot(arrIndexerStatusWatchId("radarr"), { message: "NotFound" }, 404)
      yield* restarted.snapshot(arrIndexersWatchId("radarr"), arrIndexers)
      expect((yield* titles).map(([id]) => id)).toEqual([own])
      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind.startsWith("alert."))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("notified to nobody, still watched: the alert shows in the app", () =>
    Effect.gen(function*() {
      const home = yield* failingEverywhere
      const devices = yield* Devices
      for (const device of yield* devices.list) {
        yield* devices.setPreferences(device.id, {
          alerts: { ...defaultAlertSettings, arrHealth: { enabled: false, level: "error" } }
        })
      }
      yield* (yield* Hub).sync
      expect(home.state.watches.map((watch) => watch.id).filter((id) => id.startsWith("arr-"))).not.toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
