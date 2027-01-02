import {
  type Flow,
  type FlowStep,
  followsPlayer,
  followsViewer,
  isDataEvent,
  type PlaybackAction,
  type PlayedTitle
} from "@quai/api"
import {
  type FlowEvent,
  type MediaLookup,
  narrowsLookup,
  type Subject,
  titleKeyOf,
  type Values,
  widenLookup
} from "./Events.ts"

/** Timings from the spec. */
export const Timing = {
  /** At most one data update per activity every 5 s (the heartbeat flushes what it held back). */
  throttleMs: 5_000,
  /**
   * A download's progress, at most every 2 min: Apple refuses a Live Activity's pushes for a while
   * (TooManyRequests), its end included, once it got more than about one a minute for long (seen
   * 2026-12-30: at one every 30 s, two in three were refused for hours).
   */
  progressThrottleMs: 2 * 60_000
} as const

export type Tone = "active" | "stalled" | "done"

export interface Activity {
  /** `flowId|subjectKey` */
  readonly key: string
  readonly flowId: string
  readonly subjectKey: string
  readonly title: string
  readonly stepIndex: number
  readonly tone: Tone
  readonly values: Values
  readonly downloadId: string | null
  /** How to find the title in the media server, once a service told. */
  readonly lookup: MediaLookup | null
  /** An import was reported, even when it shares the Downloaded step. */
  readonly imported?: boolean
  /** What a playback is: where, whose, of what. Absent: any other activity, or one from before. */
  readonly playback?: PlaybackOf
  /** When the current step began. */
  readonly enteredAt: number
  /** Last forward movement: step change or progress increase. */
  readonly movedAt: number
  /** Last event of any kind. */
  readonly lastEventAt: number
  /** Set once the last step is reached (or the activity expired). */
  readonly endedAt: number | null
  readonly pushedAt: number | null
  /** Fingerprint of the last pushed state, to skip pushes that change nothing. */
  readonly pushedFingerprint: string | null
  /** The last pushed progress of this step's download. Absent: none pushed yet. */
  readonly pushedProgress?: number | undefined
}

/** A playback as its activity keeps it, beyond its live values. */
export interface PlaybackOf {
  /** The player (GLOSSARY) it plays on. */
  readonly player: string
  /** The viewer (GLOSSARY), which its flow may not follow; absent when the server names none. */
  readonly viewer?: string
  /** The title it is of, once the server said by which ids. */
  readonly title?: PlayedTitle
  readonly runtimeMs?: number
  /** The buttons its player takes; absent when its server doesn't say: all of them. */
  readonly controls?: ReadonlyArray<PlaybackAction>
}

export interface EngineState {
  readonly activities: ReadonlyMap<string, Activity>
}

export const emptyState: EngineState = { activities: new Map() }

/** An activity of this flow as it begins, on its first step, nothing pushed yet. */
export const newActivity = (flow: Flow, subject: Pick<Subject, "key" | "title">, now: number): Activity => ({
  key: activityKey(flow.id, subject.key),
  flowId: flow.id,
  subjectKey: subject.key,
  title: subject.title,
  stepIndex: 0,
  tone: "active",
  values: {},
  downloadId: null,
  lookup: null,
  enteredAt: now,
  movedAt: now,
  lastEventAt: now,
  endedAt: null,
  pushedAt: null,
  pushedFingerprint: null
})

/** A flow-level push; the notifier turns it into one APNs request per iPhone. */
export interface Push {
  readonly _tag: "Start" | "Update" | "End"
  readonly activity: Activity
  /** An end that leaves the screen at once, not after the flow's linger: a title deleted, an activity removed. */
  readonly deleted?: true
  /**
   * An update that only tells a download's progress: at another ten of percent than the last one
   * pushed (its first reading included), or between two.
   */
  readonly progress?: "ten" | "between"
}

export interface Result {
  readonly state: EngineState
  readonly pushes: ReadonlyArray<Push>
}

export const activityKey = (flowId: string, subjectKey: string) => `${flowId}|${subjectKey}`

/**
 * What a push would change on screen. Times are rounded to 10 s: a playback's end time drifts by
 * milliseconds between polls, and the iPhone animates the bar itself, so only a seek is news.
 */
