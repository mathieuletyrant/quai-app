import { describe, expect, it } from "@effect/vitest"
import type { PlaybackAction } from "@quai/api"
import type { Activity, Push } from "@quai/domain/flows/Engine.ts"
import { deliveryFor, notifiesReady } from "@quai/domain/flows/Targeting.ts"
import { download, playback } from "./helpers.ts"

const activity = (over: Partial<Activity> = {}): Activity => ({
  key: "download|movie:tmdb:1",
  flowId: "download",
  subjectKey: "movie:tmdb:1",
  title: "Dune",
  stepIndex: 0,
  tone: "active",
  values: {},
  downloadId: null,
  lookup: null,
  enteredAt: 0,
  movedAt: 0,
  lastEventAt: 0,
  endedAt: null,
  pushedAt: 0,
  pushedFingerprint: null,
  ...over
})
const fresh = { pushToStartToken: "pts", channel: null }
const push = (tag: Push["_tag"], over: Partial<Activity> = {}): Push => ({ _tag: tag, activity: activity(over) })

describe("what an iPhone gets of its own flow", () => {
  it("every step, the flow's look in the attributes, the flow by the id its iPhone knows it by", () => {
    const owned = { ...download, id: "iphone-1:download" }
    const ownedStart = deliveryFor(push("Start", { flowId: owned.id }), owned, fresh, 0)
    expect(ownedStart._tag === "Start" && ownedStart.attributes.flowId).toBe("download")

    const delivery = deliveryFor(push("Start"), download, { ...fresh }, 0)
    expect(delivery._tag).toBe("Start")
    if (delivery._tag === "Start") {
      expect(delivery.attributes).toMatchObject({
        flowId: "download",
        color: "#FFC230",
        icon: "arrow.down",
        title: "Dune"
      })
      expect(delivery.attributes.steps.map((step) => step.id)).toEqual([
        "searching",
        "downloading",
        "importing",
        "available"
      ])
      expect(delivery.content).toEqual({ step: 0, tone: "active" })
    }
  })

  it("values a step doesn't show are left out", () => {
    const delivery = deliveryFor(push("Update", { stepIndex: 2, values: { progress: 1 } }), download, {
      pushToStartToken: "pts",
      channel: "ch"
    }, 0)
    expect(delivery._tag === "Update" && delivery.content).toEqual({ step: 2, tone: "active" })
  })

  it("the end stays the flow's linger", () => {
    const end = deliveryFor(push("End", { stepIndex: 3, endedAt: 1_000 }), download, {
      pushToStartToken: "pts",
      channel: "ch"
    }, 1_000)
    expect(end._tag === "End" && end.dismissAt).toBe(1_000 + 15 * 60_000)
  })

  it("a title deleted: off the screen at once", () => {
    const end = deliveryFor({ ...push("End", { endedAt: 1_000 }), deleted: true }, download, {
      pushToStartToken: "pts",
      channel: "ch"
    }, 1_000)
    expect(end).toMatchObject({ _tag: "End", channel: "ch", dismissAt: 1_000 })
  })

  it("playback: the timeline in seconds for the iPhone to animate, and the buttons in the attributes", () => {
    const delivery = deliveryFor(
      {
        _tag: "Start",
        activity: activity({
          flowId: "playback",
          values: { paused: false, startsAt: 20_000, endsAt: 120_500, detail: "TV Salon" }
        })
      },
      playback,
      { ...fresh },
      0
    )
    expect(delivery._tag === "Start" && delivery.content).toEqual({
      step: 0,
      tone: "active",
      endsAt: 120,
      startsAt: 20,
      paused: false,
      detail: "TV Salon"
    })
    expect(delivery._tag === "Start" && delivery.attributes.steps).toEqual([
      { id: "playing", label: "Playing", icon: "play.fill", actions: ["playback.playPause", "playback.stop"] }
    ])
  })

  it("playback: only the buttons its player takes; every one while its server doesn't say", () => {
    const buttons = (controls?: ReadonlyArray<PlaybackAction>) => {
      const running = activity({
        flowId: "playback",
        playback: { player: "TV", ...(controls === undefined ? {} : { controls }) }
      })
      const delivery = deliveryFor({ _tag: "Start", activity: running }, playback, fresh, 0)
      return delivery._tag === "Start" ? delivery.attributes.steps[0]?.actions : undefined
    }
    expect(buttons()).toEqual(["playback.playPause", "playback.stop"])
    expect(buttons(["playback.stop"])).toEqual(["playback.stop"])
    expect(buttons([])).toBeUndefined()
  })

  it("playback paused: the bar holds at its fraction", () => {
    const delivery = deliveryFor(
      { _tag: "Update", activity: activity({ flowId: "playback", values: { paused: true, progress: 0.25 } }) },
      playback,
      { pushToStartToken: "pts", channel: "ch" },
      0
    )
    expect(delivery._tag === "Update" && delivery.content).toEqual({
      step: 0,
      tone: "active",
      paused: true,
      progress: 0.25
    })
  })

  it("playback paused: sent even when the step doesn't show the countdown, for the label and the button", () => {
    const withoutTimer = { ...playback, steps: playback.steps.map((step) => ({ ...step, show: {} })) }
    const delivery = deliveryFor(
      { _tag: "Update", activity: activity({ flowId: "playback", values: { paused: true, progress: 0.25 } }) },
      withoutTimer,
      { pushToStartToken: "pts", channel: "ch" },
      0
    )
    expect(delivery._tag === "Update" && delivery.content).toEqual({ step: 0, tone: "active", paused: true })
  })

  it("swiped away: stays away while nothing changes, starts again on a pause, a resume or a step", () => {
    const target = {
      pushToStartToken: "pts",
      channel: null,
      dismissed: { stepIndex: 0, paused: false }
    }
    const at = (values: Activity["values"], stepIndex = 0) => ({
      _tag: "Update" as const,
      activity: activity({ flowId: "playback", stepIndex, values })
    })
    expect(deliveryFor(at({ paused: false, endsAt: 99_000 }), playback, target, 0)._tag).toBe("None")
    expect(deliveryFor(at({ paused: true, progress: 0.4 }), playback, target, 0)._tag).toBe("Start")
    expect(deliveryFor({ _tag: "End", activity: activity({ flowId: "playback" }) }, playback, target, 0)._tag).toBe(
      "None"
    )
    expect(deliveryFor(at({}, 2), download, { ...target, dismissed: { stepIndex: 1, paused: null } }, 0)._tag).toBe(
      "Start"
    )
  })

  it("playback ignores an old Progress setting: the countdown stays, with no stale fraction", () => {
    const withProgress = {
      ...playback,
      steps: playback.steps.map((step) => ({ ...step, show: { ...step.show, progress: true } }))
    }
    const delivery = deliveryFor(
      {
        _tag: "Update",
        activity: activity({
          flowId: "playback",
          values: { paused: false, progress: 0, startsAt: 20_000, endsAt: 120_000 }
        })
      },
      withProgress,
      { pushToStartToken: "pts", channel: "ch" },
      0
    )
    expect(delivery._tag === "Update" && delivery.content).toEqual({
      step: 0,
      tone: "active",
      endsAt: 120,
      startsAt: 20,
      paused: false
    })
  })
})

