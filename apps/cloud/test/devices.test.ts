import { describe, expect, it } from "@effect/vitest"
import {
  appReads,
  appReadsHeader,
  defaultAlertSettings,
  DeviceAuth,
  type Flow,
  inLanguage,
  inLanguageDeep,
  QuaiApi
} from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { Devices, quietTurned } from "@quai/domain/home/Devices.ts"
import * as DeviceToken from "@quai/domain/home/DeviceToken.ts"
import { HomeLink } from "@quai/domain/home/HomeLink.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { ApnsError, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import { Effect, Exit, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { makeFakeHome, recordedHome, testHomeId } from "./fakeHome.ts"
import { connectedHome, TestApp, testAppPushingTo } from "./testApp.ts"

/** The iPhone's side of DeviceAuth: send the token the pairing returned. */
const signedInTo = <const Groups extends ReadonlyArray<"devices" | "flows" | "alerts">>(
  groups: Groups,
  token: string,
  /** What its app says it reads; an app from before says nothing. */
  reads?: string
) =>
  HttpApiTest.groups(QuaiApi, groups).pipe(
    Effect.provide(
      HttpApiMiddleware.layerClient(
        DeviceAuth,
        ({ request, next }) => {
          const signed = HttpClientRequest.bearerToken(request, token)
          return next(reads === undefined ? signed : HttpClientRequest.setHeader(signed, appReadsHeader, reads))
        }
      )
    )
  )
const signedIn = (token: string) => signedInTo(["devices"], token)

/** The home's alert settings as an app from before the VPN reads them: without VPN down, nor No webhook after it. */
const { noWebhook: _noWebhook, vpnDown: _vpnDown, ...settingsBeforeVpn } = defaultAlertSettings

const iphone = { name: "iPhone de Mathieu", apnsEnvironment: "development" as const, pushToStartToken: "pts-1" }