const fingerprint = (activity: Activity) => {
  const round = (ms: number | undefined) => ms === undefined ? undefined : Math.round(ms / 10_000)
  const { endsAt, startsAt, ...otherValues } = activity.values
  return JSON.stringify([activity.stepIndex, activity.tone, otherValues, round(endsAt), round(startsAt)])
}

const playbackOf = (subject: Subject): PlaybackOf | undefined =>
  subject.kind !== "playback" ? undefined : {
    player: subject.player,
    ...(subject.viewer === undefined ? {} : { viewer: subject.viewer }),
    ...(subject.of === undefined ? {} : { title: subject.of }),
    ...(subject.runtimeMs === undefined ? {} : { runtimeMs: subject.runtimeMs }),
    ...(subject.controls === undefined ? {} : { controls: subject.controls })
  }

/** Whether a flow follows a playback: its filter follows its viewer and its player. */
export const followsPlayback = (flow: Flow, playback: Pick<PlaybackOf, "player" | "viewer">) =>
  followsViewer(flow.filter.viewers, playback.viewer) && followsPlayer(flow.filter, playback.player)

/** Whether the flow still follows a running activity: any but a playback of a viewer or on a player it doesn't. */
const followsActivity = (flow: Flow, activity: Activity) =>
  activity.playback === undefined || followsPlayback(flow, activity.playback)

const followsSubject = (flow: Flow, subject: Subject) => {
  if (!flow.enabled || flow.subject !== subject.kind) return false
  if (subject.kind === "media" || subject.kind === "request") {
    const wanted = flow.filter.mediaType ?? "any"
    return wanted === "any" || wanted === subject.mediaType
  }
  return subject.kind !== "playback" || followsPlayback(flow, subject)
}

/**
 * Reaching the last step ends the activity. A one-step flow with an end event (playback) runs
 * until that event instead: its only step is where it starts.
 */
export const endsAtStep = (flow: Flow, index: number) =>
  index === flow.steps.length - 1 && (flow.endOn === undefined || flow.steps.length > 1)

/** A download can wait for the media server either on the way to a step or for its end event. */
export const awaitsAvailability = (flow: Flow, activity: Activity) =>
  flow.endOn === "media.available" || flow.steps.findIndex((step) => step.on === "media.available") > activity.stepIndex

const lookupOf = (subject: Subject) => subject.kind === "media" ? subject.lookup ?? null : null

/** A download's progress in whole percent, as the iPhone shows it; -1 before any reading. */
const percent = (progress: number | undefined) => progress === undefined ? -1 : Math.floor(progress * 100)

/**
 * Whether a progress reading moves the download forward: one more percent on screen. A torrent
 * without seeders trickles in a few bytes at a time and stays at 0 %: that's stalled, not moving.
 */
export const movedOn = (progressBefore: number | undefined, progressAfter: number | undefined): boolean =>
  progressAfter !== undefined && percent(progressAfter) > percent(progressBefore)

const withPushRecorded = (activity: Activity, now: number): Activity => ({
  ...activity,
  pushedAt: now,
  pushedFingerprint: fingerprint(activity),
  pushedProgress: activity.values.progress
})

/** What one event or tick does to one activity: its new state, and the push it makes, if any. */
interface Change {
  readonly activity: Activity
  readonly push: Push["_tag"] | null
  readonly progress?: Push["progress"]
}

/** What one event or tick does to all the activities: them as it leaves them, and the pushes it makes, in order. */
class ActivityChanges {
  private readonly activities: Map<string, Activity>
  private readonly pushes: Array<Push> = []

  constructor(state: EngineState) {
    this.activities = new Map(state.activities)
  }

  activityOf(flow: Flow, subject: Subject): Activity | undefined {
    return this.activities.get(activityKey(flow.id, subject.key))
  }

  /** Null: the event or tick changes nothing of the activity. */
  record(change: Change | null): void {
    if (change === null) return
    this.activities.set(change.activity.key, change.activity)
    if (change.push === null) return
    this.pushes.push({
      _tag: change.push,
      activity: change.activity,
      ...(change.progress === undefined ? {} : { progress: change.progress })
    })
  }

