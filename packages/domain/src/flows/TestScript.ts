import { type ActionType, type Flow, say } from "@quai/api"
import { type Activity, endsAtStep, newActivity, type Push } from "./Engine.ts"
import type { Values } from "./Events.ts"

/** One beat of a test: wait, then push. */
export interface Beat {
  readonly afterMs: number
  readonly push: Push
}

/** What each flow's test plays with, by the flow's subject. */
const titles: Record<Flow["subject"], string> = {
  media: "Big Buck Bunny (test)",
  playback: "Big Buck Bunny · TV (test)",
  request: "Big Buck Bunny (test)"
}

/** What a step shows in the test, with values like a real run's. */
const sampleValues = (flow: Flow, step: Flow["steps"][number], at: number, isLastStep: boolean): Values => {
  if (step.show.timer) return { paused: false, startsAt: at, endsAt: at + 40_000, detail: "TV Salon" }
  if (step.show.since) return { since: at, detail: say("testScript.notAnswering") }
  if (flow.subject === "request") {
    return { detail: isLastStep ? "Julie" : say("testScript.julieMovie") }
  }
  return {}
}

/**
 * A pretend run of a flow, about 30 to 45 s: every step in turn, with fake live values where a
 * step shows them. It goes through the same per-iPhone filtering as real activities.
 */
export const testScript = (flow: Flow, now: number, id: string): ReadonlyArray<Beat> => {
  // A flow test's own subject: no engine activity ever has it.
  const subject = { key: `test:${id}`, title: titles[flow.subject] }
  let activity: Activity = { ...newActivity(flow, subject, now), pushedAt: now }
  const beats: Array<Beat> = []
  let clock = now
  const beat = (afterMs: number, tag: Push["_tag"], change: Partial<Activity>) => {
    clock += afterMs
    activity = { ...activity, ...change }
    beats.push({ afterMs, push: { _tag: tag, activity } })
  }

  flow.steps.forEach((step, index) => {
    const endsActivity = endsAtStep(flow, index)
    const at = clock + (index === 0 ? 0 : 5_000)
    const values = sampleValues(flow, step, at, index === flow.steps.length - 1)
    beat(index === 0 ? 0 : 5_000, index === 0 ? "Start" : endsActivity ? "End" : "Update", {
      stepIndex: index,
      enteredAt: at,
      endedAt: endsActivity ? at : null,
      tone: endsActivity ? "done" : "active",
      values
    })
    if (step.show.progress && !endsActivity) {
      for (const progress of [0.12, 0.31, 0.52, 0.74, 0.93, 1]) {
        beat(4_000, "Update", {
          values: { progress, bytesPerSecond: 11_534_336, remainingSeconds: Math.round((1 - progress) * 24) }
        })
      }
    }
    if (step.actions?.includes("playback.playPause")) {
      // Shows the button's two states: a pause, then playing again from where it was.
      beat(8_000, "Update", { values: { paused: true, progress: 0.2, detail: "TV Salon" } })
      beat(5_000, "Update", {
        values: { paused: false, startsAt: clock + 5_000 - 8_000, endsAt: clock + 5_000 + 32_000, detail: "TV Salon" }
      })
    }
  })
  if (activity.endedAt === null) beat(8_000, "End", { endedAt: clock + 8_000, tone: "done" })
  return beats
}

/**
 * What a button pressed on a test stands for, as its service would then say it: the event, and what
 * it shows. A playback's buttons lead nowhere in a test: its script shows their two states itself.
 */
const pressOutcomes: Partial<Record<ActionType, { readonly event: string; readonly values?: Values }>> = {
  "request.approve": { event: "request.approved" },
  "request.decline": { event: "request.declined", values: { detail: say("testScript.declined") } }
}

/**
 * The rest of a test once a button of the step it shows is pressed, played from `now`: the flow's
 * end when the button's event ends it (Decline), else the script from the step that event leads to
 * (Approve), without the wait. Undefined when the press changes nothing: the step doesn't offer the
 * button, the test is over, or the event leads to no later step.
 */
export const afterPress = (
  flow: Flow,
  shownActivity: Activity,
  beatsLeft: ReadonlyArray<Beat>,
  press: { readonly action: ActionType; readonly now: number }
): ReadonlyArray<Beat> | undefined => {
  const outcome = pressOutcomes[press.action]
  const isOffered = shownActivity.endedAt === null &&
    (flow.steps[shownActivity.stepIndex]?.actions ?? []).includes(press.action)
  if (outcome === undefined || !isOffered) return undefined
  if (flow.endOn === outcome.event) {
    const activity: Activity = {
      ...shownActivity,
      values: { ...shownActivity.values, ...outcome.values },
      tone: "done",
      endedAt: press.now
    }
    return [{ afterMs: 0, push: { _tag: "End", activity } }]
  }
  const index = flow.steps.findIndex((step) => step.on === outcome.event)
  const firstBeatIndex = beatsLeft.findIndex((beat) => beat.push.activity.stepIndex >= index)
  if (index <= shownActivity.stepIndex || firstBeatIndex < 0) return undefined
  const remainingBeats = beatsLeft.slice(firstBeatIndex)
  // The script's times were worked out with its waits: brought back to now.
  const earlyMs = remainingBeats[0]!.push.activity.enteredAt - press.now
  return remainingBeats.map((beat, position) => {
    const { activity } = beat.push
    return {
      afterMs: position === 0 ? 0 : beat.afterMs,
      push: {
        ...beat.push,
        activity: {
          ...activity,
          enteredAt: activity.enteredAt - earlyMs,
          endedAt: activity.endedAt === null ? null : activity.endedAt - earlyMs
        }
      }
    }
  })
}