describe("quiet", () => {
  const quiet = { ...fresh, quiet: true }
  const swipedAway = { ...quiet, dismissed: { stepIndex: 0, paused: null } }

  it("starts no download Live Activity, not even one swiped away that changed", () => {
    expect(deliveryFor(push("Start"), download, quiet, 0)._tag).toBe("None")
    expect(deliveryFor(push("Update", { stepIndex: 1 }), download, quiet, 0)._tag).toBe("None")
    expect(deliveryFor(push("Update", { stepIndex: 1 }), download, swipedAway, 0)._tag).toBe("None")
  })

  it("updates and ends one already on screen", () => {
    const showing = { ...quiet, channel: "ch" }
    expect(deliveryFor(push("Update", { stepIndex: 2 }), download, showing, 0)._tag).toBe("Update")
    expect(deliveryFor(push("End", { stepIndex: 3, endedAt: 0, tone: "done" }), download, showing, 0)._tag).toBe("End")
  })

  it("leaves playbacks alone", () => {
    const playing = push("Start", { key: "playback|p", flowId: "playback", values: { paused: false } })
    expect(deliveryFor(playing, playback, { ...quiet }, 0)._tag).toBe("Start")
  })
})

describe("ready notification", () => {
  const ready = push("End", { stepIndex: 3, endedAt: 0, tone: "done" })
  const none = { _tag: "None" } as const
  const target = { ...fresh }

  it("for a download that ended ready with no Live Activity on the iPhone: quiet, or never started", () => {
    expect(notifiesReady(ready, download, target, none)).toBe(true)
    const quiet = { ...target, quiet: true }
    expect(notifiesReady(ready, download, quiet, deliveryFor(ready, download, quiet, 0))).toBe(true)
  })

  it("not when a Live Activity started: its end goes on its channel, whenever it started", () => {
    const shown = { ...target, channel: "ch" }
    const end = deliveryFor(ready, download, shown, 0)
    expect(end).toMatchObject({ _tag: "End", channel: "ch" })
    expect(notifiesReady(ready, download, shown, end)).toBe(false)
  })

  it("not for an end that isn't ready: expired, removed, or before the last step", () => {
    expect(notifiesReady(push("End", { stepIndex: 1, endedAt: 0, tone: "stalled" }), download, target, none)).toBe(
      false
    )
    expect(notifiesReady(push("End", { stepIndex: 1, endedAt: 0, tone: "active" }), download, target, none)).toBe(false)
    expect(notifiesReady(push("Update", { stepIndex: 3, tone: "done" }), download, target, none)).toBe(false)
  })

  it("not when swiped away, or the flow isn't a download", () => {
    expect(notifiesReady(ready, download, { ...target, dismissed: { stepIndex: 1, paused: null } }, none)).toBe(false)
    const ended = push("End", { key: "playback|p", flowId: "playback", endedAt: 0, tone: "done" })
    expect(notifiesReady(ended, playback, { ...target }, none)).toBe(false)
  })
})