  /** The activity goes, and what's on screen with it: an end, unless it had its own. */
  forget(activity: Activity, now: number, end: Pick<Push, "deleted"> = {}): void {
    this.activities.delete(activity.key)
    if (activity.endedAt === null) this.pushes.push({ _tag: "End", activity: { ...activity, endedAt: now }, ...end })
  }

  get result(): Result {
    return { state: { activities: this.activities }, pushes: this.pushes }
  }
}

const minutes = (count: number) => count * 60_000

const showsProgress = (step: FlowStep) => step.show.progress === true

/**
 * Pushed less than the throttle's time ago: a data update waits for the heartbeat. Longer on a step
 * that shows progress, once its first reading is on screen.
 */
const isThrottled = (activity: Activity, step: FlowStep, now: number) =>
  activity.pushedAt !== null &&
  now - activity.pushedAt <
    (showsProgress(step) && activity.pushedProgress !== undefined ? Timing.progressThrottleMs : Timing.throttleMs)

/** An update of an activity's values within its step, neither its step nor its tone changed. */
const valuesUpdate = (activity: Activity, step: FlowStep, now: number): Change => {
  const tenOf = (progress: number | undefined) => Math.floor(percent(progress) / 10)
  return {
    activity: withPushRecorded(activity, now),
    push: "Update",
    ...(showsProgress(step) && activity.values.progress !== undefined
      ? { progress: tenOf(activity.values.progress) > tenOf(activity.pushedProgress) ? "ten" : "between" }
      : {})
  }
}

/**
 * Applies one event to every flow it concerns. Pure: the same state, flows, event and time always
 * give the same result.
 */
export const onEvent = (state: EngineState, flows: ReadonlyArray<Flow>, event: FlowEvent, now: number): Result =>
  isDataEvent(event.type) ? onDataEvent(state, flows, event, now) : onStepEvent(state, flows, event, now)

// Data events: they update the values of the activities they concern, never their step.

const onDataEvent = (state: EngineState, flows: ReadonlyArray<Flow>, event: FlowEvent, now: number): Result => {
  const changes = new ActivityChanges(state)
  for (const activity of state.activities.values()) {
    if (activity.endedAt !== null) continue
    const flow = flows.find((candidate) => candidate.id === activity.flowId)
    if (flow === undefined) continue
    const step = flow.steps[activity.stepIndex]
    // Its flow stopped following this viewer or this player: it leaves at the playback's next reading.
    if (step === undefined || !flow.enabled || !followsActivity(flow, activity)) {
      changes.forget(activity, now)
      continue
    }
    if (!concernsActivity(event, activity, step)) continue
    // A flow waiting for the media server can still show progress when the client clears the job.
    if (event.type === "download.removed" && activity.imported) continue
    changes.record(downloadedChange(flow, activity, event, now) ?? dataChange(activity, step, event, now))
  }
  startUnderWay(changes, flows, event, now)
  return changes.result
}

/**
 * A playback under way that a flow follows and has no activity of (it follows its viewer or its
 * player again, or was turned on while it played): its next reading starts it, as its start would have.
 */
const startUnderWay = (
  changes: ActivityChanges,
  flows: ReadonlyArray<Flow>,
  event: FlowEvent,
  now: number
) => {
  const subject = event.subject
  if (event.type !== "playback.progress" || subject?.kind !== "playback") return
  for (const flow of flows) {
    if (!followsSubject(flow, subject) || changes.activityOf(flow, subject) !== undefined) continue
    changes.record(stepChange(flow, undefined, { ...event, type: "playback.started", subject }, now))
  }
}

/**
 * A download's events concern the activity of that download, while its step shows progress; the
 * others, the activity of their subject.
 */
const concernsActivity = (event: FlowEvent, activity: Activity, step: FlowStep) =>
  event.type === "download.progress" || event.type === "download.removed"
    ? event.downloadId !== undefined && activity.downloadId === event.downloadId && showsProgress(step)
    : event.subject !== undefined && activity.subjectKey === event.subject.key

/**
 * Downloaded (GLOSSARY): the download client has all of the download. No service says it: it is the
 * progress reaching 100 %, and it takes the activity to the flow's step on it, at once.
 */
