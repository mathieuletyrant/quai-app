import type { TrackerSetup } from "@quai/api"
import { describe, expect, it } from "vitest"
import { keyPlaceholder, trackerActionLabel, trackersSubtitle, trackerState, trackerSubtitle } from "./trackers.ts"

const followed: TrackerSetup = { name: "The Old School (API)", tracker: "theoldschool", enabled: true, followed: true }
const unfollowed: TrackerSetup = { name: "C411", tracker: "c411", enabled: false, followed: false }

describe("the Trackers page's subtitle", () => {
  it("counts the trackers followed", () => {
    expect(trackersSubtitle({ prowlarr: true, trackers: [followed, unfollowed, { ...followed, name: "Other" }] }))
      .toBe("2 followed · ratios read every hour")
  })

  it("says none followed, and what the page is for before Quai Home answered", () => {
    expect(trackersSubtitle({ prowlarr: true, trackers: [] })).toBe("0 followed · ratios read every hour")
    expect(trackersSubtitle(null)).toBe("Each tracker's ratio, read with your account's key")
  })
})

describe("a tracker's subtitle", () => {
  it("says whether its indexer is enabled in Prowlarr", () => {
    expect(trackerSubtitle(followed)).toBe("Prowlarr indexer · enabled")
    expect(trackerSubtitle(unfollowed)).toBe("Prowlarr indexer · disabled")
  })

  it("says when its indexer left Prowlarr", () => {
    const { enabled: _, ...gone } = followed
    expect(trackerSubtitle(gone)).toBe("Not in Prowlarr any more")
  })

  it("says when Quai can't read the tracker yet", () => {
    const { tracker: _, ...unknown } = unfollowed
    expect(trackerSubtitle(unknown)).toBe("Prowlarr indexer · disabled · Quai can't read this tracker yet")
  })
})

describe("a tracker's state", () => {
  it("is Not followed without a key, whatever a check said", () => {
    expect(trackerState(unfollowed, null, null)).toEqual({ tone: "neutral", label: "Not followed" })
    expect(trackerState(unfollowed, { outcome: "ok", message: "Ratio 2.41" }, null).label).toBe("Not followed")
  })

  it("is Checking… until the check answers", () => {
    expect(trackerState(followed, null, null)).toEqual({ tone: "neutral", label: "Checking…" })
  })

  it("shows the ratio when the key was read", () => {
    expect(trackerState(followed, { outcome: "ok", message: "Ratio 2.41", ratio: 2.41 }, null))
      .toEqual({ tone: "ok", label: "Ratio 2.41" })
  })

  it("says what went wrong, with the whole message on hover", () => {
    const refused = { outcome: "refused", message: "C411 refused the key (HTTP 403)" } as const
    expect(trackerState(followed, refused, null))
      .toEqual({ tone: "danger", label: "Key refused", hint: "C411 refused the key (HTTP 403)" })
    expect(trackerState(followed, { outcome: "unreachable", message: "Timed out" }, null))
      .toEqual({ tone: "danger", label: "Unreachable", hint: "Timed out" })
    expect(trackerState(followed, { outcome: "failed", message: "HTTP 500" }, null))
      .toEqual({ tone: "warn", label: "Error", hint: "HTTP 500" })
  })

  it("says the check itself failed, and a check that answered wins over it", () => {
    expect(trackerState(followed, null, "Bad request")).toEqual({ tone: "danger", label: "Error", hint: "Bad request" })
    expect(trackerState(followed, { outcome: "ok", message: "Ratio 1.02" }, "Bad request").label).toBe("Ratio 1.02")
  })
})

describe("a tracker's action and key field", () => {
  it("follows, edits or closes", () => {
    expect(trackerActionLabel(unfollowed, false)).toBe("Follow")
    expect(trackerActionLabel(followed, false)).toBe("Edit")
    expect(trackerActionLabel(followed, true)).toBe("Close")
    expect(trackerActionLabel(unfollowed, true)).toBe("Close")
  })

  it("only replaces a saved key", () => {
    expect(keyPlaceholder(followed)).toBe("Saved · type a new one to replace it")
    expect(keyPlaceholder(unfollowed)).toBe("Paste it here")
  })
})
