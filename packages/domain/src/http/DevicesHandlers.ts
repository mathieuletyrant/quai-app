import { CurrentDevice, InvalidPairingCode, NoNotificationToken, NotificationRefused, QuaiApi } from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { ActionRunner } from "../flows/ActionRunner.ts"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { attributesFor, contentFor, preferenceFor, visibleSteps } from "../flows/Targeting.ts"
import { Devices } from "../home/Devices.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { Notifier } from "../push/Notifier.ts"
import { sendTest } from "../push/PlainNotification.ts"

export const DevicesHandlers = HttpApiBuilder.group(QuaiApi, "devices", (handlers) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const activities = yield* Activities
    const flowStore = yield* FlowStore
    const actions = yield* ActionRunner
    const notifier = yield* Notifier
    const plain = { apns: yield* Apns, devices, journal: yield* Journal }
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
          yield* devices.update(device.id, payload)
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
              (error) =>
                Effect.fail(new NotificationRefused({ message: `Apple or Quai Cloud refused it: ${error.reason}` }))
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
          return yield* devices.preferences(device.id)
        }))
      .handle("savePreferences", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          return yield* devices.setPreferences(device.id, payload)
        }))
      .handle("flows", () =>
        Effect.map(flowStore.all, (flows) =>
          flows.map((flow) => ({
            id: flow.id,
            name: flow.name,
            enabled: flow.enabled,
            subject: flow.subject,
            color: flow.color,
            icon: flow.icon,
            steps: flow.steps.map((step) => ({ id: step.id, label: step.label, icon: step.icon }))
          }))))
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
            if (!preference.enabled || visibleSteps(flow, preference).length === 0) return []
            const content = contentFor(flow, activity, preference)
            return content === null ? [] : [{ attributes: attributesFor(flow, activity, preference), content }]
          })
        }))
  }))