const downloadedChange = (flow: Flow, activity: Activity, event: FlowEvent, now: number): Change | null => {
  if (event.type !== "download.progress" || (event.values?.progress ?? 0) < 1) return null
  const index = flow.steps.findIndex((step) => step.on === "media.downloaded")
  if (index <= activity.stepIndex) return null
  return movedToStep(flow, index, { ...activity, values: {} }, now)
}

/** The activity enters another step of its flow, or the same one again for another download; on the last, it is over. */
const movedToStep = (flow: Flow, index: number, activity: Activity, now: number): Change => {
  const endsActivity = endsAtStep(flow, index)
  const nextActivity: Activity = {
    ...activity,
    stepIndex: index,
    tone: endsActivity ? "done" : "active",
    enteredAt: now,
    movedAt: now,
    lastEventAt: now,
    endedAt: endsActivity ? now : null
  }
  return { activity: withPushRecorded(nextActivity, now), push: endsActivity ? "End" : "Update" }
}

const dataChange = (activity: Activity, step: FlowStep, event: FlowEvent, now: number): Change => {
  if (event.type === "download.removed") return downloadRemoved(activity, event, now)
  const nextActivity = withData(activity, event, now)
  if (fingerprint(nextActivity) === activity.pushedFingerprint) return { activity: nextActivity, push: null }
  if (isUrgentChange(activity, nextActivity, event)) {
    return { activity: withPushRecorded(nextActivity, now), push: "Update" }
  }
  return isThrottled(activity, step, now)
    ? { activity: nextActivity, push: null }
    : valuesUpdate(nextActivity, step, now)
}

/**
 * The download left the client before its import (replaced, failed, removed): this activity won't
 * go further. It ends grey, saying so; a new grab starts its own.
 */
const downloadRemoved = (activity: Activity, event: FlowEvent, now: number): Change => ({
  activity: withPushRecorded({
    ...activity,
    tone: "stalled",
    values: { ...activity.values, ...event.values },
    lastEventAt: now,
    endedAt: now
  }, now),
  push: "End"
})

const withData = (activity: Activity, event: FlowEvent, now: number): Activity => {
  const progressMoved = movedOn(activity.values.progress, event.values?.progress)
  // A playback's reading says again what it is: the title it is of may come after it started, and
  // one that no longer says it (its server didn't answer for the title) takes nothing away.
  const playback = event.subject === undefined ? undefined : playbackOf(event.subject)
  return {
    ...activity,
    ...(playback === undefined ? {} : { playback: { ...activity.playback, ...playback } }),
    values: dataValues(activity, event),
    tone: dataTone(activity, event, progressMoved),
    movedAt: progressMoved ? now : activity.movedAt,
    lastEventAt: now
  }
}

/**
 * A progress reading replaces the whole download reading: an ETA that turns unknown (paused, no
 * peers) is left out of the event and must not keep the last one on screen.
 */
const dataValues = (activity: Activity, event: FlowEvent): Values => {
  if (event.type !== "download.progress") return { ...activity.values, ...event.values }
  const { remainingSeconds: _, ...keptValues } = activity.values
  return { ...keptValues, ...event.values }
}

const dataTone = (activity: Activity, event: FlowEvent, progressMoved: boolean): Tone => {
  // Radarr or Sonarr waits for someone to import it: grey, saying so, until the next step.
  if (event.type === "media.importBlocked") return "stalled"
  if (progressMoved && activity.tone === "stalled") return "active"
  return activity.tone
}

/** A visible change of state goes at once, throttled or not: a download moving again, blocked, a pause or a resume. */
const isUrgentChange = (activity: Activity, nextActivity: Activity, event: FlowEvent) =>
  (activity.tone === "stalled" && nextActivity.tone === "active") ||
  (event.type === "media.importBlocked" && activity.tone !== "stalled") ||
  (event.values?.paused !== undefined && event.values.paused !== activity.values.paused)

// Step events: they start, move forward or end the activity of each flow they match.

type SubjectEvent = FlowEvent & { readonly subject: Subject }

