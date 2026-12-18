import {
  CurrentDevice,
  InvalidPairingCode,
  type JournalNote,
  NoNotificationToken,
  NotificationRefused,
  QuaiApi
} from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Alerts } from "../alerts/Alerts.ts"
import { notifiedByPerIphoneSettings, olderAppSettings } from "../alerts/Decision.ts"
import { ActionRunner } from "../flows/ActionRunner.ts"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownerOf } from "../flows/Owned.ts"
import { attributesFor, contentFor } from "../flows/Targeting.ts"
import { Devices, isNotifiedOffline, notifiedAlertKinds } from "../home/Devices.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { Notifier } from "../push/Notifier.ts"
import { refusalText, sendTest } from "../push/PlainNotification.ts"
import { AppReads, notifiedWithUnread, readableKind } from "./AppReads.ts"
import { makeForgetIphone } from "./forgetIphone.ts"

/**
 * The journal's line for an iPhone turning quiet on or off: when a download skipped its Live
 * Activity, the journal says whether this iPhone was quiet then.
 */
export const quietNote = (deviceName: string, quiet: boolean): JournalNote => ({
  level: "info",
  source: "home",
  kind: quiet ? "quiet.on" : "quiet.off",
  text: quiet
    ? `${deviceName} is quiet: downloads notify once ready, without a Live Activity`
    : `${deviceName} is no longer quiet: downloads show their Live Activity`,
  deviceName
})

export const DevicesHandlers = HttpApiBuilder.group(QuaiApi, "devices", (handlers) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const alerts = yield* Alerts
    const activities = yield* Activities
    const flowStore = yield* FlowStore
    const actions = yield* ActionRunner
    const notifier = yield* Notifier
    const journal = yield* Journal
    const forgetIphone = yield* makeForgetIphone
    const plain = { apns: yield* Apns, devices, journal }
    return handlers
      .handle("pair", ({ payload }) =>
        Effect.flatMap(
          devices.pair(payload),
          Option.match({
            onNone: () => Effect.fail(new InvalidPairingCode({ message: "This code is unknown, used or expired." })),
            // Its flows take over what already runs now, not at the next heartbeat: the app's
            // first read shows the title downloading.
            onSome: (paired) => Effect.as(activities.tick(notifier.send), paired)
          })
        ))
      .handle("update", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const turned = yield* devices.update(device.id, payload)
          if (Option.isSome(turned)) yield* journal.log(quietNote(device.name, turned.value))
        }))
      .handle("leave", () => Effect.flatMap(CurrentDevice, (device) => Effect.asVoid(forgetIphone(device.id))))
      .handle("testNotification", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const recipient = yield* devices.notificationRecipient(device.id)
          if (Option.isNone(recipient)) {
            return yield* new NoNotificationToken({
              message:
                "Quai Home has no notification token for this iPhone yet: allow notifications, then open Quai again."
            })
          }
          yield* sendTest(plain, recipient.value).pipe(
            Effect.catchTag(
              "ApnsError",
              (error) => Effect.fail(new NotificationRefused({ message: refusalText(error) }))
            )
          )
        }))
      // An app before channels still reports its Live Activities' tokens: nothing needs them now.
      .handle("activityToken", () => Effect.void)
      .handle("shownActivities", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const running = (yield* activities.snapshot).activities
          yield* devices.reconcile(device.id, payload.keys, (key) => {
            const activity = running.get(key)
            return activity === undefined || activity.endedAt !== null
              ? null
              : { stepIndex: activity.stepIndex, paused: activity.values.paused ?? null }
          })
        }))
      .handle("preferences", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          // Its notifications as they stand, even before it chose; and for the app of when alerts were
          // per iPhone (3.8), its settings as that app reads them.
          const preferences = yield* devices.preferences(device.id)
          const notifiedAlerts = notifiedAlertKinds(preferences).filter(readableKind(yield* AppReads))
          return {
            ...preferences,
            notifiedAlerts,
            notifiedOffline: isNotifiedOffline(preferences),
            alerts: olderAppSettings(yield* alerts.settings, notifiedAlerts)
          }
        }))
      .handle("savePreferences", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          // An older app sends its alert settings (3.8: each kind's switch) or nothing: what this
          // iPhone chose stays, else that app's switches become its notifications.
          const { alerts: older, mutedAlerts: _, ...chosen } = payload
          const reads = yield* AppReads
          const before = yield* devices.preferences(device.id)
          const were = notifiedAlertKinds(before)
          // An app from before doesn't send it: it stays as it was.
          const notifiedOffline = chosen.notifiedOffline ?? isNotifiedOffline(before)
          const notifiedAlerts = chosen.notifiedAlerts === undefined
            ? (older === undefined ? were : notifiedByPerIphoneSettings(older))
            // A kind its app doesn't read (VPN down) stays as it was.
            : notifiedWithUnread(reads, chosen.notifiedAlerts, were)
          const saved = yield* devices.setPreferences(device.id, { ...chosen, notifiedAlerts, notifiedOffline })
          return { ...saved, notifiedAlerts: notifiedAlerts.filter(readableKind(reads)) }
        }))
      .handle("action", ({ payload }) =>
        Effect.flatMap(CurrentDevice, (device) => actions.run(device.id, payload.key, payload.action)))
      // This iPhone's activities: those of its own flows.
      .handle("activities", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const flows = new Map((yield* flowStore.all).map((flow) => [flow.id, flow]))
          const { activities: running } = yield* activities.snapshot
          return [...running.values()].flatMap((activity) => {
            const flow = flows.get(activity.flowId)
            if (flow === undefined || ownerOf(flow.id)?.deviceId !== device.id) {
              return []
            }
            const content = contentFor(flow, activity)
            return content === null ? [] : [{ attributes: attributesFor(flow, activity), content }]
          })
        }))
  }))
