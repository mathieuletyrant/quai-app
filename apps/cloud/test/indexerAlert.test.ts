import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguageDeep } from "@quai/api"
import { AlertActions } from "@quai/domain/alerts/AlertActions.ts"
import { Alerts } from "@quai/domain/alerts/Alerts.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import {
  arrHealthStates,
  arrHealthWatchId,
  type ArrReadings,
  type ArrService,
  type HealthCheck,
  healthCheckedAfter,
  prowlarrIndexerStatusWatchId,
  prowlarrIndexersWatchId,
  testAgainCalls
} from "@quai/domain/integrations/arrHealth.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import {
  indexerAlerts,
  type IndexerReadings,
  type IndexerStatus,
  type ProwlarrIndexer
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

/** Prowlarr's indexers: C411 is 5, TR4KER 6. */
const prowlarrIndexers: ReadonlyArray<ProwlarrIndexer> = [
  { id: 5, name: "C411", definitionName: "c411" },
  { id: 6, name: "TR4KER", definitionName: "tr4ker" }
]

const statuses = (...ids: ReadonlyArray<number>): ReadonlyArray<IndexerStatus> =>
  ids.map((indexerId) => ({ indexerId, disabledTill: later }))

const allThree: ReadonlyArray<ArrService> = ["radarr", "sonarr", "prowlarr"]

