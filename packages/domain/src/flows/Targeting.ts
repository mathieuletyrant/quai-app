import {
  actionSubject,
  type ActionType,
  type ActivityAttributes,
  type ActivityContent,
  type Flow,
  type FlowStep,
  type Playback,
  type StepShow,
  stepShows
} from "@quai/api"
import type { Activity, Push } from "./Engine.ts"
import { takesButton, type Values } from "./Events.ts"
import { ownId } from "./Owned.ts"

/** A step's buttons, but a playback's that its player doesn't take. */
export const buttonsOf = (step: FlowStep, activity: Activity): ReadonlyArray<ActionType> =>
  (step.actions ?? []).filter((action) =>
    actionSubject(action) !== "playback" || takesButton(activity.playback?.controls, action)
  )

export const attributesFor = (flow: Flow, activity: Activity): ActivityAttributes => ({
  key: activity.key,
  flowId: ownId(flow),
  title: activity.title,
  color: flow.color,
  icon: flow.icon,
  steps: flow.steps.map((step) => {
    const actions = buttonsOf(step, activity)
    return { id: step.id, label: step.label, icon: step.icon, ...(actions.length > 0 ? { actions } : {}) }
  })
})

const seconds = (ms: number) => Math.floor(ms / 1000)

/**
 * Only what this kind of flow can show, whatever an older saved flow asks for: a playback step
 * with Progress would otherwise keep the last paused fraction over the countdown.
 */
const showableFor = (flow: Flow, step: FlowStep): StepShow =>
  Object.fromEntries(
    Object.entries(step.show).filter(([key]) => (stepShows[flow.subject] as ReadonlyArray<string>).includes(key))
  ) as StepShow

const downloadContent = (show: StepShow, values: Values) => ({
  ...(show.progress && values.progress !== undefined ? { progress: values.progress } : {}),
  ...(show.speed && values.bytesPerSecond !== undefined ? { bytesPerSecond: values.bytesPerSecond } : {}),
  ...(show.eta && values.remainingSeconds !== undefined ? { remainingSeconds: values.remainingSeconds } : {})
})

const timelineContent = (show: StepShow, values: Values) => ({
  ...(show.timer && values.endsAt !== undefined ? { endsAt: seconds(values.endsAt) } : {}),
  ...(show.timer && values.startsAt !== undefined ? { startsAt: seconds(values.startsAt) } : {}),
  // Paused or not drives the label and the Play/Pause button, whatever the step shows.
  ...(values.paused !== undefined ? { paused: values.paused } : {}),
  // A paused timeline holds where it is: the iPhone needs the fraction to draw it.
  ...(show.timer && !show.progress && values.paused === true && values.progress !== undefined
    ? { progress: values.progress }
    : {})
})

/** What the iPhone draws now: only the values the current step shows. Null when the flow has no such step. */
export const contentFor = (flow: Flow, activity: Activity): ActivityContent | null => {
  const step = flow.steps[activity.stepIndex]
  if (step === undefined) return null
  const values = activity.values
  const show = showableFor(flow, step)
  return {
    step: activity.stepIndex,
    tone: activity.endedAt !== null ? "done" : activity.tone,
    ...downloadContent(show, values),
    ...timelineContent(show, values),
    ...(show.since ? { since: seconds(values.since ?? activity.enteredAt) } : {}),
    ...(values.detail !== undefined ? { detail: values.detail } : {})
  }
}

/**
 * What a playback's activity says beyond its Live Activity: where it plays, who plays it, the title
 * it is of and how far in it is, whatever its flow's step shows. Nothing for any other activity.
 * Temporary (docs/temporary-code.md): all but its player, for an app that doesn't read the playbacks.
 */
export const playbackFor = (activity: Activity): Playback | undefined => {
  const playback = activity.playback
  if (playback === undefined) return undefined
  const { paused, progress, startsAt } = activity.values
  const runtime = playback.runtimeMs
  return {
    player: playback.player,
    ...(playback.viewer === undefined ? {} : { viewer: playback.viewer }),
    ...(playback.title === undefined ? {} : { title: playback.title }),
    ...(runtime === undefined ? {} : { runtimeSeconds: seconds(runtime) }),
    // A reading adds to the one before: a pause keeps the timeline it left, which no longer runs.
    ...(paused !== true && startsAt !== undefined ? { startsAt: seconds(startsAt) } : {}),
    ...(paused === true && progress !== undefined && runtime !== undefined
      ? { positionSeconds: seconds(progress * runtime) }
      : {})
  }
}