const onStepEvent = (state: EngineState, flows: ReadonlyArray<Flow>, event: FlowEvent, now: number): Result => {
  const subject = event.subject
  if (subject === undefined) return { state, pushes: [] }
  const subjectEvent: SubjectEvent = { ...event, subject }
  const changes = new ActivityChanges(state)
  for (const flow of flows) {
    if (!followsSubject(flow, subject)) continue
    const currentActivity = activityToContinue(flow, changes.activityOf(flow, subject), subjectEvent)
    const change = stepChange(flow, currentActivity, subjectEvent, now)
    // A late grab that didn't move the activity mustn't undo an import.
    const newDownload = event.type === "media.grabbed" && change?.activity.downloadId !== currentActivity?.downloadId
    if (change !== null && (event.type === "media.imported" || newDownload)) {
      changes.record({ ...change, activity: { ...change.activity, imported: event.type === "media.imported" } })
    } else changes.record(change)
  }
  return changes.result
}

/** A new download for an ended activity (its release removed, or an upgrade) starts it again. */
const activityToContinue = (flow: Flow, previous: Activity | undefined, event: SubjectEvent) => {
  if (previous === undefined || previous.endedAt === null || flow.endOn === event.type) return previous
  const newDownload = event.downloadId !== undefined && event.downloadId !== previous.downloadId
  return newDownload ? undefined : previous
}

const stepChange = (
  flow: Flow,
  currentActivity: Activity | undefined,
  event: SubjectEvent,
  now: number
): Change | null => {
  if (flow.endOn === event.type) return endedByEvent(currentActivity, event, now)
  const index = stepOn(flow, event.type)
  if (index < 0) {
    // A flow can go straight from the grab to availability. The import still tells us what to look for.
    return event.type === "media.imported" && currentActivity?.endedAt === null &&
        awaitsAvailability(flow, currentActivity)
      ? sameStepChange(currentActivity, index, event, now)
      : null
  }
  if (currentActivity === undefined) return startChange(flow, index, event, now)
  if (currentActivity.endedAt !== null) return null
  if (!goesForward(currentActivity, index, event)) return sameStepChange(currentActivity, index, event, now)
  const lookup = lookupOf(event.subject)
  return movedToStep(flow, index, {
    ...currentActivity,
    title: narrowsLookup(currentActivity.lookup, lookup) ? currentActivity.title : event.subject.title,
    values: event.values ?? {},
    downloadId: event.downloadId ?? currentActivity.downloadId,
    lookup: widenLookup(currentActivity.lookup, lookup)
  }, now)
}

/**
 * The flow's step an event leads to. An import done says the download was: a flow with no step on
 * Imported takes it as Downloaded (a download no client is read for, or imported between two
 * readings of its client).
 */
const stepOn = (flow: Flow, type: FlowEvent["type"]) => {
  const ownStepIndex = flow.steps.findIndex((step) => step.on === type)
  return ownStepIndex < 0 && type === "media.imported"
    ? flow.steps.findIndex((step) => step.on === "media.downloaded")
    : ownStepIndex
}

const endedByEvent = (currentActivity: Activity | undefined, event: SubjectEvent, now: number): Change | null => {
  if (currentActivity === undefined || currentActivity.endedAt !== null) return null
  // What the end event says ("Declined") shows on the ended activity.
  const values = event.values === undefined ? currentActivity.values : { ...currentActivity.values, ...event.values }
  return {
    activity: withPushRecorded({ ...currentActivity, values, tone: "done", endedAt: now, lastEventAt: now }, now),
    push: "End"
  }
}

const startChange = (flow: Flow, index: number, event: SubjectEvent, now: number): Change | null => {
  // Nothing to finish: an end event alone (a service back that was never down) starts nothing.
  if (endsAtStep(flow, index)) return null
  const playback = playbackOf(event.subject)
  const activity: Activity = {
    ...newActivity(flow, event.subject, now),
    stepIndex: index,
    values: event.values ?? {},
    downloadId: event.downloadId ?? null,
    lookup: lookupOf(event.subject),
    ...(playback === undefined ? {} : { playback })
  }
  return { activity: withPushRecorded(activity, now), push: "Start" }
}

/** A later step, or the same one again for another download (a regrab). */
const goesForward = (currentActivity: Activity, index: number, event: SubjectEvent) =>
  index > currentActivity.stepIndex ||
  (index === currentActivity.stepIndex && event.downloadId !== undefined &&
    event.downloadId !== currentActivity.downloadId)

/**
 * An event on an earlier step, or the one it is on: nothing moves, though the event may tell more of
 * where the title is, but for the import done of an activity grey on that step for its
 * blocked import: it is active again, without what it said, at once.
 */
