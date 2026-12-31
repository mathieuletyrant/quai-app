import { type DeviceId, type Flow, type HomeOffline, inLanguageDeep, say, sayCount } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Semaphore } from "effect"
import type { Push } from "../flows/Engine.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownerOf, ownId, runningFlow } from "../flows/Owned.ts"
import { type Delivery, deliveryFor, notifiesReady } from "../flows/Targeting.ts"
import { Devices, type PushTarget } from "../home/Devices.ts"
import { HomeDocuments } from "../home/HomeLink.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns, type ApnsError } from "./Apns.ts"
import { apnsBody, type Sendable } from "./ApnsPayload.ts"
import { Channels } from "./Channels.ts"
import { HeldPushes, type LiveActivityPush } from "./HeldPushes.ts"
import { sendPlain } from "./PlainNotification.ts"

/**
 * Whether a push reaches an iPhone: its flow's iPhone only. An activity of no iPhone's reaches only
 * an iPhone that shows it from before (its Live Activity's channel is open): it never starts one.
 */
const reachesIphone = (owner: string | null, target: PushTarget) =>
  owner === null ? target.channel !== null : target.deviceId === owner

/**
 * Where an activity's change went: pushed to how many iPhones, how many are quiet, how many got the
 * ready notification instead; and whether Quai Cloud has an APNs key at all.
 */
export interface Reach {
  readonly pushed: number
  readonly configured: boolean
  readonly quiet?: number
  readonly notified?: number
  /** Apple refused this Live Activity's last push for sending too much: this one goes later. */
  readonly held?: number
}

const pushedTo = (count: number) => sayCount("notifier.pushedTo", count)

const quietOn = (count: number) => sayCount("notifier.quietOn", count)

const notifiedReady = (count: number) => sayCount("notifier.notifiedReady", count)

const heldBackFor = (count: number) => sayCount("notifier.heldBackFor", count)

/** "· pushed to 2 iPhones": where an activity's change went. */
const reachText = ({ configured, held = 0, notified = 0, pushed, quiet = 0 }: Reach) => {
  if (!configured) return say("notifier.noApnsKey")
  const parts = [
    pushed > 0 ? pushedTo(pushed) : null,
    quiet > 0 ? quietOn(quiet) : null,
    notified > 0 ? notifiedReady(notified) : null,
    held > 0 ? heldBackFor(held) : null
  ].filter((part) => part !== null)
  return parts.length === 0
    ? say("notifier.noIphone")
    : ` · ${parts.join(" · ")}`
}

/** What one push did on one iPhone, as the journal counts it. */
type Outcome = "pushed" | "quiet" | "notified" | "held" | "none"

/** Why a push went nowhere on an iPhone: quiet, it started no download there. */
const quietOrNone = (flow: Flow, target: PushTarget): Outcome =>
  target.channel === null && target.quiet && flow.subject === "media" ? "quiet" : "none"

const countOf = (outcomes: ReadonlyArray<Outcome>, outcome: Outcome) =>
  outcomes.filter((each) => each === outcome).length

const reachOf = (outcomes: ReadonlyArray<Outcome>): Reach => ({
  configured: true,
  pushed: countOf(outcomes, "pushed"),
  quiet: countOf(outcomes, "quiet"),
  notified: countOf(outcomes, "notified"),
  held: countOf(outcomes, "held")
})

/** `state/held-ends`: the ends Apple refused, still to send, an array of `HeldPush`. */
export const heldEndsKey = "state/held-ends"

/**
 * How long a channel stays open after an end that went late, as long as APNs keeps a push
 * (`apns-expiration`): an iPhone offline meanwhile still gets it.
 */
