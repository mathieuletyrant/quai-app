import { describe, expect, it } from "@effect/vitest"
import { type AlertSettings, defaultAlertSettings, type DeviceId } from "@quai/api"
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
import { Journal } from "@quai/domain/journal/Journal.ts"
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

/** Radarr failing for 10 minutes already at the test clock's 0: an alert for an iPhone with the default 5. */
const radarrDown = alertState("serviceDown", "radarr", [{
  what: "down",
  title: "Radarr isn't answering",
  over: "Radarr answers again",
  measure: { _tag: "FailingSince", since: -600_000 }
}])

/** Pairs an iPhone: its notification token, unless null, and its own alert settings when given. */
const pairIphone = (name: string, notificationToken: string | null = null, alerts?: AlertSettings) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const paired = yield* devices.pair({ code, name, apnsEnvironment: "development" })
    if (paired._tag === "None") return yield* Effect.die("pairing failed")
    const id = paired.value.deviceId as DeviceId
    if (notificationToken !== null) yield* devices.update(id, { notificationToken })
    if (alerts !== undefined) yield* devices.setPreferences(id, { flows: {}, alerts })
    return id
  })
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

  it("the disk: its free share, measured, whatever any iPhone's threshold", () => {
    const at = (percent: number) => ({ ...mediaDisk, freeBytes: percent * 1e10, totalBytes: 1e12 })
    expect(diskState(at(9)).raised.map((raised) => [raised.detail, raised.measure])).toEqual([[
      "90 GB free (9%)",
      { _tag: "FreePercent", percent: 9 }
    ]])
    expect(diskState(at(60)).raised.map((raised) => raised.measure)).toEqual([{ _tag: "FreePercent", percent: 60 }])
    expect(diskDetail({ freeBytes: 1.25e12, totalBytes: 2e12 })).toBe("1.3 TB free (62%)")
  })

  it("one media disk keeps the alert it always had; several are each their own, by what they hold", () => {
    const movies = { ...mediaDisk, freeBytes: 5e10, totalBytes: 1e12 }
    expect(diskStates([movies]).map((state) => [state.scope, state.raised[0]?.title])).toEqual([
      ["disk", "The media disk is running low"]
    ])
    const shows = { id: "d2000", name: "Shows", holds: ["shows" as const], freeBytes: 5e11, totalBytes: 1e12 }
    expect(diskStates([movies, shows]).map((state) => [state.scope, state.raised.map((raised) => raised.over)]))
      .toEqual([
        ["disk:d1000", ["The Movies disk has room again"]],
        ["disk:d2000", ["The Shows disk has room again"]]
      ])
    expect(diskStates([])).toEqual([])
  })

  it.effect("an *arr's own problems, from warnings up, each with its level, told apart by their check", () =>
    Effect.gen(function*() {
      const checks = yield* Schema.decodeUnknownEffect(HealthChecks)(fixture("radarr/health.json"))
      expect(arrHealthState("radarr", checks).raised.map((raised) => [raised.what, raised.measure])).toEqual([
        ["IndexerStatusCheck", { _tag: "Level", level: "warning" }],
        ["DownloadClientCheck", { _tag: "Level", level: "error" }]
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
        const mathieu = yield* pairIphone("Mathieu", "note-mathieu")
        yield* (yield* Hub).sync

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
        expect((yield* (yield* Alerts).active(mathieu)).items.map((alert) => alert.title)).toEqual([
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
        expect((yield* (yield* Alerts).active(mathieu)).items).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a planned deletion follows the days and what is let go in Quai, though Reclaimerr's answer stays the same", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
      yield* home.connect
      const hub = yield* Hub
      const alerts = yield* Alerts
      const iphone = yield* pairIphone("Mathieu")
      yield* hub.sync
      const up = (fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }).items.find((candidate) =>
        candidate.id === 42
      )!
      const day = 24 * 3600_000
      // Quai Home sends this one snapshot: Reclaimerr answers the same from then on.
      yield* home.snapshot(deletionsWatchId, {
        items: [{ ...up, auto_delete_eligible_at: new Date(5 * day).toISOString() }]
      })
      const titles = Effect.map(alerts.active(iphone), (active) => active.items.map((alert) => alert.title))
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
      const iphone = yield* pairIphone("Mathieu")
      yield* alerts.apply(radarrDown)
      yield* alerts.apply(diskState({ ...mediaDisk, freeBytes: 4e10, totalBytes: 2e12 }))
      const active = yield* alerts.active(iphone)
      expect(active.items.map((alert) => [alert.kind, alert.source, alert.detail])).toEqual([
        ["serviceDown", "radarr", "No answer for 5 minutes"],
        ["diskLow", undefined, "40 GB free (2%)"]
      ])
      expect(active.services).toEqual(["radarr", "reclaimerr"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("no iPhone yet: watched as the first will start; once one wants none, nothing", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      yield* home.connect
      const alerts = yield* Alerts
      const health = () => home.state.watches.filter((watch) => watch.id.startsWith("health:")).map((watch) => watch.id)
      expect(health()).toEqual(["health:radarr", "health:sonarr"])
      yield* alerts.apply(radarrDown)
      // Paired then: it sees what is going on, without a notification.
      const iphone = yield* pairIphone("Mathieu", null, {
        ...defaultAlertSettings,
        serviceDown: { enabled: false, afterMinutes: 5 }
      })
      expect((yield* alerts.active(iphone)).items).toEqual([])
      yield* (yield* Hub).sync
      expect(health()).toEqual([])
      expect((yield* alerts.watched).serviceDown.enabled).toBe(false)
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("an iPhone paired while an alert goes on sees it on its Home at once", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const alerts = yield* Alerts
      yield* alerts.apply(radarrDown)
      const iphone = yield* pairIphone("Mathieu")
      expect((yield* alerts.active(iphone)).items.map((alert) => alert.id)).toEqual(["serviceDown:radarr:down"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("an iPhone that saved none starts from the home's old settings, a kind added since at its defaults", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const { plannedDeletion: _, ...older } = { ...defaultAlertSettings, diskLow: { enabled: false, belowPercent: 7 } }
      yield* (yield* HomeDocuments).put("alerts/settings", older)
      const iphone = yield* pairIphone("Mathieu")
      expect(yield* (yield* Alerts).settingsOf(iphone)).toEqual({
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
      const iphone = yield* pairIphone("iPhone")
      expect((yield* alerts.settingsOf(iphone)).plannedDeletion).toEqual({ enabled: false })
      yield* documents.put("alerts/settings", defaultAlertSettings)
      // Decided for the first time: what was already going on is its alert, without a notification.
      yield* alerts.decide
      expect((yield* alerts.active(iphone)).items.map((alert) => [alert.id, alert.kind])).toEqual([[
        "plannedDeletion:reclaimerr:42",
        "plannedDeletion"
      ]])

      const devices = yield* Devices
      const key = deviceKey(iphone)
      const stored = (yield* documents.get(key)).pipe((doc) =>
        doc._tag === "Some" ? doc.value as Record<string, unknown> : {}
      )
      yield* documents.put(key, { ...stored, preferences: { flows: {}, mutedAlerts: ["deletionPlanned", "diskLow"] } })
      expect((yield* devices.preferences(iphone)).mutedAlerts).toEqual(["plannedDeletion", "diskLow"])
      // Muted before alerts were per iPhone: off in its settings.
      const settings = yield* alerts.settingsOf(iphone)
      expect([settings.plannedDeletion.enabled, settings.diskLow.enabled, settings.serviceDown.enabled]).toEqual([
        false,
        false,
        true
      ])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("watched once, decided per iPhone: each told once when its alert starts and once when it's over", () =>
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
        const mathieu = yield* pairIphone("Mathieu", "note-mathieu")
        // Julie: warned earlier about the disk, and of the *arr warnings too.
        const julie = yield* pairIphone("Julie", "note-julie", {
          ...defaultAlertSettings,
          diskLow: { enabled: true, belowPercent: 20 },
          arrHealth: { enabled: true, level: "warning" }
        })
        // The iPad never allowed notifications: its alerts show on its Home only.
        const ipad = yield* pairIphone("iPad")
        yield* (yield* Hub).sync
        const sentTo = (from: number) =>
          apple.hits.slice(from).map((delivered) => [delivered.path, delivered.body.aps.alert.title]).sort()

        const watched = home.state.watches.map((watch) => `${watch.id} ${watch.service} ${watch.path}`)
        expect(watched).toContain("disk:radarr:space radarr /api/v3/diskspace")
        expect(watched).toContain("arr-health:prowlarr prowlarr /api/v1/health")
        expect(watched).toContain("health:prowlarr prowlarr /api/v1/system/status")

        // 15% free: under Julie's 20, over the others' 10.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(15))
        expect(sentTo(0)).toEqual([["/3/device/note-julie", "The media disk is running low"]])
        const hit = apple.hits[0]!
        expect(hit.headers["apns-push-type"]).toBe("alert")
        expect(hit.headers["apns-topic"]).toBe("com.mathieuletyrant.quai")
        expect(hit.body.aps).toMatchObject({
          alert: { title: "The media disk is running low", body: "300 GB free (15%)" },
          "thread-id": "diskLow"
        })
        const alerts = yield* Alerts
        expect((yield* alerts.active(mathieu)).items).toEqual([])

        // 4%: now for everyone, but Julie already knows.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(4))
        expect(sentTo(1)).toEqual([["/3/device/note-mathieu", "The media disk is running low"]])
        expect((yield* alerts.active(ipad)).items.map((alert) => [alert.title, alert.detail])).toEqual([[
          "The media disk is running low",
          "80 GB free (4%)"
        ]])
        expect(home.documents.has("alerts/active")).toBe(true)

        // Still low: the text follows, nobody is told again; 11% is between 10 and 12, it stays.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(3))
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(11))
        expect(apple.hits).toHaveLength(2)
        expect((yield* alerts.active(mathieu)).items[0]?.detail).toBe("220 GB free (11%)")
        // 12%: over for Mathieu (10 + 2), still low for Julie (20).
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(12))
        expect(sentTo(2)).toEqual([["/3/device/note-mathieu", "The media disk has room again"]])
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(22))
        expect(sentTo(3)).toEqual([["/3/device/note-julie", "The media disk has room again"]])
        expect((yield* alerts.active(julie)).items).toEqual([])

        // Radarr's warning is Julie's only; its error is everyone's; a notice is nobody's.
        yield* home.snapshot("arr-health:radarr", [
          { source: "ImportListStatusCheck", type: "warning", message: "Lists unavailable due to failures" },
          { source: "DownloadClientCheck", type: "error", message: "Unable to communicate with Transmission" },
          { source: "UpdateCheck", type: "notice", message: "New update is available" }
        ])
        expect(sentTo(4)).toEqual([
          ["/3/device/note-julie", "Radarr reports a problem"],
          ["/3/device/note-julie", "Radarr reports a problem"],
          ["/3/device/note-mathieu", "Radarr reports a problem"]
        ])

        // Mathieu turns the *arr problems off: his end without a notification, Julie's go on.
        const current = yield* devices.preferences(mathieu)
        yield* devices.setPreferences(mathieu, {
          ...current,
          alerts: { ...defaultAlertSettings, arrHealth: { enabled: false, level: "error" } }
        })
        yield* alerts.decide
        expect(yield* alerts.active(mathieu)).toEqual({
          items: [],
          enabled: ["serviceDown", "diskLow", "plannedDeletion"],
          services: ["radarr", "sonarr", "prowlarr"]
        })
        expect((yield* alerts.active(julie)).items).toHaveLength(2)
        expect(apple.hits).toHaveLength(7)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a service down: after each iPhone's own minutes, saying them; told once, even read again", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr"] })
        yield* home.connect
        yield* pairIphone("Mathieu", "note-mathieu")
        yield* pairIphone("Julie", "note-julie", {
          ...defaultAlertSettings,
          serviceDown: { enabled: true, afterMinutes: 15 }
        })
        const hub = yield* Hub
        yield* hub.sync
        const journal = yield* Journal
        const raised = Effect.map(
          journal.history({ limit: 50 }),
          (page) => page.entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => entry.text)
        )
        const sent = () => apple.hits.map((hit) => [hit.path, hit.body.aps.alert.title, hit.body.aps.alert.body])

        yield* home.failWatch("health:radarr")
        expect(apple.hits).toEqual([])
        for (let minute = 1; minute <= 5; minute++) {
          yield* TestClock.adjust("1 minute")
          yield* home.failWatch("health:radarr")
        }
        expect(sent()).toEqual([["/3/device/note-mathieu", "Radarr isn't answering", "No answer for 5 minutes"]])
        expect(yield* raised).toEqual(["Radarr isn't answering: No answer for 5 minutes"])
        for (let minute = 6; minute <= 15; minute++) {
          yield* TestClock.adjust("1 minute")
          yield* hub.beat
        }
        expect(sent().slice(1)).toEqual([[
          "/3/device/note-julie",
          "Radarr isn't answering",
          "No answer for 15 minutes"
        ]])
        // Already told the first: the journal says it once.
        expect(yield* raised).toEqual(["Radarr isn't answering: No answer for 5 minutes"])

        yield* home.snapshot("health:radarr", {}, 200)
        expect(sent().slice(2).map(([path, title]) => [path, title]).sort()).toEqual([
          ["/3/device/note-julie", "Radarr answers again"],
          ["/3/device/note-mathieu", "Radarr answers again"]
        ])
        // Over for the last iPhone: one line.
        expect(yield* raised).toEqual(["Radarr answers again", "Radarr isn't answering: No answer for 5 minutes"])
        const told = home.documents.get("alerts/iphones") as Record<string, ReadonlyArray<string>>
        expect(Object.values(told).flat()).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("what each iPhone was told is kept at home: read again after a restart, nothing is told twice", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr"] })
        yield* home.connect
        const iphone = yield* pairIphone("Mathieu", "note-mathieu")
        const alerts = yield* Alerts
        yield* alerts.apply(radarrDown)
        expect(apple.hits).toHaveLength(1)
        expect(home.documents.get("alerts/iphones")).toEqual({ [iphone]: ["serviceDown:radarr:down"] })
        // What a restarted Quai Home reads back: the same condition again tells nothing.
        yield* alerts.apply(radarrDown)
        yield* alerts.decide
        expect(apple.hits).toHaveLength(1)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))
})
