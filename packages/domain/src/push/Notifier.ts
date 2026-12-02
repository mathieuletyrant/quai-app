import type { DeviceId, Flow, HomeOffline } from "@quai/api"
import { Clock, Context, Effect, Layer } from "effect"
import type { Push } from "../flows/Engine.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownerOf, ownId, runningFlow } from "../flows/Owned.ts"
import { type Delivery, deliveryFor, notifiesReady } from "../flows/Targeting.ts"
import { Devices, type PushTarget } from "../home/Devices.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns, type ApnsError } from "./Apns.ts"
import { apnsBody } from "./ApnsPayload.ts"
import { Channels } from "./Channels.ts"
import { sendPlain } from "./PlainNotification.ts"

/**
 * Whether a push reaches an iPhone: its flow's iPhone only. An activity of no iPhone's reaches only
 * an iPhone that shows it from before (its Live Activity's channel is open): it never starts one.
 */
const reaches = (owner: string | null, target: PushTarget) =>
  owner === null ? target.channel !== null : target.deviceId === owner

const iphones = (count: number) => `${count} iPhone${count === 1 ? "" : "s"}`

/**
 * Where an activity's change went: pushed to how many iPhones, how many are quiet, how many got the
 * ready notification instead; and whether Quai Cloud has an APNs key at all.
 */
export interface Reach {
  readonly pushed: number
  readonly configured: boolean
  readonly quiet?: number
  readonly notified?: number
}

/** "· pushed to 2 iPhones": where an activity's change went. */
const reach = ({ configured, notified = 0, pushed, quiet = 0 }: Reach) => {
  if (!configured) return " · not pushed: no APNs key"
  const parts = [
    pushed > 0 ? `pushed to ${iphones(pushed)}` : null,
    quiet > 0 ? `${iphones(quiet)} quiet` : null,
    notified > 0 ? `${iphones(notified)} notified it's ready` : null
  ].filter((part) => part !== null)
  return parts.length === 0 ? " · no iPhone to push to" : ` · ${parts.join(" · ")}`
}

/** What one push did on one iPhone, as the journal counts it. */
type Outcome = "pushed" | "quiet" | "notified" | "none"

/** Why a push went nowhere on an iPhone: quiet, it started no download there. */
const missed = (flow: Flow, target: PushTarget): Outcome =>
  target.channel === null && target.quiet && flow.subject === "media" ? "quiet" : "none"

const countOf = (outcomes: ReadonlyArray<Outcome>, outcome: Outcome) =>
  outcomes.filter((each) => each === outcome).length

const reachOf = (outcomes: ReadonlyArray<Outcome>): Reach => ({
  configured: true,
  pushed: countOf(outcomes, "pushed"),
  quiet: countOf(outcomes, "quiet"),
  notified: countOf(outcomes, "notified")
})

/** How a push is sent: to which iPhones, and whether a quiet iPhone is left alone. */
interface Sending {
  readonly only: DeviceId | null
  /** A flow test shows on a quiet iPhone too: its user asked for it. */
  readonly honorsQuiet: boolean
}

/**
 * The journal's line for an activity that started, moved to another step or ended; null for an
 * update within its step (a progress), which only changes numbers.
 */
export const activityNote = (
  push: Push,
  flow: Flow,
  previousStep: number | undefined,
  reached: Reach
) => {
  const { activity } = push
  const step = flow.steps[activity.stepIndex]?.label ?? "?"
  const what = push._tag === "Start"
    ? { kind: "activity.started", text: `${flow.name}: ${activity.title} started, “${step}”` }
    : push._tag === "End"
    ? { kind: "activity.ended", text: `${flow.name}: ${activity.title} ended, “${step}”` }
    : previousStep !== undefined && previousStep !== activity.stepIndex
    ? { kind: "activity.step", text: `${flow.name}: ${activity.title} is now “${step}”` }
    : null
  if (what === null) return null
  return {
    level: "info" as const,
    source: "cloud" as const,
    kind: what.kind,
    text: what.text + reach(reached),
    subject: activity.subjectKey,
    title: activity.title,
    flowId: ownId(flow)
  }
}