const lateEndMs = 60 * 60_000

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
  pushReach: Reach
) => {
  const { activity } = push
  const step = flow.steps[activity.stepIndex]?.label ?? "?"
  const { name } = flow
  const { title } = activity
  const what = push._tag === "Start"
    ? {
      kind: "activity.started",
      text: say("notifier.stepStarted", { name, title, step })
    }
    : push._tag === "End"
    ? {
      kind: "activity.ended",
      text: say("notifier.stepEnded", { name, title, step })
    }
    : previousStep !== undefined && previousStep !== activity.stepIndex
    ? {
      kind: "activity.step",
      text: say("notifier.stepNow", { name, title, step })
    }
    : null
  if (what === null) return null
  return {
    level: "info" as const,
    source: "cloud" as const,
    kind: what.kind,
    text: what.text + reachText(pushReach),
    subject: activity.subjectKey,
    title: activity.title,
    flowId: ownId(flow)
  }
}

/** What was dropped with a push Apple refused for good: the token a start went to, the channel of an update or an end. */
const droppedWith = (tag: "Start" | "Update" | "End", error: ApnsError) => {
  if (!error.tokenGone) return ""
  return tag === "Start"
    ? say("notifier.tokenGone")
    : say("notifier.channelGone")
}

/** The journal's line for a Live Activity push Apple refused. */
export const refusedPushText = (iphone: string, tag: "Start" | "Update" | "End", error: ApnsError) =>
  say("notifier.pushRefused", { iphone, reason: error.reason, dropped: droppedWith(tag, error) })

