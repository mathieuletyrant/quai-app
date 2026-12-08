import { describe, expect, it } from "@effect/vitest"
import type { SeedingOnly } from "@quai/api"
import { carryOverSeedingOnly } from "@quai/domain/storage/FreeUpSpace.ts"

const listed: SeedingOnly = {
  items: [{ id: "a", title: "Up (2009)", sizeBytes: 10, torrents: [] } as never],
  sizeBytes: 10,
  unavailable: []
}
const unsure = (service: "radarr" | "qbittorrent"): SeedingOnly => ({ items: [], sizeBytes: 0, unavailable: [service] })

describe("Free up space, worked out", () => {
  it("a service that didn't answer: the titles before, since the first check it missed", () => {
    const first = carryOverSeedingOnly(
      { list: listed, reached: true },
      { list: unsure("radarr"), reached: true },
      600_000
    )
    expect(first.list).toEqual({
      ...listed,
      unavailable: ["radarr"],
      unavailableSince: [{ service: "radarr", since: 600 }]
    })
    const second = carryOverSeedingOnly(first, { list: unsure("radarr"), reached: true }, 1_500_000)
    expect(second.list.unavailableSince).toEqual([{ service: "radarr", since: 600 }])
    // Answering again: what it lists now, nothing kept.
    expect(carryOverSeedingOnly(second, { list: listed, reached: true }, 2_400_000)).toEqual({
      list: listed,
      reached: true
    })
  })

  it("qBittorrent no longer reached: nothing kept", () => {
    const none: SeedingOnly = { items: [], sizeBytes: 0, unavailable: [] }
    expect(carryOverSeedingOnly({ list: listed, reached: true }, { list: none, reached: false }, 600_000))
      .toEqual({ list: none, reached: false })
  })
})
