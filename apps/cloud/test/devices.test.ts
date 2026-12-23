import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, defaultAlertSettings, DeviceAuth, type Flow, QuaiApi } from "@quai/api"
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
        subject: { kind: "playback", key: "playback:s1:i1", title: "Dune", device: "TV Salon" }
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
      expect((yield* (yield* Journal).since(undefined)).entries.map((entry) => entry.text)).toContain(
        "Dune removed from Live now on iPhone de Mathieu"
      )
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
        { deviceId, name: "iPhone de Mathieu", apnsEnvironment: "development", token: "ntf-1" }
      ])
      expect((yield* console_.devices()).map((device) => [device.name, device.canNotify]).sort()).toEqual([
        ["iPad", false],
        ["iPhone de Mathieu", true]
      ])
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
        { deviceId, name: "iPhone de Mathieu", apnsEnvironment: "development", token: "ntf-2" }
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
      expect((yield* phone.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback", "request", "today"])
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

describe("the players to choose from", () => {
  const pairedTo = (answer: Parameters<typeof makeFakeHome>[0]) =>
    Effect.gen(function*() {
      yield* Effect.tap(makeFakeHome(answer), (home) => home.connect)
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      return yield* signedInTo(["devices", "flows"], token)
    })
  const playbackOf = (flows: ReadonlyArray<{ readonly id: string; readonly devices?: unknown }>) =>
    flows.find((flow) => flow.id === "playback")

  it.effect("the playback flow lists Jellyfin's devices as its players; the other flows none", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({ answer: recordedHome({ "jellyfin GET /Devices": "jellyfin/devices.json" }) })
      const flows = yield* phone.flows.list()
      expect(playbackOf(flows)?.devices).toEqual([
        { name: "iPad de Tania", lastUser: "Guest" },
        { name: "Salon TV", lastUser: "Admin" },
        { name: "Chrome", lastUser: "Admin" }
      ])
      expect(flows.filter((flow) => flow.devices !== undefined).map((flow) => flow.id)).toEqual(["playback"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home on Jellyfin and Plex: the players of both, Jellyfin's first, a name both know once", () =>
    Effect.gen(function*() {
      const both = recordedHome({
        "jellyfin GET /Devices": "jellyfin/devices.json",
        "plex GET /devices": "plex/devices.json"
      })
      const phone = yield* pairedTo({ services: ["jellyfin", "plex"], answer: both })
      expect(playbackOf(yield* phone.flows.list())?.devices).toEqual([
        { name: "iPad de Tania", lastUser: "Guest" },
        { name: "Salon TV", lastUser: "Admin" },
        { name: "Chrome", lastUser: "Admin" },
        { name: "TV Salon" }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin silent beside Plex: Plex's players all the same", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({
        services: ["jellyfin", "plex"],
        answer: recordedHome({ "plex GET /devices": "plex/devices.json" })
      })
      expect(playbackOf(yield* phone.flows.list())?.devices).toEqual([{ name: "TV Salon" }, { name: "Chrome" }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin not answering, or not reached: the flows list all the same, without devices", () =>
    Effect.gen(function*() {
      const unanswered = yield* pairedTo({ answer: recordedHome({}) })
      expect(playbackOf(yield* unanswered.flows.list())?.devices).toBeUndefined()
      const without = yield* pairedTo({
        services: ["radarr"],
        answer: recordedHome({ "jellyfin GET /Devices": "jellyfin/devices.json" })
      })
      expect(playbackOf(yield* without.flows.list())?.devices).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("the devices a playback flow follows come first, then the others Jellyfin knows", () =>
    Effect.gen(function*() {
      const phone = yield* pairedTo({ answer: recordedHome({ "jellyfin GET /Devices": "jellyfin/devices.json" }) })
      const playback = playbackOf(yield* phone.flows.list()) as Flow
      const { devices: _devices, ...flow } = playback as Flow & { readonly devices?: unknown }
      yield* phone.flows.save({
        params: { id: "playback" },
        payload: { ...flow, filter: { devices: ["Chrome", "Old TV"] } }
      })
      expect(playbackOf(yield* phone.flows.list())?.devices).toEqual([
        { name: "Chrome", lastUser: "Admin" },
        { name: "Old TV" },
        { name: "iPad de Tania", lastUser: "Guest" },
        { name: "Salon TV", lastUser: "Admin" }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a playback on a device one iPhone's flow doesn't follow is its own: another iPhone still has it", () =>
    Effect.gen(function*() {
      const mine = yield* pairedTo({})
      const playback = playbackOf(yield* mine.flows.list()) as Flow
      const { devices: _devices, ...flow } = playback as Flow & { readonly devices?: unknown }
      yield* mine.flows.save({ params: { id: "playback" }, payload: { ...flow, filter: { devices: ["Salon TV"] } } })
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, name: "iPhone de Julie", code: qr.code }
      })
      const julie = yield* signedIn(token)
      yield* (yield* Activities).handle({
        type: "playback.started",
        subject: { kind: "playback", key: "playback:s1:i1", title: "Outlander", device: "iPad de Tania" }
      })
      expect(yield* mine.devices.activities()).toEqual([])
      expect((yield* julie.devices.activities()).map((activity) => activity.attributes.title)).toEqual(["Outlander"])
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
        "today",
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
      yield* api.flows.remove({ params: { id: "today" } })
      expect((yield* api.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback", "request"])
      expect(Exit.isFailure(yield* Effect.exit(api.flows.remove({ params: { id: "today" } })))).toBe(true)
      expect((yield* api.flows.reset({ params: { id: "today" } })).id).toBe("today")
      expect((yield* api.flows.list()).map((flow) => flow.id)).toEqual(["download", "playback", "request", "today"])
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
      expect(yield* ids(julie.api)).toEqual(["download", "playback", "request", "today"])
      expect((yield* julie.api.flows.list()).find((flow) => flow.id === "download")?.color).toBe("#FFC230")
      expect(Exit.isFailure(yield* Effect.exit(julie.api.flows.remove({ params: { id: "anime" } })))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(julie.api.flows.test({ params: { id: "anime" } })))).toBe(true)

      // Julie wants no download flow: Mathieu's stays.
      yield* julie.api.flows.remove({ params: { id: "download" } })
      expect(yield* ids(julie.api)).toEqual(["playback", "request", "today"])
      expect(yield* ids(mathieu.api)).toEqual(["download", "playback", "request", "today", "anime"])

      // An iPhone removed from the console: its flows go with it.
      yield* console.removeDevice({ params: { id: mathieu.deviceId } })
      expect([...home.documents.keys()].filter((key) => key.includes(mathieu.deviceId))).toEqual([])
      expect(yield* ids(julie.api)).toEqual(["playback", "request", "today"])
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
      const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", device: "TV Salon" }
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
        text: "iPhone de Mathieu is quiet: downloads notify once ready, without a Live Activity"
      })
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

  it.effect("says Quai Home has no token for an iPhone that never sent one, and sends nothing", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      const phone = yield* paired()
      const error = yield* Effect.flip(phone.devices.testNotification())
      expect(error).toMatchObject({ _tag: "NoNotificationToken" })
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
      const journal = yield* Journal
      expect((yield* journal.history({ limit: 5 })).entries.map((entry) => entry.text)).toContain(
        "Apple refused the notification for iPhone de Mathieu: Unregistered"
      )
      expect(yield* Effect.flip(phone.devices.testNotification())).toMatchObject({ _tag: "NoNotificationToken" })
    }).pipe(Effect.provide(testAppPushingTo(sent, () => gone)))
  })

  it.effect("says Quai Cloud didn't send it when no APNs key is there, and journals it as the Cloud's", () =>
    Effect.gen(function*() {
      const phone = yield* paired("ntf-1")
      const error = yield* Effect.flip(phone.devices.testNotification())
      expect(error).toMatchObject({
        _tag: "NotificationRefused",
        message: expect.stringMatching(/^Quai Cloud didn't send it: /)
      })
      // Quai Cloud's refusal, journaled as its own: not Apple's.
      const [entry] = (yield* (yield* Journal).history({ limit: 1 })).entries
      expect(entry).toMatchObject({ source: "cloud", kind: "push.refused" })
      expect(entry?.text).toMatch(/^Quai Cloud didn't send the notification for iPhone de Mathieu: /)
    }).pipe(Effect.provide(TestApp)))
})