/** Sends the engine's pushes, each to the iPhone whose flow made it, and to no other. */
export class Notifier extends Context.Service<Notifier, {
  readonly send: (pushes: ReadonlyArray<Push>) => Effect.Effect<void>
  /** Sends to one iPhone only, or every iPhone with `null` (test buttons). */
  readonly sendTo: (deviceId: DeviceId | null, pushes: ReadonlyArray<Push>) => Effect.Effect<void>
  /** Sends again the held pushes that are due (the heartbeat). */
  readonly retryHeld: Effect.Effect<void>
}>()("quai/Notifier") {
  static readonly layer = Layer.effect(
    Notifier,
    Effect.gen(function*() {
      const apns = yield* Apns
      const channels = yield* Channels
      const devices = yield* Devices
      const documents = yield* HomeDocuments
      const flowStore = yield* FlowStore
      const journal = yield* Journal
      /** The step each activity was last logged at, to log a step change once. */
      const loggedStep = new Map<string, number>()
      /** The pushes Apple asked to send later, by iPhone and activity. */
      const heldPushes = new HeldPushes()
      /**
       * One send at a time, the heartbeat's retries included: the answer to a held push sent again
       * must not come after a newer one took its place.
       */
      const lock = yield* Semaphore.make(1)
      /** The held ends as Quai Home's document has them, as JSON; null until it was read. */
      let storedEnds: string | null = null

      /** Reads, once, the ends held before a restart. */
      const restoreEnds = Effect.gen(function*() {
        if (storedEnds !== null) return
        const stored = Option.getOrElse(yield* documents.get(heldEndsKey), () => [])
        heldPushes.restoreEnds(stored)
        storedEnds = JSON.stringify(stored)
      }).pipe(Effect.catchTag("HomeError", (error) => Effect.logDebug(`held ends not read: ${error.message}`)))

      const storeEnds = Effect.gen(function*() {
        const ends = JSON.stringify(heldPushes.ends)
        if (storedEnds === null || ends === storedEnds) return
        yield* documents.put(heldEndsKey, heldPushes.ends)
        storedEnds = ends
      }).pipe(Effect.catchTag("HomeError", (error) => Effect.logDebug(`held ends not kept: ${error.message}`)))

      const logPush = (push: Push, flow: Flow, pushReach: Reach) =>
        Effect.suspend(() => {
          const key = push.activity.key
          const note = activityNote(push, flow, loggedStep.get(key), pushReach)
          if (push._tag === "End") loggedStep.delete(key)
          else loggedStep.set(key, push.activity.stepIndex)
          return note === null ? Effect.void : journal.log(note)
        })

      /** A start to the iPhone's push-to-start token, on a new channel; an update or the end on its channel. */
      const deliver = (
        { delivery, push, target }: LiveActivityPush,
        now: number
      ): Effect.Effect<void, ApnsError | HomeOffline> => {
        // iOS allows so many high priority pushes an hour, then leaves the Live Activity as it is, its
        // end included; low ones don't count, but it may hold them back until the app opens. So a
        // progress is low between two tens of percent, and all the rest is high.
        const priority = push.progress === "between" ? 5 : 10
        // A channel is one iPhone's: what is broadcast on it is written in that iPhone's language too.
        const body = (sendable: Sendable) => inLanguageDeep(apnsBody(sendable, now), target.language)
        const environment = target.apnsEnvironment
        switch (delivery._tag) {
          case "Start":
            return channels.startOn(target, push.activity.key, (channel) =>
              apns.send({
                environment,
                deviceToken: delivery.token,
                body: body({ ...delivery, channel }),
                priority
              }))
          case "Update":
          case "End":
            return apns.broadcast({ environment, channelId: delivery.channel, body: body(delivery), priority })
        }
      }

      /** Sends one Live Activity push to one iPhone; false when Apple refused it. */
      const sendDelivery = (sentPush: LiveActivityPush, now: number) => {
        const { delivery, flow, push, target } = sentPush
        const step = flow.steps[push.activity.stepIndex]?.id ?? "?"
        const progress = delivery.content.progress === undefined
          ? ""
          : ` ${Math.round(delivery.content.progress * 100)} %`
        return deliver(sentPush, now).pipe(
          Effect.tap(() =>
            Effect.sync(() => heldPushes.taken(sentPush, now)).pipe(
              Effect.andThen(
                Effect.logInfo(`push ${delivery._tag} ${push.activity.key} ${step}${progress} → ${target.deviceId}`)
              )
            )
          ),
          Effect.as(true),
          Effect.catchTag("ApnsError", (error) =>
            Effect.gen(function*() {
              yield* Effect.logWarning(`APNs refused a ${delivery._tag} for ${target.deviceId}: ${error.reason}`)
              const wasRefusedBefore = heldPushes.isRefused(target, push)
              if (heldPushes.refused(sentPush, error, now)) {
                yield* Effect.logWarning(`gave up a ${delivery._tag} for ${target.deviceId}`)
                // Its end will never come: nothing more goes on the channel.
                if (delivery._tag === "End") yield* devices.closeChannel(target.deviceId, push.activity.key, now)
              }
              // Said once, not at each try: an end is tried for hours.
              if (!wasRefusedBefore || error.tokenGone) {
                yield* journal.log({
                  level: "warn",
                  source: "apple",
                  kind: "push.refused",
                  text: refusedPushText(target.name, delivery._tag, error),
                  subject: push.activity.subjectKey,
                  title: push.activity.title,
                  flowId: ownId(flow),
                  deviceName: target.name
                })
              }
              if (error.tokenGone) {
                yield* delivery._tag === "Start"
                  ? devices.dropToken(delivery.token)
                  : devices.forgetChannel(delivery.channel)
              }
              return false
            }))
        )
      }

      /** Sends again each held push that is due: the newest of its Live Activity. */
      const retryHeld = Effect.gen(function*() {
        yield* restoreEnds
        const now = yield* Clock.currentTimeMillis
        yield* Effect.forEach(
          heldPushes.due(now),
          (heldPush) =>
            Effect.gen(function*() {
              const wasSent = yield* sendDelivery(heldPush, now)
              if (wasSent && heldPush.delivery._tag === "End") {
                yield* devices.closeChannel(
                  heldPush.target.deviceId,
                  heldPush.push.activity.key,
                  Math.max(heldPush.delivery.dismissAt, now + lateEndMs)
                )
              }
            }),
          { concurrency: 4, discard: true }
        )
      }).pipe(
        Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`held pushes not sent: ${error.message}`)),
        Effect.andThen(storeEnds),
        Semaphore.withPermits(lock, 1)
      )

      /** The ready notification, for an iPhone with no Live Activity of the download to say it's ready. */
      const notifyReady = (push: Push, flow: Flow, target: PushTarget) =>
        target.notificationToken === null
          ? Effect.succeed<Outcome>("none")
          : Effect.as(
            sendPlain({ apns, devices, journal }, [{
              deviceId: target.deviceId,
              name: target.name,
              apnsEnvironment: target.apnsEnvironment,
              token: target.notificationToken,
              language: target.language
            }], {
              title: push.activity.title,
              body: flow.steps[push.activity.stepIndex]?.label ?? say("notifier.ready"),
              thread: `ready.${ownId(flow)}`
            }),
            "notified" as const
          )

      /**
       * Keeps the swiped-away marks and the channel in step with what this push did on screen: an
       * activity over, or shown again, has nothing left to keep swiped away; an ended one's channel
       * closes once its Live Activity is off the screen.
       */
      const trackOnScreen = (push: Push, target: PushTarget, delivery: Delivery, now: number) =>
        Effect.gen(function*() {
          if (target.dismissed !== null && (push._tag === "End" || delivery._tag === "Start")) {
            yield* devices.clearDismissed(target.deviceId, push.activity.key)
          }
          // A held end still needs its channel: it closes once Apple took the end (`retryHeld`).
          if (push._tag === "End" && target.channel !== null && !heldPushes.isHeld(target, push)) {
            yield* devices.closeChannel(
              target.deviceId,
              push.activity.key,
              delivery._tag === "End" ? delivery.dismissAt : now
            )
          }
        })

      const pushToTarget = (push: Push, flow: Flow, target: PushTarget, sending: Sending & { readonly now: number }) =>
        Effect.gen(function*() {
          const now = sending.now
          const targetFacts = { ...target, quiet: sending.honorsQuiet && target.quiet }
          const delivery = deliveryFor(
            push,
            flow,
            targetFacts,
            push._tag === "End" ? push.activity.endedAt ?? now : now
          )
          if (delivery._tag !== "None") {
            const nextPush = heldPushes.inPlaceOfHeld({ target, delivery, push, flow })
            const isHeldBack = heldPushes.holdsBack(nextPush, now)
            const wasPushed = !isHeldBack && (yield* sendDelivery(nextPush, now))
            yield* trackOnScreen(push, target, delivery, now)
            if (wasPushed) return "pushed" as const
            return heldPushes.isHeld(target, push) ? "held" as const : "none" as const
          }
          yield* trackOnScreen(push, target, delivery, now)
          if (sending.only === null && notifiesReady(push, flow, targetFacts, delivery)) {
            return yield* notifyReady(push, flow, target)
          }
          return quietOrNone(flow, targetFacts)
        })

      const sendPush = (push: Push, sending: Sending) =>
        Effect.gen(function*() {
          // An activity of no iPhone's still has its flow: its end closes a Live Activity from before.
          const flow = runningFlow(yield* flowStore.all, push.activity.flowId)
          if (flow === undefined) return
          yield* restoreEnds
          if (!(yield* apns.configured)) return yield* logPush(push, flow, { pushed: 0, configured: false })
          const now = yield* Clock.currentTimeMillis
          const owner = ownerOf(push.activity.flowId)
          const targets = (yield* devices.targets(push.activity.key)).filter((target) =>
            reachesIphone(owner?.deviceId ?? null, target) &&
            (sending.only === null || target.deviceId === sending.only)
          )
          const outcomes = yield* Effect.forEach(
            targets,
            (target) => pushToTarget(push, flow, target, { ...sending, now }),
            { concurrency: 4 }
          )
          yield* logPush(push, flow, reachOf(outcomes))
        }).pipe(
          // No home, no iPhone to push to: the activities live there too.
          Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`push skipped: ${error.message}`)),
          Effect.andThen(storeEnds),
          Semaphore.withPermits(lock, 1)
        )

      return {
        retryHeld,
        send: (pushes) =>
          Effect.forEach(pushes, (push) => sendPush(push, { only: null, honorsQuiet: true }), { discard: true }),
        sendTo: (deviceId, pushes) =>
          Effect.forEach(pushes, (push) => sendPush(push, { only: deviceId, honorsQuiet: false }), { discard: true })
      }
    })
  )
}
