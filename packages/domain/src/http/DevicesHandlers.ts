import {
  CurrentDevice,
  followsViewer,
  InvalidPairingCode,
  type JournalNote,
  NoNotificationToken,
  NotificationRefused,
  QuaiApi,
  sameViewers
} from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { Alerts } from "../alerts/Alerts.ts"
import { notifiedByPerIphoneSettings, olderAppSettings } from "../alerts/Decision.ts"
import { ActionRunner } from "../flows/ActionRunner.ts"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownerOf } from "../flows/Owned.ts"
import { attributesFor, contentFor, playbackFor } from "../flows/Targeting.ts"
import { Devices, notifiedAlertKinds } from "../home/Devices.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { offeredViewers } from "../integrations/mediaServer.ts"
import { mediaServersOf } from "../integrations/mediaServers.ts"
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
  headline: quiet ? `${deviceName} is quiet` : `${deviceName} is no longer quiet`,
  subline: quiet ? "Downloads notify once ready, without a Live Activity" : "Downloads show their Live Activity",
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
    const reads = yield* HomeReads
    const forgetIphone = yield* makeForgetIphone
    const plain = { apns: yield* Apns, devices, journal }
    /** The viewers each of the home's media servers names: nothing while the home is offline. */
    const named = Effect.gen(function*() {
      const servers = mediaServersOf(yield* reads.services)
      return yield* Effect.forEach(servers, (server) => reads.read(server.viewersRead), { concurrency: "unbounded" })
    }).pipe(Effect.catchTag("HomeOffline", () => Effect.succeed([])))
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
          return { ...preferences, notifiedAlerts, alerts: olderAppSettings(yield* alerts.settings, notifiedAlerts) }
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
          const notifiedAlerts = chosen.notifiedAlerts === undefined
            ? (older === undefined ? were : notifiedByPerIphoneSettings(older))
            // A kind its app doesn't read (VPN down) stays as it was.
            : notifiedWithUnread(reads, chosen.notifiedAlerts, were)
          // An older app knows no viewers and sends none: those this iPhone chose stay.
          const viewers = chosen.viewers ?? before.viewers
          const saved = yield* devices.setPreferences(device.id, {
            ...chosen,
            ...(viewers === undefined ? {} : { viewers }),
            notifiedAlerts
          })
          // The viewers it follows changed: what plays is its own, or no longer, at once.
          if (!sameViewers(before.viewers, viewers)) yield* activities.playbacksAgain(notifier.send)
          return { ...saved, notifiedAlerts: notifiedAlerts.filter(readableKind(reads)) }
        }))
      .handle("action", ({ payload }) =>
        Effect.flatMap(CurrentDevice, (device) => actions.run(device.id, payload.key, payload.action)))
      // Remove: a title on its way, of this iPhone's own flows. Whatever else has its own end
      // (a playback its Stop, a request its answer) and would start again at the next reading.
      .handle("removeActivity", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const activity = (yield* activities.snapshot).activities.get(payload.key)
          const flow = (yield* flowStore.all).find((candidate) =>
            candidate.id === activity?.flowId
          )
          if (
            activity === undefined || activity.endedAt !== null || flow?.subject !== "media" ||
            ownerOf(flow.id)?.deviceId !== device.id
          ) {
            return yield* Effect.fail(new HttpApiError.NotFound())
          }
          yield* activities.removed(activity.key, notifier.send)
          yield* journal.log({
            level: "info",
            source: "home",
            kind: "activity.removed",
            text: `${activity.title} removed from Live now on ${device.name}`,
            subject: activity.subjectKey,
            title: activity.title,
            flowId: activity.flowId,
            deviceName: device.name
          })
        }))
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
            // A playback of a viewer it just stopped following: gone at once, before its next reading ends it.
            if (activity.playback !== undefined && !followsViewer(flow.viewers, activity.playback.viewer)) return []
            const content = contentFor(flow, activity)
            if (content === null) return []
            const playback = playbackFor(activity)
            return [{
              attributes: attributesFor(flow, activity),
              content,
              ...(playback === undefined ? {} : { playback })
            }]
          })
        }))
      // Those it chose still list offline, or without a media server: only the others to choose are missing.
      .handle("viewers", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const chosen = (yield* devices.preferences(device.id)).viewers?.names ?? []
          return offeredViewers(chosen, yield* named).map((name) => ({ name }))
        }))
  }))