/** Each *arr's health, and Prowlarr's lists (its indexers read, these left out). */
const readingsOf = (
  health: Partial<Record<ArrService, ReadonlyArray<HealthCheck>>>,
  prowlarr: IndexerReadings = { statuses: [], indexers: prowlarrIndexers }
): ArrReadings => ({
  health: new Map(Object.entries(health) as Array<[ArrService, ReadonlyArray<HealthCheck>]>),
  prowlarr
})
const leftOut = (...ids: ReadonlyArray<number>): IndexerReadings => ({
  statuses: statuses(...ids),
  indexers: prowlarrIndexers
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
const sonarrOwn = (message: string) => ["IndexerLongTermStatusCheck", "Sonarr reports a problem", message]
const prowlarrOwn = (message: string) => ["IndexerLongTermStatusCheck", "Prowlarr reports a problem", message]

describe("indexer alerts", () => {
  it("an indexer Prowlarr leaves out is one alert, named as Prowlarr names it; Radarr's and Sonarr's checks stay theirs", () => {
    const readings = readingsOf(
      {
        radarr: [failing("radarr", "C411"), downloadClient],
        sonarr: [failing("sonarr", "C411")],
        prowlarr: [failing("prowlarr", "C411")]
      },
      leftOut(5)
    )
    expect(states(readings)).toEqual([
      ["radarr", [
        radarrOwn(failing("radarr", "C411").message),
        ["DownloadClientCheck", "Radarr reports a problem", downloadClient.message]
      ]],
      ["sonarr", [sonarrOwn(failing("sonarr", "C411").message)]],
      ["prowlarr", []],
      ["indexers", [["prowlarr-5", "C411 is failing", "Unavailable in Prowlarr", "prowlarr"]]]
    ])
  })

  it("two indexers failing are two alerts, by their id in Prowlarr", () => {
    const readings = readingsOf({ prowlarr: [failing("prowlarr", "TR4KER, C411")] }, leftOut(6, 5))
    expect(states(readings)).toEqual([["prowlarr", []], ["indexers", [
      ["prowlarr-5", "C411 is failing", "Unavailable in Prowlarr", "prowlarr"],
      ["prowlarr-6", "TR4KER is failing", "Unavailable in Prowlarr", "prowlarr"]
    ]]])
  })

  it("an indexer alert in French: failing, unavailable in Prowlarr, then working again", () => {
    const [alert] = inLanguageDeep(indexerAlerts([{ what: "prowlarr-5", name: "C411" }]), "fr")
    expect([alert?.title, alert?.detail, alert?.over]).toEqual([
      "C411 est en échec",
      "Indisponible dans Prowlarr",
      "C411 fonctionne de nouveau"
    ])
  })

  it("an indexer disabled while left out is no alert: nothing searches it", () => {
    const readings = readingsOf({ prowlarr: [failing("prowlarr", "C411, TR4KER")] }, {
      statuses: statuses(5, 6),
      indexers: prowlarrIndexers.map((indexer) => ({ ...indexer, enable: indexer.id !== 5 }))
    })
    expect(states(readings)).toEqual([["prowlarr", []], ["indexers", [
      ["prowlarr-6", "TR4KER is failing", "Unavailable in Prowlarr", "prowlarr"]
    ]]])
  })

  it("without Prowlarr: Radarr's and Sonarr's indexer checks are their own alerts, nothing more", () => {
    const readings = readingsOf({ radarr: [failing("radarr", "NZBgeek")], sonarr: [failing("sonarr", "NZBgeek")] })
    expect(states(readings)).toEqual([
      ["radarr", [radarrOwn(failing("radarr", "NZBgeek").message)]],
      ["sonarr", [sonarrOwn(failing("sonarr", "NZBgeek").message)]],
      // No Prowlarr to name an indexer: none is an indexer alert (one of before ends).
      ["indexers", []]
    ])
  })

  it("a recovered indexer (disabledTill past or cleared) is not failing: the health a step behind says nothing", () => {
    const readings = readingsOf({ prowlarr: [failing("prowlarr", "C411, TR4KER")] }, {
      statuses: [{ indexerId: 5, disabledTill: earlier }, { indexerId: 6, disabledTill: null }],
      indexers: prowlarrIndexers
    })
    expect(states(readings)).toEqual([["prowlarr", []], ["indexers", []]])
  })

  it("an indexer status that names an indexer since deleted says nothing", () => {
    const readings = readingsOf({ prowlarr: [failing("prowlarr", "Gone")] }, leftOut(99))
    expect(states(readings).at(-1)).toEqual(["indexers", []])
  })

  it("Prowlarr's lists not read yet: its indexer checks wait, its other checks and Radarr's as ever", () => {
    const update: HealthCheck = { source: "UpdateCheck", type: "error", message: "Cannot install update" }
    const unread = { radarr: [downloadClient], prowlarr: [failing("prowlarr", "C411"), update] }
    const waiting = [
      ["radarr", [["DownloadClientCheck", "Radarr reports a problem", downloadClient.message]]],
      ["prowlarr", [["UpdateCheck", "Prowlarr reports a problem", update.message]]]
    ]
    expect(states(readingsOf(unread, {}))).toEqual(waiting)
    expect(states(readingsOf(unread, { statuses: statuses(5) }))).toEqual(waiting)
    // Prowlarr alone: the same.
    expect(states(readingsOf({ prowlarr: unread.prowlarr }, {}))).toEqual([waiting[1]])
    // No indexer failing: nothing to wait for.
    expect(states(readingsOf({ prowlarr: [] }, {}))).toEqual([["prowlarr", []], ["indexers", []]])
  })

  it("lists Prowlarr doesn't answer: its alert says what it says, as before indexer alerts", () => {
    const own = [prowlarrOwn(failing("prowlarr", "C411").message)]
    expect(states(readingsOf({ prowlarr: [failing("prowlarr", "C411")] }, { statuses: "unreadable" })))
      .toEqual([["prowlarr", own], ["indexers", []]])
    expect(
      states(readingsOf({ prowlarr: [failing("prowlarr", "C411")] }, { statuses: statuses(5), indexers: "unreadable" }))
    ).toEqual([["prowlarr", own], ["indexers", []]])
  })

  it("Prowlarr reached but not answering: its alerts and the indexer alerts stay as they are", () => {
    const readings = readingsOf({ radarr: [failing("radarr", "C411")] }, leftOut(5))
    expect(states(readings, allThree)).toEqual([["radarr", [radarrOwn(failing("radarr", "C411").message)]]])
  })

  it("an indexer alert has the highest level of Prowlarr's indexer checks: each iPhone compares it with its own", () => {
    const warning = { ...failing("prowlarr", "C411"), type: "warning" }
    const levels = (checks: ReadonlyArray<HealthCheck>) =>
      arrHealthStates(readingsOf({ prowlarr: checks }, leftOut(5)), { services: ["prowlarr"], now }).at(-1)?.raised
        .map((raised) => raised.measure)
    expect(levels([warning])).toEqual([{ _tag: "Level", level: "warning" }])
    expect(levels([warning, { ...failing("prowlarr", "C411"), source: "IndexerStatusCheck" }])).toEqual([
      { _tag: "Level", level: "error" }
    ])
  })

  it("Test again on an indexer alert: each *arr reached, Prowlarr first; on any other, that one alone", () => {
    const paths = (scope: string, what: string, services: ReadonlyArray<string>) =>
      testAgainCalls(scope, what, services).map((call) => `${call.service} ${call.path}`)
    expect(paths("indexers", "prowlarr-5", ["sonarr", "radarr", "prowlarr", "qbittorrent"])).toEqual([
      "prowlarr /api/v1/indexer/testall",
      "radarr /api/v3/indexer/testall",
      "sonarr /api/v3/indexer/testall"
    ])
    expect(paths("indexers", "prowlarr-5", ["prowlarr"])).toEqual(["prowlarr /api/v1/indexer/testall"])
    // An indexer alert of before, told apart by where Radarr and Sonarr searched: no longer one.
    expect(paths("indexers", "shared-0a1b2c3d", allThree)).toEqual([])
    expect(paths("indexers", "nonsense", allThree)).toEqual([])
    expect(paths("radarr", "IndexerStatusCheck", allThree)).toEqual(["radarr /api/v3/indexer/testall"])
    expect(paths("prowlarr", "UpdateCheck", allThree)).toEqual([])
  })

  it("the health check runs again after Test again on Prowlarr's proxies, and on a check about no provider", () => {
    expect(healthCheckedAfter("prowlarr", "IndexerProxyStatusCheck")).toBe("prowlarr")
    // Radarr's and Sonarr's tests clear their failures themselves.
    expect(healthCheckedAfter("radarr", "IndexerProxyStatusCheck")).toBeUndefined()
    expect(healthCheckedAfter("sonarr", "DownloadClientStatusCheck")).toBeUndefined()
    expect(healthCheckedAfter("prowlarr", "IndexerStatusCheck")).toBeUndefined()
    // No provider to test: only the *arr's health check says it again.
    expect(healthCheckedAfter("sonarr", "DownloadClientCheck")).toBe("sonarr")
    expect(healthCheckedAfter("radarr", "RootFolderCheck")).toBe("radarr")
    // A check without a source, told apart by its message, whatever it reads like.
    expect(healthCheckedAfter("prowlarr", "constructor")).toBe("prowlarr")
    expect(healthCheckedAfter("indexers", "prowlarr-5")).toBeUndefined()
  })
})

describe("indexer alerts, watched", () => {
  const titles = Effect.gen(function*() {
    const going = yield* (yield* Alerts).conditions
    return going.map((alert) => [alert.id, alert.title, alert.detail])
  })
  const indexerAlert = "arrHealth:indexers:prowlarr-5"

  const allReached = Effect.gen(function*() {
    const home = yield* makeFakeHome({ services: ["radarr", "sonarr", "prowlarr"] })
    yield* home.connect
    yield* anIphone()
    yield* home.snapshot(prowlarrIndexersWatchId, prowlarrIndexers)
    return home
  })

  it.effect("Prowlarr's indexers and statuses are watched, even alone; Radarr's and Sonarr's never", () =>
    Effect.gen(function*() {
      const home = yield* allReached
      const watched = home.state.watches.map((watch) => `${watch.id} ${watch.path} ${watch.everySeconds}`)
      expect(watched.filter((watch) => watch.startsWith("arr-indexer"))).toEqual([
        "arr-indexer-status:prowlarr /api/v1/indexerstatus 300",
        "arr-indexers:prowlarr /api/v1/indexer 300"
      ])

      const alone = yield* makeFakeHome({ services: ["prowlarr"] })
      yield* alone.connect
      yield* anIphone()
      expect(alone.state.watches.map((watch) => watch.id).filter((id) => id.startsWith("arr-indexer"))).toHaveLength(2)

      const without = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      yield* without.connect
      yield* anIphone()
      expect(without.state.watches.map((watch) => watch.path).filter((path) => path.includes("indexer"))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("however the readings arrive, one alert starts and ends when Prowlarr uses the indexer again", () =>
    Effect.gen(function*() {
      const home = yield* allReached
      yield* home.snapshot(arrHealthWatchId("radarr"), [])
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      // Prowlarr's health first, its statuses after: nothing until they agree, then the alert.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      expect(yield* titles).toEqual([])
      yield* home.snapshot(prowlarrIndexerStatusWatchId, statuses(5))
      expect(yield* titles).toEqual([[indexerAlert, "C411 is failing", "Unavailable in Prowlarr"]])
      // Prowlarr recovers.
      yield* home.snapshot(prowlarrIndexerStatusWatchId, [])
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [])
      expect(yield* titles).toEqual([])

      const { entries } = yield* (yield* Journal).since(undefined)
      expect(entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => [entry.kind, entry.text]))
        .toEqual([
          ["alert.raised", "C411 is failing: Unavailable in Prowlarr"],
          ["alert.over", "C411 works again"]
        ])
      expect(entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => [entry.headline, entry.subline]))
        .toEqual([["C411 is failing", "Unavailable in Prowlarr"], ["C411 works again", undefined]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Prowlarr not answering: the indexer alerts stay as they are until it answers again", () =>
    Effect.gen(function*() {
      const home = yield* allReached
      yield* home.snapshot(arrHealthWatchId("radarr"), [])
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      yield* home.snapshot(prowlarrIndexerStatusWatchId, statuses(5))
      expect((yield* titles).map(([id]) => id)).toEqual([indexerAlert])
      yield* home.failWatch(arrHealthWatchId("prowlarr"))
      yield* home.snapshot(prowlarrIndexerStatusWatchId, statuses(5, 6))
      expect((yield* titles).map(([id]) => id)).toEqual([indexerAlert])
      // Back: what it says counts again.
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411, TR4KER")])
      expect((yield* titles).map(([id]) => id)).toEqual([indexerAlert, "arrHealth:indexers:prowlarr-6"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("statuses Prowlarr doesn't serve (404): its own alert, as before; a 5xx passes", () =>
    Effect.gen(function*() {
      const home = yield* allReached
      yield* home.snapshot(prowlarrIndexerStatusWatchId, { message: "NotFound" }, 404)
      yield* home.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      expect(yield* titles).toEqual([[
        "arrHealth:prowlarr:IndexerLongTermStatusCheck",
        "Prowlarr reports a problem",
        failing("prowlarr", "C411").message
      ]])
      yield* home.snapshot(prowlarrIndexerStatusWatchId, "oops", 500)
      expect((yield* titles).map(([id]) => id)).toEqual(["arrHealth:prowlarr:IndexerLongTermStatusCheck"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Prowlarr, Test again on Radarr's indexer alert has Radarr test its indexers", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: recordedHome({ "radarr POST /api/v3/indexer/testall": { json: [] } })
      })
      yield* home.connect
      yield* anIphone()
      yield* home.snapshot(arrHealthWatchId("sonarr"), [])
      yield* home.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "NZBgeek")])
      const active = yield* (yield* Alerts).conditions
      expect(active.map((alert) => [alert.id, alert.actions])).toEqual([[
        "arrHealth:radarr:IndexerLongTermStatusCheck",
        ["testAgain"]
      ]])
      yield* (yield* AlertActions).testAgain(active[0]!.id)
      expect(home.calls.filter((call) => call.method === "POST").map((call) => `${call.service} ${call.path}`))
        .toEqual(["radarr /api/v3/indexer/testall"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("after a restart, an indexer alert of before told by Radarr's and Sonarr's lists ends once Prowlarr's are read", () =>
    Effect.gen(function*() {
      const shared = "arrHealth:indexers:shared-0a1b2c3d"
      const going = "arrHealth:indexers:prowlarr-5"
      const stored = [shared, going].map((id) => ({
        id,
        kind: "arrHealth",
        scope: "indexers",
        title: "C411 is failing",
        detail: "Unavailable in Radarr and Sonarr",
        over: "C411 works again",
        source: "radarr",
        actions: ["testAgain"],
        since: 0
      }))
      const restarted = yield* makeFakeHome({ services: ["radarr", "sonarr", "prowlarr"] })
      restarted.documents.set("alerts/active", stored)
      yield* restarted.connect
      yield* anIphone()
      yield* restarted.snapshot(arrHealthWatchId("radarr"), [])
      yield* restarted.snapshot(arrHealthWatchId("sonarr"), [])
      yield* restarted.snapshot(arrHealthWatchId("prowlarr"), [failing("prowlarr", "C411")])
      // Prowlarr's lists not read yet: both as they were.
      expect((yield* titles).map(([id]) => id)).toEqual([shared, going])
      yield* restarted.snapshot(prowlarrIndexersWatchId, prowlarrIndexers)
      yield* restarted.snapshot(prowlarrIndexerStatusWatchId, statuses(5))
      expect((yield* titles).map(([id]) => id)).toEqual([going])
    }).pipe(Effect.provide(TestApp)))

  it.effect("after a restart, an indexer alert of before ends on a home without Prowlarr too", () =>
    Effect.gen(function*() {
      const restarted = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      restarted.documents.set("alerts/active", [{
        id: "arrHealth:indexers:shared-0a1b2c3d",
        kind: "arrHealth",
        scope: "indexers",
        title: "NZBgeek is failing",
        detail: "Unavailable in Radarr and Sonarr",
        over: "NZBgeek works again",
        source: "radarr",
        actions: ["testAgain"],
        since: 0
      }])
      yield* restarted.connect
      yield* anIphone()
      yield* restarted.snapshot(arrHealthWatchId("radarr"), [failing("radarr", "NZBgeek")])
      expect((yield* titles).map(([id]) => id)).toEqual(["arrHealth:radarr:IndexerLongTermStatusCheck"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("notified to nobody, still watched: the alert shows in the app", () =>
    Effect.gen(function*() {
      const home = yield* allReached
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
