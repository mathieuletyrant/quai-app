import { describe, expect, it } from "@effect/vitest"
import * as FixId from "@quai/domain/fixes/FixId.ts"

describe("fix ids", () => {
  it("reads back what it makes", () => {
    expect(FixId.parse(FixId.blocked("radarr", 41))).toEqual({ _tag: "Blocked", service: "radarr", queueId: 41 })
    expect(FixId.parse(FixId.blocked("sonarr", 7))).toEqual({ _tag: "Blocked", service: "sonarr", queueId: 7 })
    expect(FixId.parse(FixId.missingMovie(48))).toEqual({ _tag: "MissingMovie", movieId: 48 })
    expect(FixId.parse(FixId.notMonitoredMovie(51))).toEqual({ _tag: "NotMonitoredMovie", movieId: 51 })
    expect(FixId.parse(FixId.notMonitoredSeries(3))).toEqual({ _tag: "NotMonitoredSeries", seriesId: 3 })
    expect(FixId.parse(FixId.missingSeason(3, 0))).toEqual({ _tag: "MissingSeason", seriesId: 3, seasonNumber: 0 })
    expect(FixId.parse(FixId.deletion("reclaimerr", 42))).toEqual({
      _tag: "Deletion",
      service: "reclaimerr",
      deletionId: 42
    })
    // Reclaimerr's goes unnamed, as before Maintainerr was read; Maintainerr's names it.
    expect(FixId.deletion("reclaimerr", 42)).toBe("deletion-42")
    expect(FixId.deletion("maintainerr", 42)).toBe("deletion-maintainerr-42")
    expect(FixId.parse("deletion-maintainerr-42")).toEqual({ _tag: "Deletion", service: "maintainerr", deletionId: 42 })
    expect(FixId.serviceOf("deletion-maintainerr-42")).toBe("maintainerr")
    expect(FixId.parse("deletion-radarr-42")).toBeUndefined()
    // Its ids never name it: one that does isn't Quai's.
    expect(FixId.parse("deletion-reclaimerr-42")).toBeUndefined()
    expect(FixId.parse(FixId.removal("0195F0E2-7C1A-7D3E-9A10-2F5E8B3C4D01"))).toEqual({
      _tag: "Removal",
      downloadItemId: "0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d01"
    })
  })

  it("names the service to read again", () => {
    expect(
      [
        FixId.blocked("sonarr", 7),
        FixId.missingMovie(48),
        FixId.notMonitoredMovie(51),
        FixId.missingSeason(3, 2),
        FixId.notMonitoredSeries(3),
        FixId.deletion("reclaimerr", 42),
        FixId.removal("0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d01")
      ].map(FixId.serviceOf)
    )
      .toEqual(["sonarr", "radarr", "radarr", "sonarr", "sonarr", "reclaimerr", "cleanuparr"])
  })

  it("an id Quai never made names nothing", () => {
    for (
      const id of [
        "anything",
        "deletion-",
        "deletion-x",
        "blocked-lidarr-1",
        "missing-movie-1-2",
        "unmonitored-movie-",
        "unmonitored-series-x",
        "missing-season-3",
        "removal-",
        "removal-a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
        "removal-0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d01/../x"
      ]
    ) {
      expect(FixId.parse(id)).toBeUndefined()
      expect(FixId.serviceOf(id)).toBeUndefined()
    }
  })
})
