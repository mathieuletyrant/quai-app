import { describe, expect, it } from "@effect/vitest"
import type { Fix, FixService } from "@quai/api"
import type { Detected } from "@quai/domain/fixes/Detected.ts"
import type { Planned } from "@quai/domain/fixes/PlannedDeletion.ts"
import { carryOver, type Detection, unavailableSince } from "@quai/domain/fixes/WorkedOut.ts"

const found = (id: string, service: FixService, kind: Fix["kind"] = "importBlocked"): Detected => ({
  fix: { id, kind, service, title: id, reason: "", actions: [] },
  target: { kind: "movie", movieId: 1 } as unknown as Detected["target"]
})

const planned = { service: "reclaimerr", id: 7, deletesAt: 20 } as unknown as Planned
const collected = { service: "maintainerr", id: 7, deletesAt: 10 } as unknown as Planned

const reading = (detection: Partial<Detection>): Detection => ({
  detected: [],
  planned: [],
  read: [],
  unavailable: [],
  ...detection
})

const ids = (detection: Pick<Detection, "detected">) => detection.detected.map((entry) => entry.fix.id)

describe("a working out after the last", () => {
  const first = carryOver(
    undefined,
    reading({
      detected: [found("r1", "radarr"), found("s1", "sonarr"), found("d1", "reclaimerr", "plannedDeletion")],
      planned: [planned],
      read: ["radarr", "sonarr", "reclaimerr"]
    }),
    1_000
  )

  it("the first: what was read, nobody silent", () => {
    expect(ids(first)).toEqual(["r1", "s1", "d1"])
    expect(first.since).toEqual([])
    expect(first.startedAt).toBe(1_000)
  })

  it("a service that didn't answer keeps what it gave last, in the list's order, since its first miss", () => {
    const silent = carryOver(first, reading({ detected: [found("r2", "radarr")], unavailable: ["sonarr"] }), 2_000)
    expect(ids(silent)).toEqual(["r2", "s1"])
    expect(silent.since).toEqual([{ service: "sonarr", at: 2_000 }])
    const still = carryOver(silent, reading({ unavailable: ["sonarr"] }), 3_000)
    expect(ids(still)).toEqual(["s1"])
    expect(unavailableSince(still)).toEqual([{ service: "sonarr", since: 2 }])
  })

  it("Reclaimerr silent keeps its planned deletions too, for Upcoming", () => {
    const silent = carryOver(first, reading({ unavailable: ["reclaimerr"] }), 2_000)
    expect(ids(silent)).toEqual(["d1"])
    expect(silent.planned).toEqual([planned])
  })

  it("each service that plans deletions keeps its own while silent, beside what the other says now", () => {
    const both = carryOver(
      undefined,
      reading({ planned: [collected, planned], read: ["reclaimerr", "maintainerr"] }),
      1_000
    )
    // Maintainerr silent: its planned deletion stays, soonest first, with Reclaimerr's as read now.
    const silent = carryOver(both, reading({ planned: [planned], unavailable: ["maintainerr"] }), 2_000)
    expect(silent.planned).toEqual([collected, planned])
    // Back, and with nothing planned anymore: nothing of before is kept.
    expect(carryOver(silent, reading({ planned: [planned] }), 3_000).planned).toEqual([planned])
    // No longer reached at all: it isn't silent, what it gave goes.
    expect(carryOver(both, reading({}), 2_000).planned).toEqual([])
  })

  it("back, a service says again what is there: nothing it gave before is kept", () => {
    const silent = carryOver(first, reading({ unavailable: ["sonarr"] }), 2_000)
    const back = carryOver(silent, reading({ read: ["sonarr"] }), 3_000)
    expect(ids(back)).toEqual([])
    expect(back.since).toEqual([])
  })

  it("a service no longer reached isn't read: what it gave goes", () => {
    expect(ids(carryOver(first, reading({ read: ["radarr"], detected: [found("r1", "radarr")] }), 2_000))).toEqual([
      "r1"
    ])
  })

  it("silent from the start: nothing to keep, silent since then", () => {
    const silent = carryOver(undefined, reading({ unavailable: ["radarr"] }), 5_000)
    expect(ids(silent)).toEqual([])
    expect(silent.since).toEqual([{ service: "radarr", at: 5_000 }])
  })
})