const sameStepChange = (currentActivity: Activity, index: number, event: SubjectEvent, now: number): Change => {
  const unmovedActivity: Activity = {
    ...currentActivity,
    lookup: widenLookup(currentActivity.lookup, lookupOf(event.subject)),
    lastEventAt: now
  }
  const wasBlocked = event.type === "media.imported" && index === currentActivity.stepIndex &&
    currentActivity.tone === "stalled"
  return wasBlocked
    ? {
      activity: withPushRecorded({ ...unmovedActivity, tone: "active", values: {}, movedAt: now }, now),
      push: "Update"
    }
    : { activity: unmovedActivity, push: null }
}

// A title deleted, an activity removed.

/** The activities that pass `gone` are over, off the screen at once, and forgotten. */
const endedNow = (state: EngineState, isGone: (activity: Activity) => boolean, now: number): Result => {
  const goneActivities = [...state.activities.values()].filter(isGone)
  if (goneActivities.length === 0) return { state, pushes: [] }
  const changes = new ActivityChanges(state)
  for (const activity of goneActivities) changes.forget({ ...activity, lastEventAt: now }, now, { deleted: true })
  return changes.result
}

/**
 * A title deleted (GLOSSARY: Delete): its activities are over, whatever step they were on (searched
 * for, imported, waiting for the media server). Each still running ends off the screen at once, and
 * all are forgotten: adding it again starts a new one.
 */
export const onDeleted = (state: EngineState, titleKey: string, now: number): Result =>
  endedNow(state, (activity) => titleKeyOf(activity.subjectKey) === titleKey, now)

/**
 * An activity removed by its iPhone (GLOSSARY: Remove): over off the screen at once and forgotten,
 * the title left as it is. Its next step event starts a new one.
 */
export const onRemoved = (state: EngineState, key: string, now: number): Result =>
  endedNow(state, (activity) => activity.key === key, now)

// The heartbeat.

/**
 * Runs on a timer: flushes data held back by the throttle, turns stalled downloads grey, ends
 * activities that expired, and forgets ended ones once their linger time is over.
 */
export const onTick = (state: EngineState, flows: ReadonlyArray<Flow>, now: number): Result => {
  const changes = new ActivityChanges(state)
  for (const activity of state.activities.values()) {
    const flow = flows.find((candidate) => candidate.id === activity.flowId)
    if (flow === undefined || !flow.enabled) {
      changes.forget(activity, now)
      continue
    }
    if (activity.endedAt !== null) {
      if (now - activity.endedAt >= minutes(flow.lingerMinutes)) changes.forget(activity, now)
      continue
    }
    const step = flow.steps[activity.stepIndex]
    // Editing away the following steps can leave the current one last. End it without
    // announcing a fresh import or a ready notification for a change in Settings.
    if (step === undefined || endsAtStep(flow, activity.stepIndex)) {
      changes.forget(activity, now)
      continue
    }
    changes.record(tickChange(flow, step, activity, now))
  }
  return changes.result
}

const hasExpired = (flow: Flow, activity: Activity, now: number) =>
  flow.expireAfterMinutes !== undefined && now - activity.lastEventAt >= minutes(flow.expireAfterMinutes)

/** A download that hasn't moved for the flow's time. */
const hasStalled = (flow: Flow, step: FlowStep, activity: Activity, now: number) =>
  showsProgress(step) && flow.stalledAfterMinutes !== undefined && activity.tone === "active" &&
  now - activity.movedAt >= minutes(flow.stalledAfterMinutes)

const tickChange = (flow: Flow, step: FlowStep, activity: Activity, now: number): Change | null => {
  if (hasExpired(flow, activity, now)) {
    return { activity: withPushRecorded({ ...activity, endedAt: now }, now), push: "End" }
  }
  // Turning grey goes at once; what the throttle held back goes once its time is over.
  if (hasStalled(flow, step, activity, now)) {
    return { activity: withPushRecorded({ ...activity, tone: "stalled" }, now), push: "Update" }
  }
  return isThrottled(activity, step, now) || fingerprint(activity) === activity.pushedFingerprint
    ? null
    : valuesUpdate(activity, step, now)
}
