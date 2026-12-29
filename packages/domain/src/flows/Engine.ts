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
   * A download's progress, at most every 30 s: Apple refuses a Live Activity's pushes for a while
   * (TooManyRequests) once it got about ten in a minute, its end included.
   */
  progressThrottleMs: 30_000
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

/** A flow as the engine runs it: one iPhone's, by its owned id. */
export type EngineFlow = Flow

export interface EngineState {
  readonly activities: ReadonlyMap<string, Activity>
}

export const emptyState: EngineState = { activities: new Map() }

/** A flow-level push; the notifier turns it into one APNs request per iPhone. */
export interface Push {
  readonly _tag: "Start" | "Update" | "End"
  readonly activity: Activity
  /** An end that leaves the screen at once, not after the flow's linger: a title deleted, an activity removed. */
  readonly deleted?: true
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
  const { endsAt, startsAt, ...rest } = activity.values
  return JSON.stringify([activity.stepIndex, activity.tone, rest, round(endsAt), round(startsAt)])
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
export const followsPlayback = (flow: EngineFlow, playback: Pick<PlaybackOf, "player" | "viewer">) =>
  followsViewer(flow.filter.viewers, playback.viewer) && followsPlayer(flow.filter, playback.player)

/** Whether the flow still follows a running activity: any but a playback of a viewer or on a player it doesn't. */
const follows = (flow: EngineFlow, activity: Activity) =>
  activity.playback === undefined || followsPlayback(flow, activity.playback)

const matches = (flow: EngineFlow, subject: Subject) => {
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

const lookupOf = (subject: Subject) => subject.kind === "media" ? subject.lookup ?? null : null

const put = (activities: Map<string, Activity>, activity: Activity) => activities.set(activity.key, activity)

/**
 * An activity whose flow was deleted, disabled, or edited so that the step it is on is gone: close
 * what's on screen and forget it.
 */
const forget = (activities: Map<string, Activity>, pushes: Array<Push>, activity: Activity, now: number) => {
  activities.delete(activity.key)
  if (activity.endedAt === null) pushes.push({ _tag: "End", activity: { ...activity, endedAt: now } })
}

/** A download's progress in whole percent, as the iPhone shows it; -1 before any reading. */
const percent = (progress: number | undefined) => progress === undefined ? -1 : Math.floor(progress * 100)

/**
 * Whether a progress reading moves the download forward: one more percent on screen. A torrent
 * without seeders trickles in a few bytes at a time and stays at 0 %: that's stalled, not moving.
 */
export const movedOn = (before: number | undefined, after: number | undefined): boolean =>
  after !== undefined && percent(after) > percent(before)

const pushed = (activity: Activity, now: number): Activity => ({
  ...activity,
  pushedAt: now,
  pushedFingerprint: fingerprint(activity)
})

/** What one event or tick does to one activity: its new state, and the push it makes, if any. */
interface Change {
  readonly activity: Activity
  readonly push: Push["_tag"] | null
}

const record = (activities: Map<string, Activity>, pushes: Array<Push>, change: Change) => {
  put(activities, change.activity)
  if (change.push !== null) pushes.push({ _tag: change.push, activity: change.activity })
}

const minutes = (count: number) => count * 60_000

const showsProgress = (step: FlowStep) => step.show.progress === true

/** Pushed less than the throttle's time ago (longer on a step that shows progress): a data update waits for the heartbeat. */
const throttled = (activity: Activity, step: FlowStep, now: number) =>
  activity.pushedAt !== null &&
  now - activity.pushedAt < (showsProgress(step) ? Timing.progressThrottleMs : Timing.throttleMs)

/**
 * Applies one event to every flow it concerns. Pure: the same state, flows, event and time always
 * give the same result.
 */
export const onEvent = (state: EngineState, flows: ReadonlyArray<EngineFlow>, event: FlowEvent, now: number): Result =>
  isDataEvent(event.type) ? onDataEvent(state, flows, event, now) : onStepEvent(state, flows, event, now)

// Data events: they update the values of the activities they concern, never their step.

const onDataEvent = (state: EngineState, flows: ReadonlyArray<EngineFlow>, event: FlowEvent, now: number): Result => {
  const activities = new Map(state.activities)
  const pushes: Array<Push> = []
  for (const activity of state.activities.values()) {
    if (activity.endedAt !== null) continue
    const flow = flows.find((candidate) => candidate.id === activity.flowId)
    if (flow === undefined) continue
    const step = flow.steps[activity.stepIndex]
    // Its flow stopped following this viewer or this player: it leaves at the playback's next reading.
    if (step === undefined || !flow.enabled || !follows(flow, activity)) {
      forget(activities, pushes, activity, now)
      continue
    }
    if (!concerns(event, activity, step)) continue
    record(activities, pushes, downloaded(flow, activity, event, now) ?? dataChange(activity, step, event, now))
  }
  startUnderWay({ activities, pushes }, flows, event, now)
  return { state: { activities }, pushes }
}

/**
 * A playback under way that a flow follows and has no activity of (it follows its viewer or its
 * player again, or was turned on while it played): its next reading starts it, as its start would have.
 */
const startUnderWay = (
  { activities, pushes }: { readonly activities: Map<string, Activity>; readonly pushes: Array<Push> },
  flows: ReadonlyArray<EngineFlow>,
  event: FlowEvent,
  now: number
) => {
  const subject = event.subject
  if (event.type !== "playback.progress" || subject?.kind !== "playback") return
  for (const flow of flows) {
    if (!matches(flow, subject) || activities.has(activityKey(flow.id, subject.key))) continue
    const change = stepChange(flow, undefined, { ...event, type: "playback.started", subject }, now)
    if (change !== null) record(activities, pushes, change)
  }
}

/**
 * A download's events concern the activity of that download, while its step shows progress; the
 * others, the activity of their subject.
 */
const concerns = (event: FlowEvent, activity: Activity, step: FlowStep) =>
  event.type === "download.progress" || event.type === "download.removed"
    ? event.downloadId !== undefined && activity.downloadId === event.downloadId && showsProgress(step)
    : event.subject !== undefined && activity.subjectKey === event.subject.key

/**
 * Downloaded (GLOSSARY): the download client has all of the download. No service says it: it is the
 * progress reaching 100 %, and it takes the activity to the flow's step on it, at once.
 */
const downloaded = (flow: Flow, activity: Activity, event: FlowEvent, now: number): Change | null => {
  if (event.type !== "download.progress" || (event.values?.progress ?? 0) < 1) return null
  const index = flow.steps.findIndex((step) => step.on === "media.downloaded")
  if (index <= activity.stepIndex) return null
  const ends = endsAtStep(flow, index)
  const next: Activity = {
    ...activity,
    stepIndex: index,
    tone: ends ? "done" : "active",
    values: {},
    enteredAt: now,
    movedAt: now,
    lastEventAt: now,
    endedAt: ends ? now : null
  }
  return { activity: pushed(next, now), push: ends ? "End" : "Update" }
}

const dataChange = (activity: Activity, step: FlowStep, event: FlowEvent, now: number): Change => {
  if (event.type === "download.removed") return downloadRemoved(activity, event, now)
  const next = withData(activity, event, now)
  const sends = fingerprint(next) !== activity.pushedFingerprint &&
    (!throttled(activity, step, now) || urgent(activity, next, event))
  return sends ? { activity: pushed(next, now), push: "Update" } : { activity: next, push: null }
}

/**
 * The download left the client before its import (replaced, failed, removed): this activity won't
 * go further. It ends grey, saying so; a new grab starts its own.
 */
const downloadRemoved = (activity: Activity, event: FlowEvent, now: number): Change => ({
  activity: pushed({
    ...activity,
    tone: "stalled",
    values: { ...activity.values, ...event.values },
    lastEventAt: now,
    endedAt: now
  }, now),
  push: "End"
})

const withData = (activity: Activity, event: FlowEvent, now: number): Activity => {
  const moved = movedOn(activity.values.progress, event.values?.progress)
  // A playback's reading says again what it is: the title it is of may come after it started, and
  // one that no longer says it (its server didn't answer for the title) takes nothing away.
  const playback = event.subject === undefined ? undefined : playbackOf(event.subject)
  return {
    ...activity,
    ...(playback === undefined ? {} : { playback: { ...activity.playback, ...playback } }),
    values: dataValues(activity, event),
    tone: dataTone(activity, event, moved),
    movedAt: moved ? now : activity.movedAt,
    lastEventAt: now
  }
}

/**
 * A progress reading replaces the whole download reading: an ETA that turns unknown (paused, no
 * peers) is left out of the event and must not keep the last one on screen.
 */
const dataValues = (activity: Activity, event: FlowEvent): Values => {
  if (event.type !== "download.progress") return { ...activity.values, ...event.values }
  const { remainingSeconds: _, ...kept } = activity.values
  return { ...kept, ...event.values }
}

const dataTone = (activity: Activity, event: FlowEvent, moved: boolean): Tone => {
  // Radarr or Sonarr waits for someone to import it: grey, saying so, until the next step.
  if (event.type === "media.importBlocked") return "stalled"
  if (moved && activity.tone === "stalled") return "active"
  return activity.tone
}

/** A visible change of state goes at once, throttled or not: a download moving again, blocked, a pause or a resume. */
const urgent = (activity: Activity, next: Activity, event: FlowEvent) =>
  (activity.tone === "stalled" && next.tone === "active") ||
  (event.type === "media.importBlocked" && activity.tone !== "stalled") ||
  (event.values?.paused !== undefined && event.values.paused !== activity.values.paused)

// Step events: they start, move forward or end the activity of each flow they match.

type SubjectEvent = FlowEvent & { readonly subject: Subject }

const onStepEvent = (state: EngineState, flows: ReadonlyArray<EngineFlow>, event: FlowEvent, now: number): Result => {
  const subject = event.subject
  if (subject === undefined) return { state, pushes: [] }
  const subjectEvent: SubjectEvent = { ...event, subject }
  const activities = new Map(state.activities)
  const pushes: Array<Push> = []
  for (const flow of flows) {
    if (!matches(flow, subject)) continue
    const current = currentActivity(flow, activities.get(activityKey(flow.id, subject.key)), subjectEvent)
    const change = stepChange(flow, current, subjectEvent, now)
    if (change !== null) record(activities, pushes, change)
  }
  return { state: { activities }, pushes }
}

/** A new download for an ended activity (its release removed, or an upgrade) starts it again. */
const currentActivity = (flow: Flow, previous: Activity | undefined, event: SubjectEvent) => {
  if (previous === undefined || previous.endedAt === null || flow.endOn === event.type) return previous
  const newDownload = event.downloadId !== undefined && event.downloadId !== previous.downloadId
  return newDownload ? undefined : previous
}

const stepChange = (flow: Flow, current: Activity | undefined, event: SubjectEvent, now: number): Change | null => {
  if (flow.endOn === event.type) return endedByEvent(current, event, now)
  const index = stepOn(flow, event.type)
  if (index < 0) return null
  if (current === undefined) return started(flow, index, event, now)
  if (current.endedAt !== null) return null
  if (!goesForward(current, index, event)) return unblocked(current, index, event, now)
  return movedTo(current, { index, ends: endsAtStep(flow, index) }, event, now)
}

/**
 * The flow's step an event leads to. An import done says the download was: a flow with no step on
 * Imported takes it as Downloaded (a download no client is read for, or imported between two
 * readings of its client).
 */
const stepOn = (flow: Flow, type: FlowEvent["type"]) => {
  const own = flow.steps.findIndex((step) => step.on === type)
  return own < 0 && type === "media.imported" ? flow.steps.findIndex((step) => step.on === "media.downloaded") : own
}

const endedByEvent = (current: Activity | undefined, event: SubjectEvent, now: number): Change | null => {
  if (current === undefined || current.endedAt !== null) return null
  // What the end event says ("Declined") shows on the ended activity.
  const values = event.values === undefined ? current.values : { ...current.values, ...event.values }
  return { activity: pushed({ ...current, values, tone: "done", endedAt: now, lastEventAt: now }, now), push: "End" }
}

const started = (flow: Flow, index: number, event: SubjectEvent, now: number): Change | null => {
  // Nothing to finish: an end event alone (a service back that was never down) starts nothing.
  if (endsAtStep(flow, index)) return null
  const created: Activity = {
    key: activityKey(flow.id, event.subject.key),
    flowId: flow.id,
    subjectKey: event.subject.key,
    title: event.subject.title,
    stepIndex: index,
    tone: "active",
    values: event.values ?? {},
    downloadId: event.downloadId ?? null,
    lookup: lookupOf(event.subject),
    ...(event.subject.kind === "playback" ? { playback: playbackOf(event.subject)! } : {}),
    enteredAt: now,
    movedAt: now,
    lastEventAt: now,
    endedAt: null,
    pushedAt: null,
    pushedFingerprint: null
  }
  return { activity: pushed(created, now), push: "Start" }
}

/** A later step, or the same one again for another download (a regrab). */
const goesForward = (current: Activity, index: number, event: SubjectEvent) =>
  index > current.stepIndex ||
  (index === current.stepIndex && event.downloadId !== undefined && event.downloadId !== current.downloadId)

/** An earlier step, or the one it is on: nothing moves, but the event may tell more of where the title is. */
const passedOver = (current: Activity, event: SubjectEvent, now: number): Activity => ({
  ...current,
  lookup: widenLookup(current.lookup, lookupOf(event.subject)),
  lastEventAt: now
})

/**
 * An event that moves nothing, but for the import done of an activity grey on that step for its
 * blocked import: it is active again, without what it said, at once.
 */
const unblocked = (current: Activity, index: number, event: SubjectEvent, now: number): Change => {
  const passed = passedOver(current, event, now)
  const wasBlocked = event.type === "media.imported" && index === current.stepIndex && current.tone === "stalled"
  return wasBlocked
    ? { activity: pushed({ ...passed, tone: "active", values: {}, movedAt: now }, now), push: "Update" }
    : { activity: passed, push: null }
}

const movedTo = (
  current: Activity,
  step: { readonly index: number; readonly ends: boolean },
  event: SubjectEvent,
  now: number
): Change => {
  const lookup = lookupOf(event.subject)
  const next: Activity = {
    ...current,
    title: narrowsLookup(current.lookup, lookup) ? current.title : event.subject.title,
    stepIndex: step.index,
    tone: step.ends ? "done" : "active",
    values: event.values ?? {},
    downloadId: event.downloadId ?? current.downloadId,
    lookup: widenLookup(current.lookup, lookup),
    enteredAt: now,
    movedAt: now,
    lastEventAt: now,
    endedAt: step.ends ? now : null
  }
  return { activity: pushed(next, now), push: step.ends ? "End" : "Update" }
}

// A title deleted, an activity removed.

/** The activities that pass `gone` are over, off the screen at once, and forgotten. */
const endedNow = (state: EngineState, gone: (activity: Activity) => boolean, now: number): Result => {
  const activities = new Map(state.activities)
  const pushes: Array<Push> = []
  for (const activity of state.activities.values()) {
    if (!gone(activity)) continue
    activities.delete(activity.key)
    if (activity.endedAt === null) {
      pushes.push({ _tag: "End", activity: { ...activity, endedAt: now, lastEventAt: now }, deleted: true })
    }
  }
  return { state: activities.size === state.activities.size ? state : { activities }, pushes }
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
  const activities = new Map(state.activities)
  const pushes: Array<Push> = []
  for (const activity of state.activities.values()) {
    const flow = flows.find((candidate) => candidate.id === activity.flowId)
    if (flow === undefined || !flow.enabled) {
      forget(activities, pushes, activity, now)
      continue
    }
    if (activity.endedAt !== null) {
      if (lingered(flow, activity.endedAt, now)) activities.delete(activity.key)
      continue
    }
    const step = flow.steps[activity.stepIndex]
    if (step === undefined) {
      forget(activities, pushes, activity, now)
      continue
    }
    const change = tickChange(flow, step, activity, now)
    if (change !== null) record(activities, pushes, change)
  }
  return { state: { activities }, pushes }
}

const lingered = (flow: Flow, endedAt: number, now: number) => now - endedAt >= minutes(flow.lingerMinutes)

const expired = (flow: Flow, activity: Activity, now: number) =>
  flow.expireAfterMinutes !== undefined && now - activity.lastEventAt >= minutes(flow.expireAfterMinutes)

/** A download that hasn't moved for the flow's time. */
const stalls = (flow: Flow, step: FlowStep, activity: Activity, now: number) =>
  showsProgress(step) && flow.stalledAfterMinutes !== undefined && activity.tone === "active" &&
  now - activity.movedAt >= minutes(flow.stalledAfterMinutes)

const tickChange = (flow: Flow, step: FlowStep, activity: Activity, now: number): Change | null => {
  if (expired(flow, activity, now)) return { activity: pushed({ ...activity, endedAt: now }, now), push: "End" }
  const stalledNow = stalls(flow, step, activity, now)
  const next: Activity = stalledNow ? { ...activity, tone: "stalled" } : activity
  // Turning grey goes at once; what the throttle held back goes once its time is over.
  if ((!throttled(activity, step, now) || stalledNow) && fingerprint(next) !== activity.pushedFingerprint) {
    return { activity: pushed(next, now), push: "Update" }
  }
  return stalledNow ? { activity: next, push: null } : null
}