/** Sends the engine's pushes, each to the iPhone whose flow made it, and to no other. */
export class Notifier extends Context.Service<Notifier, {
  readonly send: (pushes: ReadonlyArray<Push>) => Effect.Effect<void>
  /** Sends to one iPhone only, or every iPhone with `null` (test buttons). */
  readonly sendTo: (deviceId: DeviceId | null, pushes: ReadonlyArray<Push>) => Effect.Effect<void>
}>()("quai/Notifier") {
  static readonly layer = Layer.effect(
    Notifier,
    Effect.gen(function*() {
      const apns = yield* Apns
      const channels = yield* Channels
      const devices = yield* Devices
      const flowStore = yield* FlowStore
      const journal = yield* Journal
      /** The step each activity was last logged at, to log a step change once. */
      const loggedStep = new Map<string, number>()

      const logged = (push: Push, flow: Flow, reached: Reach) =>
        Effect.suspend(() => {
          const key = push.activity.key
          const note = activityNote(push, flow, loggedStep.get(key), reached)
          if (push._tag === "End") loggedStep.delete(key)
          else loggedStep.set(key, push.activity.stepIndex)
          return note === null ? Effect.void : journal.log(note)
        })

      /** A start to the iPhone's push-to-start token, on a new channel; an update or the end on its channel. */
      const delivered = (
        target: PushTarget,
        delivery: Exclude<Delivery, { _tag: "None" }>,
        push: Push,
        now: number
      ): Effect.Effect<void, ApnsError | HomeOffline> => {
        // High priority: low priority let iOS hold updates back until the app opened.
        const priority = 10
        const environment = target.apnsEnvironment
        switch (delivery._tag) {
          case "Start":
            return channels.startOn(target, push.activity.key, (channel) =>
              apns.send({
                environment,
                deviceToken: delivery.token,
                body: apnsBody({ ...delivery, channel }, now),
                priority
              }))
          case "Update":
          case "End":
            return apns.broadcast({ environment, channelId: delivery.channel, body: apnsBody(delivery, now), priority })
        }
      }

      /** Sends one Live Activity push to one iPhone; false when Apple refused it. */
      const sent = (
        target: PushTarget,
        delivery: Exclude<Delivery, { _tag: "None" }>,
        about: { readonly push: Push; readonly flow: Flow; readonly now: number }
      ) => {
        const { flow, push } = about
        const step = flow.steps[push.activity.stepIndex]?.id ?? "?"
        const progress = delivery.content.progress === undefined
          ? ""
          : ` ${Math.round(delivery.content.progress * 100)} %`
        return delivered(target, delivery, push, about.now).pipe(
          Effect.tap(() =>
            Effect.logInfo(`push ${delivery._tag} ${push.activity.key} ${step}${progress} → ${target.deviceId}`)
          ),
          Effect.as(true),
          Effect.catchTag("ApnsError", (error) =>
            Effect.gen(function*() {
              yield* Effect.logWarning(`APNs refused a ${delivery._tag} for ${target.deviceId}: ${error.reason}`)
              const gone = delivery._tag === "Start" ? "its token is gone" : "its channel is gone"
              yield* journal.log({
                level: "warn",
                source: "apple",
                kind: "push.refused",
                text: `Apple refused the push to ${target.name}: ${error.reason}${
                  error.tokenGone ? ` (${gone}: dropped)` : ""
                }`,
                subject: push.activity.subjectKey,
                title: push.activity.title,
                flowId: ownId(flow),
                deviceName: target.name
              })
              if (error.tokenGone) {
                yield* delivery._tag === "Start"
                  ? devices.dropToken(delivery.token)
                  : devices.forgetChannel(delivery.channel)
              }
              return false
            }))
        )
      }

      /** The ready notification, for an iPhone with no Live Activity of the download to say it's ready. */
      const notifyReady = (push: Push, flow: Flow, target: PushTarget) =>
        target.notificationToken === null
          ? Effect.succeed<Outcome>("none")
          : Effect.as(
            sendPlain({ apns, devices, journal }, [{
              deviceId: target.deviceId,
              name: target.name,
              apnsEnvironment: target.apnsEnvironment,
              token: target.notificationToken
            }], {
              title: push.activity.title,
              body: flow.steps[push.activity.stepIndex]?.label ?? "Ready",
              thread: `ready.${ownId(flow)}`
            }),
            "notified" as const
          )

      /**
       * Keeps the swiped-away marks and the channel in step with what this push did on screen: an
       * activity over, or shown again, has nothing left to keep swiped away; an ended one's channel
       * closes once its Live Activity is off the screen.
       */
      const track = (push: Push, target: PushTarget, delivery: Delivery, now: number) =>
        Effect.gen(function*() {
          if (target.dismissed !== null && (push._tag === "End" || delivery._tag === "Start")) {
            yield* devices.clearDismissed(target.deviceId, push.activity.key)
          }
          if (push._tag === "End" && target.channel !== null) {
            yield* devices.closeChannel(
              target.deviceId,
              push.activity.key,
              delivery._tag === "End" ? delivery.dismissAt : now
            )
          }
        })

      const toTarget = (push: Push, flow: Flow, target: PushTarget, sending: Sending & { readonly now: number }) =>
        Effect.gen(function*() {
          const now = sending.now
          const facts = { ...target, quiet: sending.honorsQuiet && target.quiet }
          const delivery = deliveryFor(push, flow, facts, push._tag === "End" ? push.activity.endedAt ?? now : now)
          const pushed = delivery._tag === "None" ? false : yield* sent(target, delivery, { push, flow, now })
          yield* track(push, target, delivery, now)
          if (delivery._tag !== "None") return pushed ? "pushed" as const : "none" as const
          if (sending.only === null && notifiesReady(push, flow, facts, delivery)) {
            return yield* notifyReady(push, flow, target)
          }
          return missed(flow, facts)
        })

      const one = (push: Push, sending: Sending) =>
        Effect.gen(function*() {
          // An activity of no iPhone's still has its flow: its end closes a Live Activity from before.
          const flow = runningFlow(yield* flowStore.all, push.activity.flowId)
          if (flow === undefined) return
          if (!(yield* apns.configured)) return yield* logged(push, flow, { pushed: 0, configured: false })
          const now = yield* Clock.currentTimeMillis
          const owner = ownerOf(push.activity.flowId)
          const targets = (yield* devices.targets(push.activity.key)).filter((target) =>
            reaches(owner?.deviceId ?? null, target) && (sending.only === null || target.deviceId === sending.only)
          )
          const outcomes = yield* Effect.forEach(
            targets,
            (target) => toTarget(push, flow, target, { ...sending, now }),
            { concurrency: 4 }
          )
          yield* logged(push, flow, reachOf(outcomes))
        }).pipe(
          // No home, no iPhone to push to: the activities live there too.
          Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`push skipped: ${error.message}`))
        )

      return {
        send: (pushes) =>
          Effect.forEach(pushes, (push) => one(push, { only: null, honorsQuiet: true }), { discard: true }),
        sendTo: (deviceId, pushes) =>
          Effect.forEach(pushes, (push) => one(push, { only: deviceId, honorsQuiet: false }), { discard: true })
      }
    })
  )
}