/**
 * What to send one iPhone for one push: a start to its push-to-start token (on a new channel), an
 * update or the end on the channel its Live Activity started on.
 */
export type Delivery =
  | { readonly _tag: "None" }
  | {
    readonly _tag: "Start"
    readonly token: string
    readonly attributes: ActivityAttributes
    readonly content: ActivityContent
  }
  | { readonly _tag: "Update"; readonly channel: string; readonly content: ActivityContent }
  | {
    readonly _tag: "End"
    readonly channel: string
    readonly content: ActivityContent
    readonly dismissAt: number
  }

/** Where the activity was when an iPhone's user swiped it away. */
interface Dismissed {
  readonly stepIndex: number
  readonly paused: boolean | null
}

/** The iPhone whose flow it is, as a push reaches it. */
interface Target {
  readonly pushToStartToken: string | null
  /** The channel the activity's Live Activity started on here: none, it isn't on this iPhone's screen. */
  readonly channel: string | null
  /** Where the activity was when this iPhone's user swiped it away, if they did. */
  readonly dismissed?: Dismissed | null
  /** A Focus with Quai's filter is on. */
  readonly quiet?: boolean
}

const none: Delivery = { _tag: "None" }

/**
 * Swiped away: it stays away until it changes for real (a step, a pause or a resume), then starts
 * again as a new activity.
 */
const staysSwipedAway = (push: Push, dismissed: Dismissed) =>
  push._tag === "End" ||
  (push.activity.stepIndex === dismissed.stepIndex && (push.activity.values.paused ?? null) === dismissed.paused)

const startDelivery = (
  token: string | null,
  attributes: ActivityAttributes,
  content: ActivityContent | null
): Delivery => token === null || content === null ? none : { _tag: "Start", token, attributes, content }

const endDelivery = (channel: string | null, content: ActivityContent, dismissAt: number): Delivery =>
  channel === null ? none : { _tag: "End", channel, content, dismissAt }

/** An activity ended on a step its flow no longer has (edited meanwhile) shows as its last step, done. */
export const lastStepDone = (flow: Flow): ActivityContent => ({ step: flow.steps.length - 1, tone: "done" })

/**
 * Decides what an engine push becomes on the iPhone whose flow it is: a start, updates while
 * shown, the end with the flow's linger (none for a title deleted); nothing while it stays swiped away, or quiet for a start.
 */
export const deliveryFor = (push: Push, flow: Flow, target: Target, now: number): Delivery => {
  const content = contentFor(flow, push.activity)
  const dismissed = target.dismissed ?? null
  const startToken = startsQuietly(flow, target) ? null : target.pushToStartToken
  if (dismissed !== null) {
    if (staysSwipedAway(push, dismissed)) return none
    return startDelivery(startToken, attributesFor(flow, push.activity), content)
  }
  if (push._tag === "End") {
    const dismissAt = push.deleted === true ? now : now + flow.lingerMinutes * 60_000
    return endDelivery(target.channel, content ?? lastStepDone(flow), dismissAt)
  }
  if (content === null) return none
  if (target.channel !== null) return { _tag: "Update", channel: target.channel, content }
  return startDelivery(startToken, attributesFor(flow, push.activity), content)
}

/**
 * A quiet iPhone starts no download Live Activity: it gets the ready notification instead. One
 * already on screen goes on to its end.
 */
const startsQuietly = (flow: Flow, target: Target) => target.quiet === true && flow.subject === "media"

/**
 * Whether a download that ended ready becomes this iPhone's notification: no Live Activity of it is
 * on this iPhone to say so (quiet, no push-to-start token, Apple refused the start), and its user
 * didn't swipe one away. A Live Activity that started always gets its end: on its channel.
 */
export const notifiesReady = (push: Push, flow: Flow, target: Target, delivery: Delivery): boolean =>
  push._tag === "End" && delivery._tag === "None" && flow.subject === "media" &&
  push.activity.tone === "done" && push.activity.stepIndex === flow.steps.length - 1 &&
  (target.dismissed ?? null) === null
