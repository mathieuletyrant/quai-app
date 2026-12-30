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
      { list: listed, clients: ["qbittorrent"] },
      { list: unsure("radarr"), clients: ["qbittorrent"] },
      { startedAt: 600_000, why: "check" }
    )
    expect(first.list).toEqual({
      ...listed,
      unavailable: ["radarr"],
      unavailableSince: [{ service: "radarr", since: 600 }]
    })
    const second = carryOverSeedingOnly(first, { list: unsure("radarr"), clients: ["qbittorrent"] }, {
      startedAt: 1_500_000,
      why: "check"
    })
    expect(second.list.unavailableSince).toEqual([{ service: "radarr", since: 600 }])
    // Answering again: what it lists now, nothing kept.
    expect(
      carryOverSeedingOnly(second, { list: listed, clients: ["qbittorrent"] }, { startedAt: 2_400_000, why: "check" })
    )
      .toEqual({
        list: listed,
        clients: ["qbittorrent"]
      })
  })

  it("after a removal: no title kept, the one removed may be among them", () => {
    const after = carryOverSeedingOnly(
      { list: listed, clients: ["qbittorrent"] },
      { list: unsure("radarr"), clients: ["qbittorrent"] },
      { startedAt: 600_000, why: "change" }
    )
    expect(after.list).toEqual({ ...unsure("radarr"), unavailableSince: [{ service: "radarr", since: 600 }] })
  })

  it("qBittorrent no longer reached: nothing kept", () => {
    const none: SeedingOnly = { items: [], sizeBytes: 0, unavailable: [] }
    expect(
      carryOverSeedingOnly({ list: listed, clients: ["qbittorrent"] }, { list: none, clients: [] }, {
        startedAt: 600_000,
        why: "check"
      })
    )
      .toEqual({ list: none, clients: [] })
  })
})
