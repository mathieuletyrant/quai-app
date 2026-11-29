import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, type DeviceId } from "@quai/api"
import { Alerts, alertState, reconcile } from "@quai/domain/alerts/Alerts.ts"
import { letGoKey } from "@quai/domain/fixes/Fixes.ts"
import * as FixId from "@quai/domain/fixes/FixId.ts"
import { deviceKey, Devices } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import { arrHealthState, HealthChecks } from "@quai/domain/integrations/arrHealth.ts"
import { diskDetail, diskState, diskStates, mountsWatchId } from "@quai/domain/integrations/disk.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { deletionsState, deletionsWatchId } from "@quai/domain/integrations/plannedDeletionAlert.ts"
import { CandidatePage, reasonSummary } from "@quai/domain/integrations/reclaimerr.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Effect, Layer, Redacted, Schema } from "effect"
import { TestClock } from "effect/testing"
import { generateKeyPairSync } from "node:crypto"
import { makeApns } from "../src/push/ApnsClient.ts"
import { cloud, makeFakeHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { fakeApns } from "./push/fakeApns.ts"

const keyPem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
  .export({ type: "pkcs8", format: "pem" }).toString()

const radarrDown = alertState("serviceDown", "radarr", [{
  what: "down",
  title: "Radarr isn't answering",
  detail: "No answer for 5 minutes",
  over: "Radarr answers again"
}])
const tera = 1e12
const diskAt = (
  percent: number
) => [{ path: "/", freeSpace: 1e9, totalSpace: 2e9 }, {
  path: "/downloads",
  freeSpace: percent * 2e10,
  totalSpace: 2 * tera
}]

/** A home's one media disk; tests set its space. */
const mediaDisk = { id: "d1000", name: "Movies", holds: ["movies" as const] }

describe("alerts", () => {
  it("a reading starts what's new, ends what's gone, keeps the rest with its first time", () => {
    const first = reconcile([], radarrDown, 1000)
    expect(first.started.map((alert) => alert.id)).toEqual(["serviceDown:radarr:down"])
    const again = reconcile(first.next, radarrDown, 2000)
    expect([again.started, again.over, again.changed]).toEqual([[], [], false])
    expect(again.next[0]?.since).toBe(1000)
    const sonarrUp = reconcile(first.next, alertState("serviceDown", "sonarr", []), 3000)
    expect([sonarrUp.over, sonarrUp.changed]).toEqual([[], false])
    const back = reconcile(first.next, alertState("serviceDown", "radarr", []), 4000)
    expect(back.over.map((alert) => alert.over)).toEqual(["Radarr answers again"])
    expect(back.next).toEqual([])
  })

  it("an alert going on before it had buttons gets them at the next reading, without a notification", () => {
    const first = reconcile([], radarrDown, 1000)
    const offering = alertState("serviceDown", "radarr", [{ ...radarrDown.raised[0]!, actions: ["testAgain"] }])
    const again = reconcile(first.next, offering, 2000)
    expect([again.started, again.over, again.changed]).toEqual([[], [], true])
    expect(again.next[0]).toMatchObject({ since: 1000, actions: ["testAgain"] })
    // No button any more: it goes from the alert too.
    expect(reconcile(again.next, radarrDown, 3000).next[0]?.actions).toBeUndefined()
  })

  it("the disk: low under the threshold, over 2 points above it, nothing in between", () => {
    const at = (percent: number) => ({ ...mediaDisk, freeBytes: percent * 1e10, totalBytes: 1e12 })
    expect(diskState(at(9), 10)?.raised.map((raised) => raised.detail)).toEqual(["90 GB free (9%)"])
    expect(diskState(at(11), 10)).toBeNull()
    expect(diskState(at(12), 10)?.raised).toEqual([])
    expect(diskDetail({ freeBytes: 1.25e12, totalBytes: 2e12 })).toBe("1.3 TB free (62%)")
  })

  it("one media disk keeps the alert it always had; several are each their own, by what they hold", () => {
    const movies = { ...mediaDisk, freeBytes: 5e10, totalBytes: 1e12 }
    expect(diskStates([movies], 10).map((state) => [state.scope, state.raised[0]?.title])).toEqual([
      ["disk", "The media disk is running low"]
    ])
    const shows = { id: "d2000", name: "Shows", holds: ["shows" as const], freeBytes: 1.1e11, totalBytes: 1e12 }
    const states = diskStates([movies, { ...shows, freeBytes: 5e11 }], 10)
    expect(states.map((state) => [state.scope, state.raised.map((raised) => [raised.title, raised.over])])).toEqual([
      ["disk:d1000", [["The Movies disk is running low", "The Movies disk has room again"]]],
      ["disk:d2000", []]
    ])
    // Between the threshold and 2 points above it, a disk's alert stays as it is.
    expect(diskStates([movies, shows], 10).map((state) => state.scope)).toEqual(["disk:d1000"])
    expect(diskStates([], 10)).toEqual([])
  })

  it.effect("an *arr's own problems, from the alert's level up, told apart by their check", () =>
    Effect.gen(function*() {
      const checks = yield* Schema.decodeUnknownEffect(HealthChecks)(fixture("radarr/health.json"))
      expect(arrHealthState("radarr", checks, "error").raised.map((raised) => [raised.what, raised.title])).toEqual([[
        "DownloadClientCheck",
        "Radarr reports a problem"
      ]])
      expect(arrHealthState("radarr", checks, "warning").raised.map((raised) => raised.what)).toEqual([
        "IndexerStatusCheck",
        "DownloadClientCheck"
      ])
    }))

  it("a Reclaimerr reason, readable: the rule, then what each condition found, no library hash nor time of day", () => {
    expect(reasonSummary(
      "Watched movies not revisited: Library matches any f137a2dd21bbc1b99aa5c0f6bf02a805 (f137a2dd21bbc1b99aa5c0f6bf02a805), Never watched is false (9 views; last watched 2026-11-04 21:35:11.102901), Days since watched > 15 (16)"
    )).toBe("Watched movies not revisited · 9 views; last watched 2026-11-04 · 16 days since watched")
    expect(reasonSummary("Low rated and unwatched: Rating below 6.5 | Never watched")).toBe(
      "Low rated and unwatched · Rating below 6.5 · Never watched"
    )
    expect(reasonSummary("Rating < 6.5 (5.9)")).toBe("Rating < 6.5 (5.9)")
    expect(reasonSummary("Low rated: Rating < 6.5 (5.9)")).toBe("Low rated · Rating: 5.9")
  })

  it.effect("a planned deletion: one alert per title, again on its last day; protected, let go or not planned starts nothing", () =>
    Effect.gen(function*() {
      const { items } = yield* Schema.decodeUnknownEffect(CandidatePage)(fixture("reclaimerr/candidates.json"))
      const fiveDaysBefore = Date.parse("2026-11-19T03:00:00Z")
      const planned = deletionsState(items, undefined, new Set(), fiveDaysBefore).raised
      // Soonest first. Cars 2 is eligible (its date passed: today); Up is scheduled; Coco is protected, Lost and Brave aren't deleting.
      expect(planned.map((raised) => [raised.what, raised.title])).toEqual([
        ["43:last-day", "Cars 2 will be moved today"],
        ["42", "Up will be deleted in 5 days"]
      ])
      expect(planned[1]).toMatchObject({
        detail: "Unwatched for a year · Last watched more than 365 days ago",
        silentOver: true
      })
      const lastDay = deletionsState(items, undefined, new Set(), Date.parse("2026-11-23T05:00:00Z")).raised
      expect(lastDay.map((raised) => [raised.what, raised.title])[1]).toEqual([
        "42:last-day",
        "Up will be deleted tomorrow"
      ])
      expect(deletionsState(items, undefined, new Set([42, 43]), fiveDaysBefore).raised).toEqual([])
      // Reclaimerr's deletion task runs at 02:00: Up's delay ends on the 24th at 03:00, the run of the 25th takes it.
      const daily = {
        enabled: true,
        schedule_type: "cron",
        schedule_value: "0 2 * * *",
        next_run_at: "2026-11-20T02:00:00Z"
      }
      expect(deletionsState(items, daily, new Set(), fiveDaysBefore).raised.map((raised) => raised.title)).toEqual([
        "Cars 2 will be moved tomorrow",
        "Up will be deleted in 6 days"
      ])
      expect(deletionsState(items, { ...daily, enabled: false }, new Set(), fiveDaysBefore).raised).toEqual([])
    }))

  it.effect("a planned deletion is notified when planned and on its last day; kept, it ends without a word", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
        yield* home.connect
        const devices = yield* Devices
        const { code } = yield* devices.createPairingCode
        const paired = yield* devices.pair({ code, name: "Mathieu", apnsEnvironment: "development" })
        if (paired._tag === "None") return yield* Effect.die("pairing failed")
        yield* devices.update(paired.value.deviceId, { notificationToken: "note-mathieu" })

        expect(home.state.watches.find((watch) => watch.id === deletionsWatchId)?.path).toBe(
          "/api/v1/candidates?page=1&per_page=200"
        )
        // Every minute: a title Reclaimerr plans at its scan is notified before it can be let go unseen.
        expect(home.state.watches.find((watch) => watch.id === deletionsWatchId)?.everySeconds).toBe(60)
        // The test clock stays at 0: each reading moves Up's date closer instead.
        const up = (fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }).items.find((candidate) =>
          candidate.id === 42
        )!
        const upIn = (hours: number) => ({
          items: [{ ...up, auto_delete_eligible_at: new Date(hours * 3600_000).toISOString() }]
        })

        yield* home.snapshot(deletionsWatchId, upIn(5 * 24))
        expect(apple.hits.map((hit) => [hit.body.aps.alert.title, hit.body.aps["thread-id"]])).toEqual([[
          "Up will be deleted in 5 days",
          "plannedDeletion"
        ]])

        // The next days: the text follows, no new notification.
        yield* home.snapshot(deletionsWatchId, upIn(4 * 24))
        expect(apple.hits).toHaveLength(1)
        expect((yield* (yield* Alerts).active).items.map((alert) => alert.title)).toEqual([
          "Up will be deleted in 4 days"
        ])

        // Its last day: one more notification, the first days' alert ends without one.
        yield* home.snapshot(deletionsWatchId, upIn(20))
        expect(apple.hits.map((hit) => hit.body.aps.alert.title)).toEqual([
          "Up will be deleted in 5 days",
          "Up will be deleted tomorrow"
        ])

        // Kept: it leaves the list, nobody is notified.
        yield* home.snapshot(deletionsWatchId, { items: [] })
        expect(apple.hits).toHaveLength(2)
        expect((yield* (yield* Alerts).active).items).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a planned deletion follows the days and what is let go in Quai, though Reclaimerr's answer stays the same", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
      yield* home.connect
      const hub = yield* Hub
      const alerts = yield* Alerts
      const up = (fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }).items.find((candidate) =>
        candidate.id === 42
      )!
      const day = 24 * 3600_000
      // Quai Home sends this one snapshot: Reclaimerr answers the same from then on.
      yield* home.snapshot(deletionsWatchId, {
        items: [{ ...up, auto_delete_eligible_at: new Date(5 * day).toISOString() }]
      })
      const titles = Effect.map(alerts.active, (active) => active.items.map((alert) => alert.title))
      expect(yield* titles).toEqual(["Up will be deleted in 5 days"])

      // Within the minute, nothing is read again.
      yield* TestClock.adjust("30 seconds")
      yield* hub.beat
      expect(yield* titles).toEqual(["Up will be deleted in 5 days"])

      yield* TestClock.adjust(day)
      yield* hub.beat
      expect(yield* titles).toEqual(["Up will be deleted in 4 days"])

      // Let go from To fix: Reclaimerr still plans it, the alert ends at the next minute.
      yield* (yield* HomeDocuments).put(letGoKey(FixId.deletion(42)), { at: day })
      yield* TestClock.adjust("1 minute")
      yield* hub.beat
      expect(yield* titles).toEqual([])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("the app hears where each alert comes from, and which services Quai Home reaches", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
      yield* home.connect
      const alerts = yield* Alerts
      yield* alerts.apply(radarrDown)
      yield* alerts.apply(diskState({ ...mediaDisk, freeBytes: 4e10, totalBytes: 2e12 }, 10)!)
      const active = yield* alerts.active
      expect(active.items.map((alert) => [alert.kind, alert.source])).toEqual([
        ["serviceDown", "radarr"],
        ["diskLow", undefined]
      ])
      expect(active.services).toEqual(["radarr", "reclaimerr"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("settings saved before a kind existed keep their values and get the new kind's defaults", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const { plannedDeletion: _, ...older } = { ...defaultAlertSettings, diskLow: { enabled: false, belowPercent: 7 } }
      yield* (yield* HomeDocuments).put("alerts/settings", older)
      expect(yield* (yield* Alerts).settings).toEqual({
        ...defaultAlertSettings,
        diskLow: { enabled: false, belowPercent: 7 }
      })
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("what a home stored under an alert kind's older name reads under the new one", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const documents = yield* HomeDocuments
      const { plannedDeletion: _, ...rest } = defaultAlertSettings
      yield* documents.put("alerts/settings", { ...rest, deletionPlanned: { enabled: false } })
      yield* documents.put("alerts/active", [
        {
          id: "deletionPlanned:reclaimerr:42",
          kind: "deletionPlanned",
          scope: "reclaimerr",
          title: "Up will be deleted in 5 days",
          over: "Up: no deletion planned anymore",
          since: 1
        }
      ])
      const alerts = yield* Alerts
      expect((yield* alerts.settings).plannedDeletion).toEqual({ enabled: false })
      yield* documents.put("alerts/settings", defaultAlertSettings)
      expect((yield* alerts.active).items.map((alert) => [alert.id, alert.kind])).toEqual([[
        "plannedDeletion:reclaimerr:42",
        "plannedDeletion"
      ]])

      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      const paired = yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development" })
      if (paired._tag === "None") return yield* Effect.die("pairing failed")
      const key = deviceKey(paired.value.deviceId)
      const stored = (yield* documents.get(key)).pipe((doc) =>
        doc._tag === "Some" ? doc.value as Record<string, unknown> : {}
      )
      yield* documents.put(key, { ...stored, preferences: { flows: {}, mutedAlerts: ["deletionPlanned", "diskLow"] } })
      expect((yield* devices.preferences(paired.value.deviceId)).mutedAlerts).toEqual(["plannedDeletion", "diskLow"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("watched, notified once to the iPhones that allowed it and didn't mute it, ended once, kept at home", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "sonarr", "prowlarr"] })
        yield* home.connect
        const devices = yield* Devices
        const pair = (name: string, notificationToken: string | null) =>
          Effect.gen(function*() {
            const { code } = yield* devices.createPairingCode
            const paired = yield* devices.pair({ code, name, apnsEnvironment: "development" })
            if (paired._tag === "None") return yield* Effect.die("pairing failed")
            if (notificationToken !== null) yield* devices.update(paired.value.deviceId, { notificationToken })
            return paired.value.deviceId as DeviceId
          })
        yield* pair("Mathieu", "note-mathieu")
        const julie = yield* pair("Julie", "note-julie")
        yield* pair("iPad", null)

        const watched = home.state.watches.map((watch) => `${watch.id} ${watch.service} ${watch.path}`)
        expect(watched).toContain("disk:radarr:space radarr /api/v3/diskspace")
        expect(watched).toContain("arr-health:prowlarr prowlarr /api/v1/health")
        expect(watched).toContain("health:prowlarr prowlarr /api/v1/system/status")

        yield* home.snapshot(mountsWatchId("radarr"), diskAt(4))
        expect(apple.hits.map((delivered) => delivered.path).sort()).toEqual([
          "/3/device/note-julie",
          "/3/device/note-mathieu"
        ])
        const hit = apple.hits[0]!
        expect(hit.headers["apns-push-type"]).toBe("alert")
        expect(hit.headers["apns-topic"]).toBe("com.mathieuletyrant.quai")
        expect(hit.body.aps).toMatchObject({
          alert: { title: "The media disk is running low", body: "80 GB free (4%)" },
          "thread-id": "diskLow"
        })

        const alerts = yield* Alerts
        expect((yield* alerts.active).items.map((alert) => [alert.title, alert.detail])).toEqual([[
          "The media disk is running low",
          "80 GB free (4%)"
        ]])
        expect(home.documents.has("alerts/active")).toBe(true)

        // Still low: the text follows, nobody is notified again.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(3))
        expect(apple.hits).toHaveLength(2)
        expect((yield* alerts.active).items[0]?.detail).toBe("60 GB free (3%)")
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(11))
        expect(apple.hits).toHaveLength(2)
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(12))
        expect(apple.hits.slice(2).map((delivered) => delivered.body.aps.alert.title)).toEqual([
          "The media disk has room again",
          "The media disk has room again"
        ])
        expect((yield* alerts.active).items).toEqual([])

        // Julie mutes the *arr problems.
        yield* devices.setPreferences(julie, { flows: {}, mutedAlerts: ["arrHealth"] })
        yield* home.snapshot("arr-health:radarr", fixture("radarr/health.json"))
        expect(
          apple.hits.slice(4).map((
            delivered
          ) => [delivered.path, delivered.body.aps.alert.title, delivered.body.aps.alert.body])
        ).toEqual([
          [
            "/3/device/note-mathieu",
            "Radarr reports a problem",
            "Unable to communicate with Transmission. Connection refused (transmission:9091)"
          ]
        ])

        // Turned off: its alerts end without a notification, and its watches go.
        yield* alerts.saveSettings({ ...defaultAlertSettings, arrHealth: { enabled: false, level: "error" } })
        expect(yield* alerts.active).toEqual({
          items: [],
          enabled: ["serviceDown", "diskLow", "plannedDeletion"],
          services: ["radarr", "sonarr", "prowlarr"]
        })
        expect(apple.hits).toHaveLength(5)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))
})
