import { describe, expect, it } from "@effect/vitest"
import { type AlertKind, defaultAlertSettings, type DeviceId, inLanguage, inLanguageDeep, said } from "@quai/api"
import { Alerts, alertState, headlineOf, reconcile } from "@quai/domain/alerts/Alerts.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import { arrHealthState, HealthChecks } from "@quai/domain/integrations/arrHealth.ts"
import { diskDetail, diskState, diskStates, mountsWatchId } from "@quai/domain/integrations/disk.ts"
import { makeConnectionState } from "@quai/domain/integrations/downloadClients.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { makeWebhookSetups, noWebhookState } from "@quai/domain/integrations/noWebhook.ts"
import { qbittorrentClient } from "@quai/domain/integrations/qbittorrent.ts"
import { reasonSummary } from "@quai/domain/integrations/reclaimerr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Effect, Layer, Redacted, Schema } from "effect"
import { TestClock } from "effect/testing"
import { generateKeyPairSync } from "node:crypto"
import { makeApns } from "../src/push/ApnsClient.ts"
import { cloud, makeFakeHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { alone } from "./integrations/clients.ts"
import { fakeApns } from "./push/fakeApns.ts"

const keyPem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
  .export({ type: "pkcs8", format: "pem" }).toString()

/** Radarr failing for 10 minutes already at the test clock's 0: an alert with the default 5. */
const radarrDown = alertState("serviceDown", "radarr", [{
  what: "down",
  title: "Radarr isn't answering",
  over: "Radarr answers again",
  measure: { _tag: "FailingSince", since: -600_000 }
}])

/** Pairs an iPhone: its notification token, unless null, and the kinds it is notified of when given. */
const pairIphone = (name: string, notificationToken: string | null = null, notifiedAlerts?: ReadonlyArray<AlertKind>) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const paired = yield* devices.pair({ code, name, apnsEnvironment: "development" })
    if (paired._tag === "None") return yield* Effect.die("pairing failed")
    const id = paired.value.deviceId as DeviceId
    if (notificationToken !== null) yield* devices.update(id, { notificationToken })
    if (notifiedAlerts !== undefined) yield* devices.setPreferences(id, { notifiedAlerts })
    return id
  })
const alertTexts = (page: { readonly entries: ReadonlyArray<{ readonly kind: string; readonly text: string }> }) =>
  page.entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => entry.text)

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