describe("pairing", () => {
  it.effect("a QR code pairs one iPhone, once, within 10 minutes", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const api = yield* HttpApiTest.groups(QuaiApi, ["console", "devices"])
      const qr = yield* api.console.createPairingCode({ payload: { serverUrls: ["http://umbrel.local:3078"] } })
      expect(qr.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
      expect(qr.link).toBe(`quai://pair?code=${qr.code}&url=http%3A%2F%2Fumbrel.local%3A3078`)

      const store = yield* Devices
      expect(yield* store.holdsPairingCode(` ${qr.code.toLowerCase()} `)).toBe(true)
      expect(yield* store.holdsPairingCode("ABCDEFGH")).toBe(false)
      const paired = yield* api.devices.pair({ payload: { ...iphone, code: qr.code.toLowerCase() } })
      // The token names its home, so a Cloud of several homes finds it.
      expect(DeviceToken.homeOf(paired.token)).toEqual(Option.some(testHomeId))
      expect(yield* store.holdsToken(paired.token)).toBe(true)
      expect(yield* store.holdsToken(`${testHomeId}.${"x".repeat(43)}`)).toBe(false)
      expect(yield* store.holdsPairingCode(qr.code)).toBe(false)

      const again = yield* Effect.exit(api.devices.pair({ payload: { ...iphone, code: qr.code } }))
      expect(Exit.isFailure(again)).toBe(true)

      const late = yield* api.console.createPairingCode({ payload: { serverUrls: [] } })
      yield* TestClock.adjust("601 seconds")
      // Still linked (pinged all along): the code failed for its age.
      expect(Option.isSome(yield* (yield* HomeLink).home)).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(api.devices.pair({ payload: { ...iphone, code: late.code } })))).toBe(
        true
      )

      const devices = yield* api.console.devices()
      expect(devices.map((device) => [device.name, device.canStartActivities])).toEqual([["iPhone de Mathieu", true]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the iPhone routes need its token; a removed iPhone is locked out", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })

      const anonymous = yield* HttpApiTest.groups(QuaiApi, ["devices"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.devices.activities()))).toBe(true)

      const phone = yield* signedIn(token)
      expect(yield* phone.devices.activities()).toEqual([])
      // An app before channels still reports its Live Activities' tokens: taken, and left.
      yield* phone.devices.activityToken({ payload: { mediaKey: "movie:tmdb:1", pushToken: "act-1" } })
      expect((yield* (yield* Devices).targets("movie:tmdb:1"))[0]).toMatchObject({ deviceId, channel: null })

      yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.removeDevice({ params: { id: deviceId } })
      expect(Exit.isFailure(yield* Effect.exit(phone.devices.activities()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone that disconnects is forgotten, its flows and channels with it, the others kept", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const console = (yield* HttpApiTest.groups(QuaiApi, ["console"])).console
      const pair = Effect.gen(function*() {
        const { code } = yield* console.createPairingCode({ payload: { serverUrls: [] } })
        return yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({ payload: { ...iphone, code } })
      })
      const leaving = yield* pair
      const staying = yield* pair
      const phone = yield* signedIn(leaving.token)
      yield* (yield* Devices).openedChannel(leaving.deviceId, "movie:tmdb:1", "channel-1")

      yield* phone.devices.leave()

      expect((yield* console.devices()).map((device) => device.id)).toEqual([staying.deviceId])
      expect((yield* (yield* Devices).channels).filter((channel) => channel.deviceId === leaving.deviceId)).toEqual([])
      expect([...home.documents.keys()].filter((key) => key.includes(leaving.deviceId))).toEqual([])
      // Its token is worth nothing any more: leaving again is refused as any unknown iPhone is.
      expect(Exit.isFailure(yield* Effect.exit(phone.devices.leave()))).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone paired while a title downloads finds it at its first read", () =>
    Effect.gen(function*() {
      yield* connectedHome
      yield* (yield* Activities).handle({
        type: "media.added",
        subject: { kind: "media", key: "movie:tmdb:1", title: "Dune", mediaType: "movie" }
      })
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const shown = yield* (yield* signedIn(token)).devices.activities()
      expect(shown.map((activity) => [activity.attributes.key, activity.attributes.flowId])).toEqual([
        [`${deviceId}:download|movie:tmdb:1`, "download"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Remove takes a title on its way off its iPhone alone, at once; it starts again at its next step", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const engine = yield* Activities
      const pair = Effect.gen(function*() {
        const { code } = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
          payload: { serverUrls: [] }
        })
        return yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({ payload: { ...iphone, code } })
      })
      const mine = yield* pair
      const other = yield* pair
      const dune = { kind: "media" as const, key: "movie:tmdb:1", title: "Dune", mediaType: "movie" as const }
      yield* engine.handle({ type: "media.added", subject: dune })
      yield* engine.handle({
        type: "playback.started",
        subject: { kind: "playback", key: "playback:s1:i1", title: "Dune", player: "TV Salon" }
      })
      yield* engine.handle({
        type: "request.pending",
        subject: { kind: "request", key: "request:12", title: "Dune", mediaType: "movie", requester: "Julie" }
      })
      const phone = yield* signedIn(mine.token)
      const keys = Effect.map(phone.devices.activities(), (shown) => shown.map((activity) => activity.attributes.key))
      const key = `${mine.deviceId}:download|movie:tmdb:1`
      const playing = `${mine.deviceId}:playback|playback:s1:i1`
      const asked = `${mine.deviceId}:request|request:12`
      expect(yield* keys).toEqual([key, playing, asked])

      // Another iPhone's, a playback (its Stop ends it), a request (its answer does), one unknown:
      // not found, nothing goes.
      const refused = (named: string) =>
        Effect.map(Effect.flip(phone.devices.removeActivity({ payload: { key: named } })), (error) => error._tag)
      expect(yield* refused(`${other.deviceId}:download|movie:tmdb:1`)).toBe("NotFound")
      expect(yield* refused(playing)).toBe("NotFound")
      expect(yield* refused(asked)).toBe("NotFound")
      expect(yield* refused("nope")).toBe("NotFound")
      expect(yield* keys).toEqual([key, playing, asked])

      yield* phone.devices.removeActivity({ payload: { key } })
      expect(yield* keys).toEqual([playing, asked])
      // The other iPhone still follows it.
      expect([...(yield* engine.snapshot).activities.keys()]).toContain(`${other.deviceId}:download|movie:tmdb:1`)
      const removals = (yield* (yield* Journal).since(undefined)).entries.filter((entry) =>
        entry.kind === "activity.removed"
      )
      expect(removals.map((entry) => entry.text)).toEqual(["Dune removed from Live now on iPhone de Mathieu"])
      expect(removals.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Dune retiré d'En direct sur iPhone de Mathieu"
      ])
      // Removed again: it is no longer there.
      expect(yield* refused(key)).toBe("NotFound")

      // Grabbed after all: it is followed again, from that step.
      yield* engine.handle({ type: "media.grabbed", subject: dune, downloadId: "abc" })
      expect(yield* keys).toEqual([playing, asked, key])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone that allowed notifications before pairing gets alerts from the start", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const console_ = (yield* HttpApiTest.groups(QuaiApi, ["console"])).console
      const devices = (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices
      const first = yield* console_.createPairingCode({ payload: { serverUrls: [] } })
      const { deviceId } = yield* devices.pair({ payload: { ...iphone, code: first.code, notificationToken: "ntf-1" } })
      const second = yield* console_.createPairingCode({ payload: { serverUrls: [] } })
      yield* devices.pair({ payload: { ...iphone, name: "iPad", code: second.code } })

      expect(
        yield* Effect.map(
          (yield* Devices).alertRecipients("serviceDown"),
          (recipients) => recipients
        )
      ).toEqual([
        { deviceId, name: "iPhone de Mathieu", apnsEnvironment: "development", token: "ntf-1", language: "en" }
      ])
      expect((yield* console_.devices()).map((device) => [device.name, device.canNotify]).sort()).toEqual([
        ["iPad", false],
        ["iPhone de Mathieu", true]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone is written to in the language it reports, at pairing and each time it changes", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const console_ = (yield* HttpApiTest.groups(QuaiApi, ["console"])).console
      const qr = yield* console_.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code, notificationToken: "ntf-1", language: "fr" }
      })
      const language = Effect.map(
        Effect.flatMap(Devices, (devices) => devices.alertRecipients("serviceDown")),
        (recipients) => recipients.map((recipient) => recipient.language)
      )
      expect(yield* language).toEqual(["fr"])
      const phone = yield* signedIn(token)
      // A report that names no language (its token alone) leaves it as it was.
      yield* phone.devices.update({ payload: { notificationToken: "ntf-2" } })
      expect(yield* language).toEqual(["fr"])
      yield* phone.devices.update({ payload: { language: "en-GB" } })
      expect(yield* language).toEqual(["en"])
      yield* phone.devices.update({ payload: { language: "fr-CA" } })
      expect(yield* language).toEqual(["fr"])
      // A language Quai isn't in: English, as the app shows itself there.
      yield* phone.devices.update({ payload: { language: "es" } })
      expect(yield* language).toEqual(["en"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone's notification token sent after pairing makes it notified, and the console says so", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const console_ = (yield* HttpApiTest.groups(QuaiApi, ["console"])).console
      const qr = yield* console_.createPairingCode({ payload: { serverUrls: [] } })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      expect(
        yield* Effect.map(
          (yield* Devices).alertRecipients("serviceDown"),
          (recipients) => recipients
        )
      ).toEqual([])
      expect((yield* console_.devices()).map((device) => device.canNotify)).toEqual([false])

      const phone = yield* signedIn(token)
      yield* phone.devices.update({ payload: { timeZone: "Europe/Paris", notificationToken: "ntf-2" } })
      expect(
        yield* Effect.map(
          (yield* Devices).alertRecipients("serviceDown"),
          (recipients) => recipients
        )
      ).toEqual([
        { deviceId, name: "iPhone de Mathieu", apnsEnvironment: "development", token: "ntf-2", language: "en" }
      ])
      expect((yield* console_.devices()).map((device) => device.canNotify)).toEqual([true])
    }).pipe(Effect.provide(TestApp)))

  it.effect("lists the running activities to the iPhone", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* signedIn(token)
      yield* (yield* Activities).handle({
        type: "media.added",
        subject: { kind: "media", key: "movie:tmdb:1", title: "Dune", mediaType: "movie" }
      })
      const list = yield* api.devices.activities()
      expect(list.map((activity) => [activity.attributes.title, activity.attributes.steps[activity.content.step]?.id]))
        .toEqual([["Dune", "searching"]])
    }).pipe(Effect.provide(TestApp)))
})

describe("preferences", () => {
  it.effect("an iPhone's preferences hold no flow: its flows are its own, the built-in ones to start with", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedInTo(["devices", "flows"], token)
      // Its notifications as they stand, every kind until it chooses; and for the app of 3.8, its alert settings.
      expect(yield* phone.devices.preferences()).toEqual({
        notifiedAlerts: ["serviceDown", "diskLow", "arrHealth", "notConnectable"],
        alerts: settingsBeforeVpn
      })
      expect((yield* phone.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback", "request"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("keeps the Home tiles as the iPhone set them, their sizes and names it doesn't know included", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedIn(token)
      // A newer app may name a tile this Cloud never heard of: kept as it came.
      const homeTiles = { order: ["storage", "toFix", "aNewTile"], hidden: ["wanted"] }
      yield* phone.devices.savePreferences({ payload: { homeTiles } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(homeTiles)
      // The tiles it shows small, half the width.
      const sized = { ...homeTiles, small: ["storage", "aNewTile"] }
      yield* phone.devices.savePreferences({ payload: { homeTiles: sized } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(sized)

      // Its boards, kept as it set them; an iPhone without a second board says none.
      const boarded = { ...sized, boards: [["storage", "toFix"], ["aNewTile"]] }
      yield* phone.devices.savePreferences({ payload: { homeTiles: boarded } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(boarded)
      yield* phone.devices.savePreferences({ payload: { homeTiles: sized } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(sized)

      // The tiles of posters it shows extra large, a Seerr list's among them.
      const extraLarge = { ...sized, order: [...sized.order, "seerr:custom-13"], extraLarge: ["seerr:custom-13"] }
      yield* phone.devices.savePreferences({ payload: { homeTiles: extraLarge } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(extraLarge)

      // What it took off a tile, by names this Cloud needn't know.
      const chosen = { ...sized, notShown: [{ tile: "machine", names: ["network", "aNewMeasure"] }] }
      yield* phone.devices.savePreferences({ payload: { homeTiles: chosen } })
      expect((yield* phone.devices.preferences()).homeTiles).toEqual(chosen)
    }).pipe(Effect.provide(TestApp)))

  it.effect("keeps the Seerr lists of its Search tab: shown or not, and the ones it unchecked", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedIn(token)
      // Before it chose: nothing kept, the app shows every list.
      expect((yield* phone.devices.preferences()).seerrListsOnSearch).toBeUndefined()
      const chosen = { shown: false, unchecked: ["popularSeries", "custom-13"] }
      yield* phone.devices.savePreferences({ payload: { seerrListsOnSearch: chosen } })
      expect((yield* phone.devices.preferences()).seerrListsOnSearch).toEqual(chosen)
      yield* phone.devices.savePreferences({ payload: { seerrListsOnSearch: { shown: true, unchecked: [] } } })
      expect((yield* phone.devices.preferences()).seerrListsOnSearch).toEqual({ shown: true, unchecked: [] })
    }).pipe(Effect.provide(TestApp)))
})

describe("alerts: the home's settings, each iPhone's notifications", () => {
  const pairedPhone = (name: string, reads?: string) =>
    Effect.gen(function*() {
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, name, code: qr.code }
      })
      return yield* signedInTo(["devices", "alerts"], token, reads)
    })

  it.effect("one iPhone sets the home's alerts, every iPhone reads them", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const mathieu = yield* pairedPhone("Mathieu")
      const julie = yield* pairedPhone("Julie")
      expect(yield* julie.alerts.settings()).toEqual(settingsBeforeVpn)
      const home = {
        serviceDown: { enabled: true, afterMinutes: 15 },
        diskLow: { enabled: false, belowPercent: 10 },
        arrHealth: { enabled: true, level: "warning" as const },
        notConnectable: { enabled: false, afterMinutes: 30 }
      }
      expect(yield* mathieu.alerts.saveSettings({ payload: home })).toEqual(home)
      expect(yield* julie.alerts.settings()).toEqual(home)
      expect((yield* julie.alerts.active()).enabled).toEqual(["serviceDown", "arrHealth"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app that reads the VPN reads and sets VPN down; one from before leaves it as the home has it", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const current = yield* pairedPhone("Mathieu", `${appReads.vpn},${appReads.noWebhook}`)
      const before = yield* pairedPhone("Julie")
      expect(yield* current.alerts.settings()).toEqual(defaultAlertSettings)
      const ten = { ...defaultAlertSettings, vpnDown: { enabled: true, afterMinutes: 10 } }
      expect(yield* current.alerts.saveSettings({ payload: ten })).toEqual(ten)
      // The app from before saves the four kinds it knows: VPN down stays at the home's 10 minutes.
      const saved = yield* before.alerts.saveSettings({
        payload: { ...settingsBeforeVpn, diskLow: { enabled: true, belowPercent: 20 } }
      })
      expect(saved).toEqual({ ...settingsBeforeVpn, diskLow: { enabled: true, belowPercent: 20 } })
      expect(yield* current.alerts.settings()).toEqual({ ...ten, diskLow: { enabled: true, belowPercent: 20 } })
      expect((yield* current.alerts.active()).enabled).toContain("vpnDown")
      expect((yield* before.alerts.active()).enabled).not.toContain("vpnDown")
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone's VPN down notification: kept by an app that can't read it, chosen once its app reads it", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      // One iPhone, before and after its app's update.
      const before = yield* signedInTo(["devices"], token)
      const updated = yield* signedInTo(["devices"], token, appReads.vpn)
      expect((yield* before.devices.preferences()).notifiedAlerts).not.toContain("vpnDown")
      expect((yield* updated.devices.preferences()).notifiedAlerts).toContain("vpnDown")
      // The app from before lists the kinds it knows: this iPhone still hears of VPN down.
      const saved = yield* before.devices.savePreferences({ payload: { notifiedAlerts: ["diskLow"] } })
      expect(saved.notifiedAlerts).toEqual(["diskLow"])
      expect((yield* updated.devices.preferences()).notifiedAlerts).toEqual(["diskLow", "vpnDown"])
      // Updated, it turns it off itself.
      const chosen = yield* updated.devices.savePreferences({ payload: { notifiedAlerts: ["serviceDown"] } })
      expect(chosen.notifiedAlerts).toEqual(["serviceDown"])
      expect((yield* updated.devices.preferences()).notifiedAlerts).toEqual(["serviceDown"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("each iPhone chooses its own notifications; the home's thresholds stay the home's", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const mathieu = yield* pairedPhone("Mathieu")
      const julie = yield* pairedPhone("Julie")
      yield* mathieu.devices.savePreferences({ payload: { notifiedAlerts: ["diskLow"] } })
      expect((yield* mathieu.devices.preferences()).notifiedAlerts).toEqual(["diskLow"])
      expect((yield* julie.devices.preferences()).notifiedAlerts).toEqual([
        "serviceDown",
        "diskLow",
        "arrHealth",
        "notConnectable"
      ])
      // Saving something else keeps its choice.
      yield* mathieu.devices.savePreferences({ payload: { seerrUserId: 3 } })
      expect((yield* mathieu.devices.preferences()).notifiedAlerts).toEqual(["diskLow"])
      expect(yield* (yield* Devices).alertRecipients("diskLow")).toHaveLength(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the app of when alerts were per iPhone: its switches become its notifications, its thresholds are ignored", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const older = yield* pairedPhone("Mathieu")
      yield* older.devices.savePreferences({
        payload: {
          alerts: {
            serviceDown: { enabled: false, afterMinutes: 60 },
            diskLow: { enabled: true, belowPercent: 40 },
            arrHealth: { enabled: true, level: "warning" }
          }
        }
      })
      const read = yield* older.devices.preferences()
      // Not connectable came after it: it had no switch for it, so it is notified.
      expect(read.notifiedAlerts).toEqual(["diskLow", "arrHealth", "notConnectable"])
      expect(read.alerts).toEqual({
        serviceDown: { enabled: false, afterMinutes: 5 },
        diskLow: { enabled: true, belowPercent: 10 },
        arrHealth: { enabled: true, level: "error" },
        notConnectable: { enabled: true, afterMinutes: 15 }
      })
      expect(yield* older.alerts.settings()).toEqual(settingsBeforeVpn)
    }).pipe(Effect.provide(TestApp)))
})

describe("the viewers an iPhone follows", () => {
  const pairedTo = (answer: Parameters<typeof makeFakeHome>[0]) =>
    Effect.gen(function*() {
      yield* Effect.tap(makeFakeHome(answer), (home) => home.connect)
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      return yield* signedInTo(["devices", "flows"], token, appReads.flowFollows)
    })
  const names = (viewers: ReadonlyArray<{ readonly name: string }>) => viewers.map((viewer) => viewer.name)
  /** A second iPhone of the home, which chose nothing. */
  const julie = Effect.gen(function*() {
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, name: "iPhone de Julie", code: qr.code }
    })
    return yield* signedInTo(["devices", "flows"], token, appReads.flowFollows)
  })
  const titles = (activities: ReadonlyArray<{ readonly attributes: { readonly title: string } }>) =>
    activities.map((activity) => activity.attributes.title)
  const started = (title: string, viewer?: string) => ({
    type: "playback.started" as const,
    subject: {
      kind: "playback" as const,
      key: `playback:s:${title}`,
      title,
      player: "Salon TV",
      ...(viewer === undefined ? {} : { viewer })
    }
  })

  it.effect("Jellyfin's enabled users are the viewers to choose from", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({ answer: recordedHome({ "jellyfin GET /Users": "jellyfin/users.json" }) })
      expect(names(yield* phone.devices.viewers())).toEqual(["Admin", "Guest"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Jellyfin and Plex: the viewers of both, Jellyfin's first, a name both know once", () =>
    Effect.gen(function*() {
      const both = recordedHome({
        "jellyfin GET /Users": "jellyfin/users.json",
        "plex GET /accounts": "plex/accounts.json"
      })
      const phone = yield* pairedTo({ services: ["jellyfin", "plex"], answer: both })
      // Plex's account without a name (its own, of no one) is left out.
      expect(names(yield* phone.devices.viewers())).toEqual(["Admin", "Guest", "mathieu", "julie"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin silent beside Plex: Plex's viewers all the same", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({
        services: ["jellyfin", "plex"],
        answer: recordedHome({ "plex GET /accounts": "plex/accounts.json" })
      })
      expect(names(yield* phone.devices.viewers())).toEqual(["mathieu", "julie", "Guest"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no media server answering, or none reached: no viewer to choose but those chosen, without failing", () =>
    Effect.gen(function*() {
      const unanswered = yield* pairedTo({ answer: recordedHome({}) })
      expect(yield* unanswered.devices.viewers()).toEqual([])
      // Those it chose are still listed: they are the iPhone's, whatever its media server says.
      yield* unanswered.devices.savePreferences({ payload: { viewers: { names: ["Guest"], notNamed: false } } })
      expect(names(yield* unanswered.devices.viewers())).toEqual(["Guest"])
      const without = yield* pairedTo({
        services: ["radarr"],
        answer: recordedHome({ "jellyfin GET /Users": "jellyfin/users.json" })
      })
      expect(yield* without.devices.viewers()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the viewers an iPhone chose come first, one no server names any more too, then the others", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({ answer: recordedHome({ "jellyfin GET /Users": "jellyfin/users.json" }) })
      yield* phone.devices.savePreferences({
        payload: { viewers: { names: ["Guest", "Old account"], notNamed: false } }
      })
      expect(names(yield* phone.devices.viewers())).toEqual(["Guest", "Old account", "Admin"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone that chose nothing follows everyone, a playback of no named viewer too", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      yield* engine.handle([started("Outlander", "Guest"), started("Dune")])
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander", "Dune"])
      // Viewers chosen then all taken off: everyone again.
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      yield* engine.handle(started("Severance", "Admin"))
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander", "Dune", "Severance"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback of a viewer one iPhone doesn't follow is not its own: another iPhone still has it", () =>
    Effect.gen(function*() {
      const mine = yield* pairedTo({})
      yield* mine.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      const other = yield* julie
      const engine = yield* Activities
      yield* engine.handle([started("Outlander", "Guest"), started("Dune", "Admin"), started("Severance")])
      // Not Guest's, nor the one its server names no viewer of.
      expect(titles(yield* mine.devices.activities())).toEqual(["Dune"])
      expect(titles(yield* other.devices.activities())).toEqual(["Outlander", "Dune", "Severance"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Not named chosen: the playbacks no viewer is named of, alone or beside the viewers chosen", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: true } } })
      yield* engine.handle([started("Outlander", "Guest"), started("Dune")])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: true } } })
      yield* engine.handle([started("Severance", "Admin"), started("Silo")])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune", "Severance", "Silo"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a viewer taken off while they play: their playback leaves the iPhone at once, and its reading after brings nothing back", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const outlander = started("Outlander", "Guest")
      const reading = { ...outlander, type: "playback.progress" as const, values: { paused: false } }
      yield* engine.handle([outlander, started("Dune", "Admin")])
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
      // Ended by the change itself: the engine no longer runs it.
      expect([...(yield* engine.snapshot).activities.values()].map((activity) => activity.title)).toEqual(["Dune"])
      expect(yield* engine.handle(reading)).toEqual([])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a viewer followed again while they play: their playback is back at once, and only once", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const outlander = started("Outlander", "Guest")
      const reading = { ...outlander, type: "playback.progress" as const, values: { paused: false } }
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      // It started while its viewer wasn't followed: nothing, at its start nor at its readings.
      expect(yield* engine.handle(outlander)).toEqual([])
      expect(yield* engine.handle(reading)).toEqual([])
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander"])
      // Its next reading moves it on, and starts no second one.
      expect((yield* engine.handle(reading)).filter((push) => push._tag === "Start")).toEqual([])
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander"])
      // Stopped: the viewers saved again bring nothing back.
      yield* engine.handle({ ...outlander, type: "playback.stopped" })
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      const running = [...(yield* engine.snapshot).activities.values()].filter((activity) => activity.endedAt === null)
      expect(running).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a paused playback is not read again while nothing changes: its viewer followed again long after, it is back all the same", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      yield* engine.handle({ ...started("Outlander", "Guest"), values: { paused: true } })
      yield* TestClock.adjust("10 minutes")
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no playback flow on: the servers are no longer read, so what played is forgotten and not brought back", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const outlander = started("Outlander", "Guest")
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      yield* engine.handle(outlander)
      // As an app from before saves it: its filter names no viewer.
      const playback = { ...(yield* phone.flows.list()).find((flow) => flow.id === "playback")!, filter: {} }
      yield* phone.flows.save({ params: { id: "playback" }, payload: { ...playback, enabled: false } })
      yield* engine.tick()
      yield* phone.flows.save({ params: { id: "playback" }, payload: { ...playback, enabled: true } })
      yield* phone.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      expect(titles(yield* phone.devices.activities())).toEqual([])
      // Still playing after all: its next reading starts it.
      const pushes = yield* engine.handle({ ...outlander, type: "playback.progress", values: { paused: false } })
      expect(pushes.map((push) => [push._tag, push.activity.title])).toEqual([["Start", "Outlander"]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback's activity says where, whose, of what title and how far in; another activity doesn't", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const dune = {
        kind: "playback" as const,
        key: "playback:s1:i1",
        title: "Dune",
        player: "Salon TV",
        viewer: "Admin",
        of: { kind: "movie" as const, tmdbId: 438631 },
        runtimeMs: 7_200_000
      }
      yield* engine.handle([
        { type: "playback.started", subject: dune, values: { paused: false, startsAt: 60_000, endsAt: 7_260_000 } },
        { type: "media.added", subject: { kind: "media", key: "movie:tmdb:1", title: "Arrival", mediaType: "movie" } }
      ])
      const playing = yield* phone.devices.activities()
      expect(playing.map((activity) => activity.playback)).toEqual([
        {
          player: "Salon TV",
          viewer: "Admin",
          title: { kind: "movie", tmdbId: 438631 },
          runtimeSeconds: 7200,
          startsAt: 60
        },
        undefined
      ])
      // Paused a quarter in: where it holds, and no timeline that runs.
      yield* engine.handle({ type: "playback.progress", subject: dune, values: { paused: true, progress: 0.25 } })
      expect((yield* phone.devices.activities())[0]?.playback).toEqual({
        player: "Salon TV",
        viewer: "Admin",
        title: { kind: "movie", tmdbId: 438631 },
        runtimeSeconds: 7200,
        positionSeconds: 1800
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback whose server says neither who nor what, nor how long: its player alone", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      yield* (yield* Activities).handle({ ...started("Dune"), values: { paused: true } })
      expect((yield* phone.devices.activities()).map((activity) => activity.playback)).toEqual([{ player: "Salon TV" }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a flow saved with a player filter, from before: listed without it, and it follows every player", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({})
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedInTo(["devices", "flows"], token)
      const playback = (yield* phone.flows.list()).find((flow) => flow.id === "playback")!
      home.documents.set(`flows/${deviceId}/playback`, { ...playback, filter: { devices: ["Chrome"] } })
      expect((yield* phone.flows.list()).find((flow) => flow.id === "playback")?.filter).toEqual({})
      yield* (yield* Activities).handle(started("Dune", "Admin"))
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the title a playback is of may come after it started: its next reading says it", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const dune = started("Dune", "Admin")
      yield* engine.handle(dune)
      yield* engine.handle({
        type: "playback.progress",
        subject: { ...dune.subject, of: { kind: "movie", tmdbId: 438631 } },
        values: { paused: false }
      })
      expect((yield* phone.devices.activities())[0]?.playback?.title).toEqual({ kind: "movie", tmdbId: 438631 })
      // A reading that no longer says it (the server didn't answer for the title) takes it not away.
      yield* engine.handle({ type: "playback.progress", subject: dune.subject, values: { paused: true } })
      const playback = (yield* phone.devices.activities())[0]?.playback
      expect(playback?.title).toEqual({ kind: "movie", tmdbId: 438631 })
      expect(playback?.viewer).toBe("Admin")
    }).pipe(Effect.provide(TestApp)))

  it.effect("preferences saved by an older app, without viewers: those this iPhone chose stay", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const chosen = { names: ["Admin"], notNamed: true }
      yield* phone.devices.savePreferences({ payload: { viewers: chosen } })
      const saved = yield* phone.devices.savePreferences({ payload: { notifiedAlerts: ["serviceDown"] } })
      expect(saved.viewers).toEqual(chosen)
      expect((yield* phone.devices.preferences()).viewers).toEqual(chosen)
      yield* engine.handle([started("Outlander", "Guest"), started("Dune", "Admin")])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("preferences saved with the same viewers: what plays is not heard again, its next reading is", () =>
    Effect.gen(function*() {
      const mine = yield* pairedTo({})
      const engine = yield* Activities
      const outlander = started("Outlander", "Guest")
      yield* mine.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      yield* engine.handle(outlander)
      // Paired after it started, with no one following it: nothing of it runs for this iPhone yet.
      const other = yield* julie
      yield* other.devices.savePreferences({ payload: { notifiedAlerts: ["serviceDown"] } })
      yield* other.devices.savePreferences({ payload: { viewers: { names: [], notNamed: false } } })
      expect(titles(yield* other.devices.activities())).toEqual([])
      yield* engine.handle({ ...outlander, type: "playback.progress", values: { paused: false } })
      expect(titles(yield* other.devices.activities())).toEqual(["Outlander"])
    }).pipe(Effect.provide(TestApp)))

  /** One of the iPhone's playback flows saved to follow these players alone; none, every player again. */
  const followingPlayers = (phone: { readonly flows: Effect.Success<typeof julie>["flows"] }, players: Array<string>) =>
    Effect.gen(function*() {
      const playback = (yield* phone.flows.list()).find((flow) => flow.id === "playback")!
      return yield* phone.flows.save({ params: { id: "playback" }, payload: { ...playback, filter: { players } } })
    })
  const startedOn = (title: string, player: string) => ({
    ...started(title),
    subject: { ...started(title).subject, player }
  })

  it.effect("Jellyfin's devices are the players a playback flow can follow, most recently used first", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({ answer: recordedHome({ "jellyfin GET /Devices": "jellyfin/devices.json" }) })
      expect(names(yield* phone.flows.players())).toEqual(["iPad de Tania", "Salon TV", "Chrome"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Jellyfin and Plex: the players of both, Jellyfin's first, a name both know once", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({
        services: ["jellyfin", "plex"],
        answer: recordedHome({
          "jellyfin GET /Devices": "jellyfin/devices.json",
          "plex GET /devices": "plex/devices.json"
        })
      })
      expect(names(yield* phone.flows.players())).toEqual(["iPad de Tania", "Salon TV", "Chrome", "TV Salon"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin silent beside Plex: Plex's players all the same", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({
        services: ["jellyfin", "plex"],
        answer: recordedHome({ "plex GET /devices": "plex/devices.json" })
      })
      expect(names(yield* phone.flows.players())).toEqual(["TV Salon", "Chrome"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no media server answering, or none in the home: no player to choose, without failing", () =>
    Effect.gen(function*() {
      const unanswered = yield* pairedTo({ answer: recordedHome({}) })
      expect(yield* unanswered.flows.players()).toEqual([])
      const without = yield* pairedTo({
        services: ["radarr"],
        answer: recordedHome({ "jellyfin GET /Devices": "jellyfin/devices.json" })
      })
      expect(yield* without.flows.players()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback on a player one iPhone's flow doesn't follow is not its own: another iPhone still has it", () =>
    Effect.gen(function*() {
      const mine = yield* pairedTo({})
      const saved = yield* followingPlayers(mine, ["Salon TV"])
      expect(saved.filter).toEqual({ players: ["Salon TV"] })
      const other = yield* julie
      yield* (yield* Activities).handle([startedOn("Outlander", "iPad de Tania"), startedOn("Dune", "Salon TV")])
      expect(titles(yield* mine.devices.activities())).toEqual(["Dune"])
      expect(titles(yield* other.devices.activities())).toEqual(["Outlander", "Dune"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a player taken off a flow while it plays: its playback leaves at once; followed again, it is back at once", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      yield* engine.handle([startedOn("Outlander", "iPad de Tania"), startedOn("Dune", "Salon TV")])
      yield* followingPlayers(phone, ["Salon TV"])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
      // Ended by the change itself: the engine no longer runs it.
      expect([...(yield* engine.snapshot).activities.values()].map((activity) => activity.title)).toEqual(["Dune"])
      // No player named: every player again.
      yield* followingPlayers(phone, [])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune", "Outlander"])
    }).pipe(Effect.provide(TestApp)))

  /** The iPhone's playback flow saved to follow these viewers alone. */
  const followingViewers = (
    phone: { readonly flows: Effect.Success<typeof julie>["flows"] },
    viewers: { readonly names: Array<string>; readonly notNamed: boolean }
  ) =>
    Effect.gen(function*() {
      const playback = (yield* phone.flows.list()).find((flow) => flow.id === "playback")!
      return yield* phone.flows.save({
        params: { id: "playback" },
        payload: { ...playback, filter: { ...playback.filter, viewers } }
      })
    })

  it.effect("a playback flow follows the viewers its filter names: another's playback is not its own, at once", () =>
    Effect.gen(function*() {
      const mine = yield* pairedTo({})
      const other = yield* julie
      const engine = yield* Activities
      yield* engine.handle([started("Outlander", "Guest"), started("Dune", "Admin"), started("Severance")])
      const saved = yield* followingViewers(mine, { names: ["Admin"], notNamed: false })
      expect(saved.filter.viewers).toEqual({ names: ["Admin"], notNamed: false })
      expect(titles(yield* mine.devices.activities())).toEqual(["Dune"])
      expect(titles(yield* other.devices.activities())).toEqual(["Outlander", "Dune", "Severance"])
      // Not named beside them, then everyone again: back at once.
      yield* followingViewers(mine, { names: ["Admin"], notNamed: true })
      expect(titles(yield* mine.devices.activities())).toEqual(["Dune", "Severance"])
      yield* followingViewers(mine, { names: [], notNamed: false })
      expect(titles(yield* mine.devices.activities())).toEqual(["Dune", "Severance", "Outlander"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the viewers an app from before chose for its iPhone are its playback flows', until a flow has its own", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      const filters = Effect.map(phone.flows.list(), (flows) => flows.map((flow) => [flow.id, flow.filter.viewers]))
      yield* phone.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      // Read in the flow's filter, the playback flow's alone.
      expect(yield* filters).toEqual([
        ["download", undefined],
        ["playback", { names: ["Admin"], notNamed: false }],
        ["request", undefined]
      ])
      yield* engine.handle([started("Outlander", "Guest"), started("Dune", "Admin")])
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune"])
      // They are the flow's own from then on, no longer the iPhone's preferences'.
      expect((yield* phone.devices.preferences()).viewers).toBeUndefined()
      yield* followingViewers(phone, { names: [], notNamed: false })
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune", "Outlander"])
      expect((yield* filters)[1]).toEqual(["playback", { names: [], notNamed: false }])
      // Reset: everyone, as Quai ships it, not the viewers chosen before.
      yield* followingViewers(phone, { names: ["Admin"], notNamed: false })
      expect((yield* phone.flows.reset({ params: { id: "playback" } })).filter).toEqual({})
      expect(titles(yield* phone.devices.activities())).toEqual(["Dune", "Outlander"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before reads a filter without players nor viewers, which would fail its whole list", () =>
    Effect.gen(function*() {
      yield* Effect.tap(makeFakeHome({}), (home) => home.connect)
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const before = yield* signedInTo(["devices", "flows"], token)
      const current = yield* signedInTo(["devices", "flows"], token, appReads.flowFollows)
      const filterOf = (api: typeof before) =>
        Effect.map(api.flows.list(), (flows) => flows.find((flow) => flow.id === "playback")!.filter)
      // The viewers it chose for the whole iPhone, and a flow the app after it saved.
      yield* before.devices.savePreferences({ payload: { viewers: { names: ["Admin"], notNamed: false } } })
      expect(yield* filterOf(before)).toEqual({})
      expect(yield* filterOf(current)).toEqual({ viewers: { names: ["Admin"], notNamed: false } })
      // Saved by the app after it, with players beside them.
      const playback = (yield* current.flows.list()).find((flow) => flow.id === "playback")!
      const follows = { players: ["Salon TV"], viewers: { names: ["Admin"], notNamed: false } }
      yield* current.flows.save({ params: { id: "playback" }, payload: { ...playback, filter: follows } })
      expect(yield* filterOf(before)).toEqual({})
      expect(yield* filterOf(current)).toEqual(follows)
      // The app from before saves the flow as it read it, renamed: what it follows stays.
      const read = (yield* before.flows.list()).find((flow) => flow.id === "playback")!
      const renamed = yield* before.flows.save({ params: { id: "playback" }, payload: { ...read, name: "TV" } })
      expect(renamed).toMatchObject({ name: "TV", filter: {} })
      expect(yield* filterOf(current)).toEqual(follows)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback flow reset to how Quai ships it follows every player again, at once", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({})
      const engine = yield* Activities
      yield* followingPlayers(phone, ["Salon TV"])
      // Paused: its server sends no reading again while nothing changes.
      yield* engine.handle({ ...startedOn("Outlander", "iPad de Tania"), values: { paused: true } })
      expect(titles(yield* phone.devices.activities())).toEqual([])
      expect((yield* phone.flows.reset({ params: { id: "playback" } })).filter).toEqual({})
      expect(titles(yield* phone.devices.activities())).toEqual(["Outlander"])
    }).pipe(Effect.provide(TestApp)))
})

describe("an iPhone's own flows", () => {
  it.effect("Downloaded: an app from before reads the Importing step on Imported, and what it saves stays on Downloaded", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const before = yield* signedInTo(["flows"], token)
      const current = yield* signedInTo(["flows"], token, appReads.downloaded)
      const events = (flow: Flow) => flow.steps.map((step) => step.on)
      const downloadOf = (api: typeof before) =>
        Effect.map(api.flows.list(), (flows) => flows.find((flow) => flow.id === "download")!)
      const asBefore = ["media.added", "media.grabbed", "media.imported", "media.available"]
      const asNow = ["media.added", "media.grabbed", "media.downloaded", "media.available"]

      expect(events(yield* downloadOf(before))).toEqual(asBefore)
      expect(events(yield* downloadOf(current))).toEqual(asNow)
      expect((yield* before.flows.catalog()).map((event) => event.type)).not.toContain("media.downloaded")
      expect((yield* current.flows.catalog()).map((event) => event.type)).toContain("media.downloaded")

      // It saves the flow as it read it, another color: read back the same, and on Downloaded by the app that reads it.
      const saved = yield* before.flows.save({
        params: { id: "download" },
        payload: { ...(yield* downloadOf(before)), color: "#123456" }
      })
      expect(events(saved)).toEqual(asBefore)
      expect(yield* downloadOf(current)).toMatchObject({ color: "#123456" })
      expect(events(yield* downloadOf(current))).toEqual(asNow)
      // An iPhone that offers both events chose Imported itself. A later read must keep it.
      const chosen = yield* current.flows.save({ params: { id: "download" }, payload: yield* downloadOf(before) })
      expect(events(chosen)).toEqual(asBefore)
      expect(events(yield* downloadOf(current))).toEqual(asBefore)
      expect(events(yield* downloadOf(before))).toEqual(asBefore)
      yield* before.flows.save({ params: { id: "download" }, payload: { ...chosen, color: "#789abc" } })
      expect(events(yield* downloadOf(current))).toEqual(asBefore)
      expect(events(yield* before.flows.reset({ params: { id: "download" } }))).toEqual(asBefore)
      expect(events(yield* current.flows.reset({ params: { id: "download" } }))).toEqual(asNow)
    }).pipe(Effect.provide(TestApp)))

  it.effect("create, edit and delete a flow; a built-in one deleted comes back by its reset", () =>
    Effect.gen(function*() {
      yield* connectedHome
      // The app edits the flows, as a paired iPhone: without its token, nothing.
      const anonymous = yield* HttpApiTest.groups(QuaiApi, ["flows"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.flows.list()))).toBe(true)
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* signedInTo(["flows"], token)
      const download = (yield* api.flows.list()).find((flow) => flow.id === "download")!
      const anime = yield* api.flows.save({
        params: { id: "anime" },
        payload: { ...download, id: "anime", name: "Anime", builtIn: true, filter: { mediaType: "series" } }
      })
      expect(anime.builtIn).toBe(false)
      expect((yield* api.flows.list()).map((flow) => flow.id)).toEqual([
        "download",
        "playback",
        "request",
        "anime"
      ])

      const bad = yield* Effect.exit(api.flows.save({
        params: { id: "bad" },
        payload: {
          ...download,
          id: "bad",
          steps: [download.steps[0]!, { ...download.steps[1]!, on: "request.pending" }]
        }
      }))
      expect(Exit.isFailure(bad)).toBe(true)
      const wrongButton = yield* Effect.exit(api.flows.save({
        params: { id: "bad" },
        payload: {
          ...download,
          id: "bad",
          steps: [download.steps[0]!, { ...download.steps[1]!, actions: ["playback.stop"] }]
        }
      }))
      expect(Exit.isFailure(wrongButton)).toBe(true)
      const oneStepNoEnd = yield* Effect.exit(
        api.flows.save({ params: { id: "bad" }, payload: { ...download, id: "bad", steps: [download.steps[1]!] } })
      )
      expect(Exit.isFailure(oneStepNoEnd)).toBe(true)
      // A name of spaces alone: refused by Quai, not only by the editor.
      const blank = yield* Effect.exit(
        api.flows.save({ params: { id: "bad" }, payload: { ...download, id: "bad", name: "  " } })
      )
      expect(Exit.isFailure(blank)).toBe(true)

      yield* api.flows.save({ params: { id: "download" }, payload: { ...download, color: "#123456" } })
      expect((yield* api.flows.list()).find((flow) => flow.id === "download")?.color).toBe("#123456")
      expect((yield* api.flows.reset({ params: { id: "download" } })).color).toBe("#FFC230")

      yield* api.flows.remove({ params: { id: "anime" } })
      // A built-in flow is this iPhone's to delete too, and stays deleted: an iPhone may want no flow.
      yield* api.flows.remove({ params: { id: "request" } })
      expect((yield* api.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback"])
      expect(Exit.isFailure(yield* Effect.exit(api.flows.remove({ params: { id: "request" } })))).toBe(true)
      expect((yield* api.flows.reset({ params: { id: "request" } })).id).toBe("request")
      expect((yield* api.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback", "request"])
      expect(Exit.isFailure(yield* Effect.exit(api.flows.reset({ params: { id: "anime" } })))).toBe(true)
      // A test plays on the iPhone that asks; a flow that doesn't exist is not found.
      yield* api.flows.test({ params: { id: "download" } })
      expect(Exit.isFailure(yield* Effect.exit(api.flows.test({ params: { id: "nope" } })))).toBe(true)
      expect((yield* api.flows.catalog()).length).toBeGreaterThan(5)
      expect((yield* api.flows.actions()).map((activity) => activity.type)).toEqual([
        "playback.playPause",
        "playback.stop",
        "request.approve",
        "request.decline"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("one iPhone's flows are its own: another neither sees, changes, deletes nor tests them", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const console = (yield* HttpApiTest.groups(QuaiApi, ["console"])).console
      const pair = (name: string) =>
        Effect.gen(function*() {
          const qr = yield* console.createPairingCode({ payload: { serverUrls: [] } })
          const paired = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
            payload: { ...iphone, name, code: qr.code }
          })
          return { deviceId: paired.deviceId, api: yield* signedInTo(["flows"], paired.token) }
        })
      const mathieu = yield* pair("Mathieu")
      const julie = yield* pair("Julie")
      const ids = (api: typeof mathieu.api) => Effect.map(api.flows.list(), (flows) => flows.map((flow) => flow.id))

      const download = (yield* mathieu.api.flows.list()).find((flow) => flow.id === "download")!
      yield* mathieu.api.flows.save({ params: { id: "anime" }, payload: { ...download, id: "anime", name: "Anime" } })
      yield* mathieu.api.flows.save({ params: { id: "download" }, payload: { ...download, color: "#123456" } })
      expect(yield* ids(julie.api)).toEqual(["download", "playback", "request"])
      expect((yield* julie.api.flows.list()).find((flow) => flow.id === "download")?.color).toBe("#FFC230")
      expect(Exit.isFailure(yield* Effect.exit(julie.api.flows.remove({ params: { id: "anime" } })))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(julie.api.flows.test({ params: { id: "anime" } })))).toBe(true)

      // Julie wants no download flow: Mathieu's stays.
      yield* julie.api.flows.remove({ params: { id: "download" } })
      expect(yield* ids(julie.api)).toEqual(["playback", "request"])
      expect(yield* ids(mathieu.api)).toEqual(["download", "playback", "request", "anime"])

      // An iPhone removed from the console: its flows go with it.
      yield* console.removeDevice({ params: { id: mathieu.deviceId } })
      expect([...home.documents.keys()].filter((key) => key.includes(mathieu.deviceId))).toEqual([])
      expect(yield* ids(julie.api)).toEqual(["playback", "request"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an activity swiped away is forgotten with where it was, until the iPhone shows it again", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedIn(token)
      const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", player: "TV Salon" }
      yield* (yield* Activities).handle({ type: "playback.started", subject: tv, values: { paused: true } })
      const key = `${deviceId}:playback|playback:s1:i1`
      const store = yield* Devices
      // Its Live Activity started on a channel a while ago.
      yield* store.openedChannel(deviceId, key, "ch-1")
      yield* TestClock.adjust("1 minute")
      const target = () =>
        Effect.map(store.targets(key), (all) => all.find((pushTarget) => pushTarget.deviceId === deviceId)!)

      yield* phone.devices.shownActivities({ payload: { keys: [key] } })
      expect((yield* target()).channel).toBe("ch-1")

      // Swiped away: where it was is kept, and its channel closes.
      yield* phone.devices.shownActivities({ payload: { keys: [] } })
      expect(yield* target()).toMatchObject({ channel: null, dismissed: { stepIndex: 0, paused: true } })
      expect((yield* store.channels).map((channel) => channel.closesAt)).toEqual([60_000])
    }).pipe(Effect.provide(TestApp)))
})

describe("quiet", () => {
  it.effect("the iPhone says when its Focus filter turns quiet on and off", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedIn(token)
      const quiet = Effect.map(
        (yield* Devices).targets("download|movie:tmdb:1"),
        (all) => all.find((target) => target.deviceId === deviceId)!.quiet
      )
      expect(yield* quiet).toBe(false)

      yield* phone.devices.update({ payload: { quiet: true } })
      expect(yield* quiet).toBe(true)
      // Another change leaves it as it is.
      yield* phone.devices.update({ payload: { name: "iPhone 17" } })
      expect(yield* quiet).toBe(true)
      yield* phone.devices.update({ payload: { quiet: false } })
      expect(yield* quiet).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the journal says when an iPhone turns quiet on or off, once per change", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const phone = yield* signedIn(token)
      const journal = yield* Journal
      const quietLines = Effect.map(
        journal.history({ limit: 20 }),
        (page) => page.entries.filter((entry) => entry.kind.startsWith("quiet.")).map((entry) => entry.kind)
      )

      // Not quiet, said again (the app's report each time it opens): nothing to journal.
      yield* phone.devices.update({ payload: { quiet: false } })
      expect(yield* quietLines).toEqual([])
      yield* phone.devices.update({ payload: { quiet: true } })
      yield* phone.devices.update({ payload: { quiet: true } })
      yield* phone.devices.update({ payload: { timeZone: "Europe/Paris" } })
      yield* phone.devices.update({ payload: { quiet: false } })
      expect([...(yield* quietLines)].sort()).toEqual(["quiet.off", "quiet.on"])
      const page = yield* journal.history({ limit: 20 })
      expect(page.entries.find((entry) => entry.kind === "quiet.on")).toMatchObject({
        deviceName: "iPhone de Mathieu",
        text: "iPhone de Mathieu is quiet: downloads notify once ready, without a Live Activity",
        headline: "iPhone de Mathieu",
        subline: "Quiet"
      })
      const french = (kind: string) => {
        const entry = inLanguageDeep(page.entries.find((each) => each.kind === kind)!, "fr")
        return [entry.text, entry.subline]
      }
      expect(french("quiet.on")).toEqual([
        "iPhone de Mathieu est silencieux\u00a0: les téléchargements préviennent une fois prêts, sans Activité en direct",
        "Silencieux"
      ])
      expect(french("quiet.off")).toEqual([
        "iPhone de Mathieu n'est plus silencieux\u00a0: les téléchargements affichent leur Activité en direct",
        "Plus silencieux"
      ])
    }).pipe(Effect.provide(TestApp)))
})

describe("quietTurned", () => {
  it("turns on or off only when the report differs from what was known", () => {
    expect(quietTurned(false, true)).toEqual(Option.some(true))
    expect(quietTurned(true, false)).toEqual(Option.some(false))
    expect(quietTurned(true, true)).toEqual(Option.none())
    expect(quietTurned(false, false)).toEqual(Option.none())
    expect(quietTurned(true, undefined)).toEqual(Option.none())
  })
})

describe("test notification", () => {
  const paired = (notificationToken?: string) =>
    Effect.gen(function*() {
      yield* connectedHome
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code, ...(notificationToken === undefined ? {} : { notificationToken }) }
      })
      return yield* signedIn(token)
    })

  it.effect("reaches the iPhone that asked, as a plain notification", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const phone = yield* paired("ntf-1")
      yield* phone.devices.testNotification()
      expect(sent).toEqual([{
        pushType: "alert",
        environment: "development",
        deviceToken: "ntf-1",
        priority: 10,
        body: {
          aps: {
            alert: { title: "Quai notifications work", body: "Alerts and what is gone will reach this iPhone." },
            sound: "default",
            "thread-id": "test"
          }
        }
      }])
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })

  it.effect("is written in French for an iPhone in French", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const phone = yield* paired("ntf-1")
      yield* phone.devices.update({ payload: { language: "fr-FR" } })
      yield* phone.devices.testNotification()
      expect(sent.map((request) => (request.body as { aps: { alert: unknown } }).aps.alert)).toStrictEqual([{
        title: "Les notifications de Quai fonctionnent",
        body: "Les alertes et ce qui est parti arriveront sur cet iPhone."
      }])
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })

  it.effect("says Quai Home has no token for an iPhone that never sent one, and sends nothing", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const phone = yield* paired()
      const error = yield* Effect.flip(phone.devices.testNotification())
      expect(error).toMatchObject({
        _tag: "NoNotificationToken",
        message: "Quai Home has no notification token for this iPhone yet: allow notifications, then open Quai again."
      })
      expect(inLanguage(error.message, "fr")).toBe(
        "Quai Home n'a pas encore de jeton de notification pour cet iPhone\u00a0: autorisez les notifications, puis ouvrez Quai de nouveau."
      )
      expect(sent).toEqual([])
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })

  it.effect("says what Apple answered, journals it, and forgets a token Apple says is gone", () => {
    const sent: Array<ApnsRequest> = []
    const gone = new ApnsError({ status: 410, reason: "Unregistered", tokenGone: true })
    return Effect.gen(function*() {
      const phone = yield* paired("dead-1")
      const error = yield* Effect.flip(phone.devices.testNotification())
      expect(error).toMatchObject({
        _tag: "NotificationRefused",
        message: "Apple refused it: Unregistered"
      })
      expect(inLanguage(error.message, "fr")).toBe("Apple l'a refusée\u00a0: Unregistered")
      const journal = yield* Journal
      const refusals = (yield* journal.history({ limit: 5 })).entries.filter((entry) => entry.kind === "push.refused")
      expect(refusals.map((entry) => entry.text)).toEqual([
        "Apple refused the notification for iPhone de Mathieu: Unregistered"
      ])
      expect(refusals.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Apple a refusé la notification pour iPhone de Mathieu\u00a0: Unregistered"
      ])
      expect(yield* Effect.flip(phone.devices.testNotification())).toMatchObject({ _tag: "NoNotificationToken" })
    }).pipe(Effect.provide(testAppPushingTo(sent, () => gone)))
  })

  it.effect("says Quai Cloud didn't send it when no APNs key is there, and journals it as the Cloud's", () =>
    Effect.gen(function*() {
      const phone = yield* paired("ntf-1")
      const error = yield* Effect.flip(phone.devices.testNotification())
      expect(error).toMatchObject({ _tag: "NotificationRefused" })
      expect(inLanguage(error.message, "en")).toMatch(/^Quai Cloud didn't send it: /)
      expect(inLanguage(error.message, "fr")).toMatch(/^Quai Cloud ne l'a pas envoyée\u00a0: /)
      // Quai Cloud's refusal, journaled as its own: not Apple's.
      const [entry] = (yield* (yield* Journal).history({ limit: 1 })).entries
      expect(entry).toMatchObject({ source: "cloud", kind: "push.refused" })
      expect(inLanguage(entry!.text, "en")).toMatch(/^Quai Cloud didn't send the notification for iPhone de Mathieu: /)
      expect(inLanguage(entry!.text, "fr")).toMatch(
        /^Quai Cloud n'a pas envoyé la notification pour iPhone de Mathieu\u00a0: /
      )
    }).pipe(Effect.provide(TestApp)))
})
