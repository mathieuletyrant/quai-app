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
import { ActionRunner } from "../flows/ActionRunner.ts"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { attributesFor, contentFor, preferenceFor, showsActivity, visibleSteps } from "../flows/Targeting.ts"
import { Devices } from "../home/Devices.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { devicesRead, followedDevices } from "../integrations/jellyfin.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { Notifier } from "../push/Notifier.ts"
import { refusalText, sendTest } from "../push/PlainNotification.ts"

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
    const plain = { apns: yield* Apns, devices, journal }
    const reads = yield* HomeReads
    // The flows still list offline, or without Jellyfin: only the devices to choose from are missing.
    const jellyfinDevices = Effect.gen(function*() {
      const services = yield* reads.services
      return services.includes("jellyfin") ? yield* reads.read(devicesRead) : Option.none()
    }).pipe(Effect.catchTag("HomeOffline", () => Effect.succeedNone))
    return handlers
      .handle("pair", ({ payload }) =>
        Effect.flatMap(
          devices.pair(payload),
          Option.match({
            onNone: () => Effect.fail(new InvalidPairingCode({ message: "This code is unknown, used or expired." })),
            onSome: Effect.succeed
          })
        ))
      .handle("update", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const turned = yield* devices.update(device.id, payload)
          if (Option.isSome(turned)) yield* journal.log(quietNote(device.name, turned.value))
        }))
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
      .handle("activityToken", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          yield* devices.setActivityToken(device.id, payload.mediaKey, payload.pushToken)
          const activity = (yield* activities.snapshot).activities.get(payload.mediaKey)
          yield* notifier.catchUp(device.id, payload.mediaKey, activity)
        }))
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
          // Still on screen though the engine forgot it: it ends now, with the token the iPhone gave.
          const forgotten = payload.keys.filter((key) => !running.has(key))
          yield* Effect.forEach(forgotten, (key) => notifier.catchUp(device.id, key, undefined), { discard: true })
        }))
      .handle("preferences", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          // Its alert settings as they stand, even before it saved its own: the app shows them.
          return { ...(yield* devices.preferences(device.id)), alerts: yield* alerts.settingsOf(device.id) }
        }))
      .handle("savePreferences", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          // An app from before per-iPhone alerts sends none: what this iPhone had stays.
          const kept = payload.alerts ?? (yield* devices.preferences(device.id)).alerts
          const saved = yield* devices.setPreferences(device.id, {
            ...payload,
            ...(kept === undefined ? {} : { alerts: kept })
          })
          // A kind turned off ends its alerts on this iPhone, a threshold moved may start some.
          yield* alerts.decide
          return saved
        }))
      .handle("flows", () =>
        Effect.gen(function*() {
          const flows = yield* flowStore.all
          const known = flows.some((flow) => flow.subject === "playback") ? yield* jellyfinDevices : Option.none()
          return flows.map((flow) => ({
            id: flow.id,
            name: flow.name,
            enabled: flow.enabled,
            subject: flow.subject,
            color: flow.color,
            icon: flow.icon,
            steps: flow.steps.map((step) => ({ id: step.id, label: step.label, icon: step.icon })),
            ...followedDevices(flow, known)
          }))
        }))
      .handle("action", ({ payload }) => actions.run(payload.key, payload.action))
      .handle("activities", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const preferences = yield* devices.preferences(device.id)
          const flows = yield* flowStore.all
          const { activities: running } = yield* activities.snapshot
          return [...running.values()].flatMap((activity) => {
            const flow = flows.find((candidate) => candidate.id === activity.flowId)
            if (flow === undefined) return []
            const preference = preferenceFor(preferences, flow.id)
            if (!showsActivity(preference, activity) || visibleSteps(flow, preference).length === 0) return []
            const content = contentFor(flow, activity, preference)
            return content === null ? [] : [{ attributes: attributesFor(flow, activity, preference), content }]
          })
        }))
  }))