describe("no webhook", () => {
  const urlNotSet = "QUAI_INTERNAL_URL isn't set"

  it("a service Quai Home set no webhook in: one alert, saying why; set up, or not the home's, none", () => {
    expect(noWebhookState("sonarr", urlNotSet)).toEqual(alertState("noWebhook", "sonarr", [{
      what: "missing",
      title: "Sonarr has no webhook to Quai Home",
      detail: urlNotSet,
      over: "Sonarr's webhook to Quai Home is set up"
    }]))
    expect(inLanguageDeep(noWebhookState("sonarr", urlNotSet), "fr").raised.map((alert) => [alert.title, alert.over]))
      .toEqual([["Sonarr n'a pas de webhook vers Quai Home", "Le webhook de Sonarr vers Quai Home est en place"]])
    expect(noWebhookState("radarr", undefined)).toEqual(alertState("noWebhook", "radarr", []))
  })

  it("what Quai Home said last of each service stands: the ones without a webhook, and their alerts", () => {
    const setups = makeWebhookSetups()
    expect([setups.services(), setups.states()]).toEqual([[], []])
    setups.heard("radarr", urlNotSet)
    setups.heard("sonarr", undefined)
    expect(setups.services()).toEqual(["radarr"])
    setups.heard("radarr", "Unable to send test message")
    expect(setups.states().map((state) => state.raised[0]?.detail)).toEqual(["Unable to send test message"])
    expect(setups.heard("radarr", undefined).raised).toEqual([])
    expect([setups.services(), setups.states()]).toEqual([[], []])
  })

  it.effect("Quai Home says a webhook is missing: an alert at once, notified once, over when it is set up", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        teamId: "TEAM123456",
        keyId: "KEY1234567",
        keyPem: Redacted.make(keyPem),
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
        yield* home.connect
        yield* pairIphone("Mathieu", "note-mathieu")
        const alerts = yield* Alerts
        const hub = yield* Hub
        yield* home.webhookSetup("sonarr")
        expect((yield* alerts.active).items).toEqual([])

        yield* home.webhookSetup("radarr", urlNotSet)
        expect((yield* alerts.active).items).toEqual([{
          id: "noWebhook:radarr:missing",
          kind: "noWebhook",
          title: "Radarr has no webhook to Quai Home",
          detail: urlNotSet,
          source: "radarr",
          since: 0
        }])
        expect(apple.hits).toHaveLength(1)
        // Said again at each heartbeat, and by Quai Home after a restart: nothing new.
        yield* hub.beat
        yield* home.webhookSetup("radarr", urlNotSet)
        expect(apple.hits).toHaveLength(1)

        // The home stops watching the kind: gone without a word; back on, the next heartbeat finds it.
        yield* alerts.saveSettings({ ...defaultAlertSettings, noWebhook: { enabled: false } })
        yield* hub.beat
        expect((yield* alerts.active).items).toEqual([])
        yield* alerts.saveSettings(defaultAlertSettings)
        yield* hub.beat
        expect((yield* alerts.active).items.map((alert) => alert.id)).toEqual(["noWebhook:radarr:missing"])

        yield* home.webhookSetup("radarr")
        expect((yield* alerts.active).items).toEqual([])
        const lines = (yield* (yield* Journal).history({ limit: 50 })).entries
        expect(lines.filter((entry) => entry.kind === "alert.over").map((entry) => [entry.source, entry.text])).toEqual(
          [
            ["radarr", "Radarr's webhook to Quai Home is set up"]
          ]
        )
        yield* hub.beat
        expect((yield* alerts.active).items).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))
})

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

  it("the disk: its free share, measured, whatever the home's threshold", () => {
    const at = (percent: number) => ({ ...mediaDisk, freeBytes: percent * 1e10, totalBytes: 1e12 })
    expect(diskState(at(9)).raised.map((raised) => [raised.detail, raised.measure])).toEqual([[
      "90 GB free (9%)",
      { _tag: "FreePercent", percent: 9 }
    ]])
    expect(diskState(at(60)).raised.map((raised) => raised.measure)).toEqual([{ _tag: "FreePercent", percent: 60 }])
    expect(diskDetail({ freeBytes: 1.25e12, totalBytes: 2e12 })).toEqual("1.3 TB free (62%)")
  })

  it("the disk in French: Go and To, a decimal comma, its percent after a space", () => {
    const french = (text: string | undefined) => inLanguage(text ?? "", "fr")
    expect(french(diskDetail({ freeBytes: 9e10, totalBytes: 1e12 }))).toBe("90\u00a0Go libres (9\u00a0%)")
    expect(french(diskDetail({ freeBytes: 1.25e12, totalBytes: 2e12 }))).toBe("1,3\u00a0To libres (62\u00a0%)")
    const low = { ...mediaDisk, freeBytes: 9e10, totalBytes: 1e12 }
    const [alone] = diskState(low).raised
    expect([french(alone?.title), french(alone?.over)]).toEqual([
      "Le disque des médias est presque plein",
      "Le disque des médias a de nouveau de la place"
    ])
    const [named] = diskState({ ...low, name: "Films" }, false).raised
    expect([french(named?.title), french(named?.over)]).toEqual([
      "Le disque Films est presque plein",
      "Le disque Films a de nouveau de la place"
    ])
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
      // Its message stays Radarr's own; Quai's words around it are in French too.
      const [first] = arrHealthState("radarr", checks).raised
      expect([first?.title, first?.over, first?.detail].map((text) => inLanguage(text ?? "", "fr"))).toEqual([
        "Radarr signale un problème",
        "Radarr\u00a0: corrigé",
        checks[0]?.message
      ])
    }))

  it("a Reclaimerr reason, readable: what it found, in words; no rule, library, user nor season", () => {
    expect(reasonSummary(
      "Watched movies not revisited: Library matches any f137a2dd21bbc1b99aa5c0f6bf02a805 (f137a2dd21bbc1b99aa5c0f6bf02a805), Never watched is false (9 views; last watched 2026-11-04 21:35:11.102901), Days since watched > 15 (16)"
    )).toEqual("Watched 9 times · Not watched for 16 days")
    expect(reasonSummary(
      "Watched movies not revisited: Library matches any f137 (f137), Never watched is false (1 views; last watched 2026-11-06 15:30:44.762752), Days since watched > 15 (17)"
    )).toEqual("Watched once · Not watched for 17 days")
    expect(reasonSummary(
      "Fully watched seasons (S06): Library matches any a656 (a656), Season number > 0 (6), Fully watched by users matches all Admin (5f2b, admin), Days since playback activity > 15 (21), Partial viewers in this or earlier seasons matches none guest (missing)"
    )).toEqual("Fully watched · No playback for 21 days")
    expect(reasonSummary("Old and unwatched: Never watched is true (0 views), Days since added > 180 (400)")).toEqual(
      "Never watched · Added 400 days ago"
    )
    // Written in words already: kept.
    expect(reasonSummary("Low rated and unwatched: Rating below 6.5 | Never watched")).toBe(
      "Rating below 6.5 · Never watched"
    )
    expect(reasonSummary("Rating < 6.5 (5.9)")).toEqual("Rated 5.9")
    expect(reasonSummary("Days since watched > 30 (1)")).toEqual("Not watched for 1 day")
    // Nothing Quai can say in words: the rule's name, not its conditions.
    expect(reasonSummary("Big files: Size > 40 GB (52 GB), Library matches any f137 (f137)")).toBe("Big files")
  })

  it("a Reclaimerr reason in French: the same facts, a day counted as one from 0 to 1", () => {
    const french = (reason: string) => inLanguage(reasonSummary(reason), "fr")
    expect(french("Rule: Never watched is false (9 views; last watched 2026-11-04), Days since watched > 15 (16)"))
      .toBe("Regardé 9 fois · Pas regardé depuis 16 jours")
    expect(french("Rule: Never watched is false (1 views; last watched 2026-11-06), Days since watched > 0 (1)"))
      .toBe("Regardé une fois · Pas regardé depuis 1 jour")
    expect(french("Rule: Never watched is true (0 views), Days since added > -1 (0)"))
      .toBe("Jamais regardé · Ajouté il y a 0 jour")
    expect(french("Rule: Fully watched by users matches all Admin (5f2b, admin), Days since playback activity > 1 (2)"))
      .toBe("Regardé en entier · Aucune lecture depuis 2 jours")
    expect(french("Rating < 6.5 (5.9)")).toBe("Note 5.9")
    // Reclaimerr's own words stay as it wrote them, and so does its rule's name.
    expect(french("Low rated and unwatched: Rating below 6.5 | Never watched")).toBe("Rating below 6.5 · Never watched")
    expect(french("Big files: Size > 40 GB (52 GB)")).toBe("Big files")
  })

  it.effect("the app hears where each alert comes from, and which services Quai Home reaches", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
      yield* home.connect
      const alerts = yield* Alerts
      yield* alerts.apply(radarrDown)
      yield* alerts.apply(diskState({ ...mediaDisk, freeBytes: 4e10, totalBytes: 2e12 }))
      const active = yield* alerts.active
      expect(active.items.map((alert) => [alert.kind, alert.source, alert.detail])).toEqual([
        ["serviceDown", "radarr", "No answer for 5 minutes"],
        ["diskLow", undefined, "40 GB free (2%)"]
      ])
      expect(active.services).toEqual(["radarr", "reclaimerr"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("an alert in French: its detail on the app's Home, and its journal lines when it starts and is over", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const alerts = yield* Alerts
      const down = {
        what: "down",
        title: said({ en: "Radarr isn't answering", fr: "Radarr ne répond pas" }),
        over: said({ en: "Radarr answers again", fr: "Radarr répond de nouveau" }),
        measure: { _tag: "FailingSince" as const, since: -600_000 }
      }
      yield* alerts.apply(alertState("serviceDown", "radarr", [down]))
      const active = inLanguageDeep(yield* alerts.active, "fr")
      expect(active.items.map((alert) => [alert.title, alert.detail])).toEqual([
        ["Radarr ne répond pas", "Aucune réponse depuis 5 minutes"]
      ])
      yield* alerts.apply(alertState("serviceDown", "radarr", []))
      const { entries } = inLanguageDeep(yield* (yield* Journal).since(undefined), "fr")
      expect(
        entries.filter((entry) => entry.kind.startsWith("alert.")).map((entry) => [
          entry.kind,
          entry.text,
          entry.headline,
          entry.subline
        ])
      ).toEqual([
        [
          "alert.raised",
          "Radarr ne répond pas\u00a0: Aucune réponse depuis 5 minutes",
          "Ne répond pas",
          "Aucune réponse depuis 5 minutes"
        ],
        ["alert.over", "Radarr répond de nouveau", "Répond de nouveau", undefined]
      ])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("a kind the home turns off isn't watched: its alerts end without a word; back on, it's read again", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
        yield* home.connect
        yield* pairIphone("Mathieu", "note-mathieu")
        const alerts = yield* Alerts
        const hub = yield* Hub
        yield* hub.sync
        const health = () =>
          home.state.watches.filter((watch) => watch.id.startsWith("health:")).map((watch) => watch.id)
        expect(health()).toEqual(["health:radarr", "health:sonarr"])
        yield* alerts.apply(radarrDown)
        expect(apple.hits).toHaveLength(1)

        const off = { ...defaultAlertSettings, serviceDown: { enabled: false, afterMinutes: 5 } }
        yield* alerts.saveSettings(off)
        yield* hub.sync
        expect(health()).toEqual([])
        expect(yield* alerts.active).toMatchObject({
          items: [],
          enabled: ["diskLow", "arrHealth", "notConnectable", "vpnDown", "noWebhook"]
        })
        expect(home.documents.get("alerts/active")).toEqual([])
        // Not over, only no longer looked at: no notification, no journal line.
        expect(apple.hits).toHaveLength(1)
        const lines = (yield* (yield* Journal).history({ limit: 50 })).entries.map((entry) => entry.kind)
        expect(lines.filter((kind) => kind === "alert.over")).toEqual([])
        // A reading on its way when it was turned off: nothing kept.
        yield* alerts.apply(radarrDown)
        expect((yield* alerts.active).items).toEqual([])

        yield* alerts.saveSettings(defaultAlertSettings)
        yield* hub.sync
        expect(health()).toEqual(["health:radarr", "health:sonarr"])
        expect((yield* alerts.settings).serviceDown.enabled).toBe(true)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a threshold the home moves decides again at once: what reaches it starts, what doesn't ends", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const alerts = yield* Alerts
      yield* alerts.apply(radarrDown)
      expect((yield* alerts.active).items).toHaveLength(1)
      yield* alerts.saveSettings({ ...defaultAlertSettings, serviceDown: { enabled: true, afterMinutes: 30 } })
      expect((yield* alerts.active).items).toEqual([])
      yield* alerts.saveSettings({ ...defaultAlertSettings, serviceDown: { enabled: true, afterMinutes: 10 } })
      expect((yield* alerts.active).items.map((alert) => alert.detail)).toEqual(["No answer for 10 minutes"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("an iPhone paired while an alert goes on sees it on its Home at once", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const alerts = yield* Alerts
      yield* alerts.apply(radarrDown)
      yield* pairIphone("Mathieu")
      expect((yield* alerts.active).items.map((alert) => alert.id)).toEqual(["serviceDown:radarr:down"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("the home's settings: as saved before, a kind added since at its defaults; else the defaults", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const alerts = yield* Alerts
      expect(yield* alerts.settings).toEqual(defaultAlertSettings)
      const { arrHealth: _, ...older } = { ...defaultAlertSettings, diskLow: { enabled: false, belowPercent: 7 } }
      yield* (yield* HomeDocuments).put("alerts/settings", older)
      expect(yield* alerts.settings).toEqual({ ...defaultAlertSettings, diskLow: { enabled: false, belowPercent: 7 } })
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("a planned deletion a home stored as an alert (now a fix notified) is left out, set or going on", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const documents = yield* HomeDocuments
      yield* documents.put("alerts/settings", { ...defaultAlertSettings, plannedDeletion: { enabled: false } })
      const planned = (kind: string) => ({
        id: `${kind}:reclaimerr:42`,
        kind,
        scope: "reclaimerr",
        title: "Up will be deleted in 5 days",
        over: "Up: no deletion planned anymore",
        since: 1
      })
      yield* documents.put("alerts/active", [planned("deletionPlanned"), planned("plannedDeletion"), {
        id: "serviceDown:radarr:down",
        kind: "serviceDown",
        scope: "radarr",
        title: "Radarr isn't answering",
        over: "Radarr answers again",
        since: 1
      }])
      const alerts = yield* Alerts
      expect(yield* alerts.settings).toEqual(defaultAlertSettings)
      expect((yield* alerts.active).items.map((alert) => alert.id)).toEqual(["serviceDown:radarr:down"])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))

  it.effect("decided once for the home; each iPhone notified of the kinds it wants, the others see them all the same", () =>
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
        yield* pairIphone("Mathieu", "note-mathieu")
        // Julie: not notified of the *arr problems.
        yield* pairIphone("Julie", "note-julie", ["serviceDown", "diskLow"])
        // The iPad never allowed notifications: its alerts show on its Home only.
        yield* pairIphone("iPad")
        yield* (yield* Hub).sync
        const sentTo = (from: number) =>
          apple.hits.slice(from).map((delivered) => [delivered.path, delivered.body.aps.alert.title]).sort()

        const watched = home.state.watches.map((watch) => `${watch.id} ${watch.service} ${watch.path}`)
        expect(watched).toContain("disk:radarr:space radarr /api/v3/diskspace")
        expect(watched).toContain("arr-health:prowlarr prowlarr /api/v1/health")
        expect(watched).toContain("health:prowlarr prowlarr /api/v1/system/status")

        // 15% free: over the home's 10, no alert.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(15))
        expect(apple.hits).toEqual([])
        const alerts = yield* Alerts
        expect((yield* alerts.active).items).toEqual([])

        // 4%: an alert, for both iPhones that can be notified.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(4))
        expect(sentTo(0)).toEqual([
          ["/3/device/note-julie", "The media disk is running low"],
          ["/3/device/note-mathieu", "The media disk is running low"]
        ])
        expect(apple.hits[0]!.body.aps).toMatchObject({
          alert: { title: "The media disk is running low", body: "80 GB free (4%)" },
          "thread-id": "diskLow"
        })
        expect(apple.hits[0]!.headers["apns-push-type"]).toBe("alert")

        // Still low: the text follows, nobody is told again; 11% is between 10 and 12, it stays.
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(3))
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(11))
        expect(apple.hits).toHaveLength(2)
        expect((yield* alerts.active).items[0]?.detail).toEqual("220 GB free (11%)")
        yield* home.snapshot(mountsWatchId("radarr"), diskAt(12))
        expect(sentTo(2)).toEqual([
          ["/3/device/note-julie", "The media disk has room again"],
          ["/3/device/note-mathieu", "The media disk has room again"]
        ])

        // Radarr's error: an alert on every Home, notified to Mathieu only; its warning: none yet.
        const problems = [
          { source: "ImportListStatusCheck", type: "warning", message: "Lists unavailable due to failures" },
          { source: "DownloadClientCheck", type: "error", message: "Unable to communicate with Transmission" },
          { source: "UpdateCheck", type: "notice", message: "New update is available" }
        ]
        yield* home.snapshot("arr-health:radarr", problems)
        expect(sentTo(4)).toEqual([["/3/device/note-mathieu", "Radarr reports a problem"]])
        expect((yield* alerts.active).items.map((alert) => alert.id)).toEqual(["arrHealth:radarr:DownloadClientCheck"])

        // The home hears of warnings too: the warning starts now.
        yield* alerts.saveSettings({ ...defaultAlertSettings, arrHealth: { enabled: true, level: "warning" } })
        expect(sentTo(5)).toEqual([["/3/device/note-mathieu", "Radarr reports a problem"]])
        expect((yield* alerts.active).items).toHaveLength(2)

        yield* home.snapshot("arr-health:radarr", [])
        expect(sentTo(6)).toEqual([
          ["/3/device/note-mathieu", "Radarr: fixed — Lists unavailable due to failures"],
          ["/3/device/note-mathieu", "Radarr: fixed — Unable to communicate with Transmission"]
        ])
        const over = (yield* (yield* Journal).history({ limit: 50 })).entries.filter((entry) =>
          entry.kind === "alert.over" && entry.source === "radarr"
        )
        expect(over.map((entry) => [entry.headline, entry.subline, entry.text])).toContainEqual([
          "Fixed",
          "Unable to communicate with Transmission",
          "Radarr: fixed — Unable to communicate with Transmission"
        ])
        expect((yield* alerts.active).items).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a service down: after the home's minutes, saying them; told once, even read again", () =>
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
        yield* pairIphone("Julie", "note-julie")
        yield* (yield* Alerts).saveSettings({
          ...defaultAlertSettings,
          serviceDown: { enabled: true, afterMinutes: 15 }
        })
        const hub = yield* Hub
        yield* hub.sync
        const journal = yield* Journal
        const raised = Effect.map(
          journal.history({ limit: 50 }),
          alertTexts
        )
        const sent = () => apple.hits.map((hit) => [hit.path, hit.body.aps.alert.title, hit.body.aps.alert.body])

        yield* home.failWatch("health:radarr")
        for (let minute = 1; minute <= 14; minute++) {
          yield* TestClock.adjust("1 minute")
          yield* home.failWatch("health:radarr")
        }
        expect(apple.hits).toEqual([])
        yield* TestClock.adjust("1 minute")
        yield* hub.beat
        expect(sent().sort()).toEqual([
          ["/3/device/note-julie", "Radarr isn't answering", "No answer for 15 minutes"],
          ["/3/device/note-mathieu", "Radarr isn't answering", "No answer for 15 minutes"]
        ])
        expect(yield* raised).toEqual(["Radarr isn't answering: No answer for 15 minutes"])
        yield* TestClock.adjust("1 minute")
        yield* hub.beat
        expect(apple.hits).toHaveLength(2)

        yield* home.snapshot("health:radarr", {}, 200)
        expect(sent().slice(2).map(([path, title]) => [path, title]).sort()).toEqual([
          ["/3/device/note-julie", "Radarr answers again"],
          ["/3/device/note-mathieu", "Radarr answers again"]
        ])
        expect(yield* raised).toEqual(["Radarr answers again", "Radarr isn't answering: No answer for 15 minutes"])
        expect(home.documents.get("alerts/on")).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("what is an alert is kept at home: read again after a restart, nothing is told twice", () =>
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
        const alerts = yield* Alerts
        yield* alerts.apply(radarrDown)
        expect(apple.hits).toHaveLength(1)
        expect(home.documents.get("alerts/on")).toEqual(["serviceDown:radarr:down"])
        // What a restarted Quai Home reads back: the same condition again tells nothing.
        yield* alerts.apply(radarrDown)
        expect(apple.hits).toHaveLength(1)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a home from when alerts were per iPhone: what the iPhones were told stands in, nothing is told again", () =>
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
        const documents = yield* HomeDocuments
        const first = reconcile([], radarrDown, -600_000)
        yield* documents.put("alerts/active", first.next)
        yield* documents.put("alerts/iphones", { [iphone]: ["serviceDown:radarr:down"] })
        const alerts = yield* Alerts
        yield* alerts.apply(radarrDown)
        expect(apple.hits).toEqual([])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("qBittorrent not connectable for the home's minutes is told; once it stops answering, it ends without a word", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["qbittorrent"] })
        yield* home.connect
        yield* pairIphone("Mathieu", "note-mathieu")
        const alerts = yield* Alerts
        const state = makeConnectionState(alone(qbittorrentClient))
        const titles = () => apple.hits.map((hit) => hit.body.aps.alert.title)
        for (const reading of state.observe("connected", -1_200_000)) yield* alerts.apply(reading)
        // Firewalled 10 minutes ago: not yet the default 15.
        for (const reading of state.observe("firewalled", -600_000)) yield* alerts.apply(reading)
        expect(titles()).toEqual([])
        yield* TestClock.adjust("5 minutes")
        for (const reading of state.going()) yield* alerts.apply(reading)
        expect(titles()).toEqual(["qBittorrent isn't connectable"])
        // qBittorrent stops answering: Service down's to tell, this one ends silently.
        for (const reading of state.notAnswering()) yield* alerts.apply(reading)
        for (const reading of state.going()) yield* alerts.apply(reading)
        expect((yield* alerts.active).items).toEqual([])
        expect(titles()).toEqual(["qBittorrent isn't connectable"])
        const lines = (yield* (yield* Journal).history({ limit: 50 })).entries.map((entry) => entry.text)
        expect(lines.map((line) => inLanguage(line, "en"))).toContain(
          "qBittorrent no longer answers: its connection isn't read"
        )
        expect(lines.map((line) => inLanguage(line, "fr"))).toContain(
          "qBittorrent ne répond plus\u00a0: sa connexion n'est pas lue"
        )
        // Back and still firewalled: a new streak, told again after the home's minutes.
        for (const reading of state.observe("firewalled", 300_000)) yield* alerts.apply(reading)
        yield* TestClock.adjust("15 minutes")
        for (const reading of state.going()) yield* alerts.apply(reading)
        expect(titles()).toEqual(["qBittorrent isn't connectable", "qBittorrent isn't connectable"])
        for (const reading of state.observe("connected", 1_200_000)) yield* alerts.apply(reading)
        expect(titles()).toEqual([
          "qBittorrent isn't connectable",
          "qBittorrent isn't connectable",
          "qBittorrent is connectable again"
        ])
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))

  it.effect("a home that never decided: what was already going on isn't told, what a reading raises is", () =>
    Effect.gen(function*() {
      const apple = yield* fakeApns
      const apns = yield* makeApns({
        keyPem: Redacted.make(keyPem),
        keyId: "KEY123",
        teamId: "TEAM456",
        topic: "com.mathieuletyrant.quai"
      }, { development: apple.url, production: apple.url })
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
        yield* home.connect
        yield* pairIphone("Mathieu", "note-mathieu")
        yield* (yield* HomeDocuments).put("alerts/active", reconcile([], radarrDown, -600_000).next)
        const alerts = yield* Alerts
        yield* alerts.apply(alertState("serviceDown", "sonarr", [{
          what: "down",
          title: "Sonarr isn't answering",
          over: "Sonarr answers again",
          measure: { _tag: "FailingSince", since: -600_000 }
        }]))
        expect(apple.hits.map((hit) => hit.body.aps.alert.title)).toEqual(["Sonarr isn't answering"])
        expect((yield* alerts.active).items).toHaveLength(2)
      }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))
})

describe("headlineOf", () => {
  it("leaves out the service the app names under it, and only that one", () => {
    expect(headlineOf("Radarr isn't answering", "radarr")).toBe("Isn't answering")
    expect(headlineOf("Sonarr reports a problem", "sonarr")).toBe("Reports a problem")
    expect(headlineOf("Sonarr: fixed", "sonarr")).toBe("Fixed")
    expect(headlineOf("Radarr's webhook to Quai Home is set up", "radarr")).toBe("Webhook to Quai Home is set up")
    expect(headlineOf("C411 is failing", "prowlarr")).toBe("C411 is failing")
    expect(headlineOf("Radarr isn't answering", "home")).toBe("Radarr isn't answering")
    expect(headlineOf("Radarrs are here", "radarr")).toBe("Radarrs are here")
    expect(headlineOf("", "radarr")).toBe("")
  })

  it("a text in both languages loses the service in each: French writes its colon after a space", () => {
    const down = headlineOf(said({ en: "Radarr isn't answering", fr: "Radarr ne répond pas" }), "radarr")
    expect(inLanguage(down, "en")).toBe("Isn't answering")
    expect(inLanguage(down, "fr")).toBe("Ne répond pas")
    const fixed = headlineOf(said({ en: "Sonarr: fixed", fr: "Sonarr\u00a0: corrigé" }), "sonarr")
    expect(inLanguage(fixed, "en")).toBe("Fixed")
    expect(inLanguage(fixed, "fr")).toBe("Corrigé")
    // French names the service later in the sentence: it stays whole.
    const webhook = headlineOf(
      said({ en: "Radarr's webhook to Quai Home is set up", fr: "Le webhook de Radarr vers Quai Home est en place" }),
      "radarr"
    )
    expect(inLanguage(webhook, "en")).toBe("Webhook to Quai Home is set up")
    expect(inLanguage(webhook, "fr")).toBe("Le webhook de Radarr vers Quai Home est en place")
  })
})
