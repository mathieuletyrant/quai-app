import { describe, expect, it } from "@effect/vitest"
import type { Detected } from "@quai/domain/fixes/Detected.ts"
import {
  DownloadCleanerSettings,
  type SeedCleanup,
  type SeedingTorrent
} from "@quai/domain/integrations/DownloadCleaner.ts"
import type { DayRelease } from "@quai/domain/releases/ReleaseDays.ts"
import {
  episodeRange,
  mondayOf,
  plannedDeletionItems,
  releaseItems,
  seedItems,
  stuckRemovalItems
} from "@quai/domain/upcoming/Rows.ts"
import { Schema } from "effect"
import { fixture } from "../fixtures.ts"

const paris = "Europe/Paris"
const day = 24 * 3600_000
const now = Date.parse("2026-11-25T10:00:00Z")
const rule = () =>
  Schema.decodeUnknownSync(DownloadCleanerSettings)(fixture("cleanuparr/download-cleaner.json")).clients[0]!
    .seedingRules[1]!

describe("release rows", () => {
  it("says a run of episodes as one range", () => {
    expect(episodeRange(["S01E08", "S01E07"])).toBe("S01E07–E08")
    expect(episodeRange(["S01E07"])).toBe("S01E07")
    expect(episodeRange(["S02E01", "S01E10"])).toBe("S01E10–S02E01")
    expect(episodeRange([])).toBeUndefined()
  })

  it("keeps what has no file yet: a series' episodes of one day are one row, a movie is a day", () => {
    const episode = (
      id: number,
      code: string,
      airsAt: number,
      status: DayRelease["status"] = "missing"
    ): DayRelease => ({
      id: `episode:${id}`,
      kind: "episode",
      libraryId: "series:5",
      title: "Severance",
      episode: code,
      airsAt,
      status
    })
    const items = releaseItems([
      { day: "2026-11-26", release: episode(1, "S02E08", 1795600000) },
      // An hour later the same day: still one row, at the first one's time.
      { day: "2026-11-26", release: episode(2, "S02E07", 1795603600) },
      { day: "2026-11-25", release: episode(3, "S02E06", 1795500000, "available") },
      {
        day: "2026-11-27",
        release: { id: "movie:9", kind: "movie", libraryId: "movie:9", title: "Dune", status: "grabbed" }
      }
    ], paris)
    expect(items).toEqual([
      {
        id: "release-episode-1",
        kind: "releaseDay",
        service: "sonarr",
        title: "Severance",
        episode: "S02E07–E08",
        libraryId: "series:5",
        at: 1795600000,
        timed: true,
        earliest: false
      },
      {
        id: "release-movie-9",
        kind: "releaseDay",
        service: "radarr",
        title: "Dune",
        libraryId: "movie:9",
        at: Date.parse("2026-11-26T23:00:00Z") / 1000,
        timed: false,
        earliest: false
      }
    ])
  })
})

describe("deletion and removal rows", () => {
  const deletion = (deletesAt: number, exact = true): Detected => ({
    fix: {
      id: "deletion-9",
      kind: "plannedDeletion",
      service: "reclaimerr",
      title: "Runner",
      posterUrl: "https://image.tmdb.org/t/p/original/runner.jpg",
      reason: "Old and unwatched",
      actions: ["keep", "letGo"],
      deletion: { deletesAt, exact, operation: "delete" }
    },
    target: { kind: "deletion", service: "reclaimerr", deletionId: 9, libraryId: "movie:12" }
  })
  const listed = new Set(["deletion-9", "removal-1"])

  it("a deletion is the run of Reclaimerr's deletion task, with the space it gives back when known; a past one goes now", () => {
    expect(plannedDeletionItems([deletion(now / 1000 + day / 1000)], now, new Map([["deletion-9", 7e9]]), listed))
      .toEqual([{
        id: "deletion-9",
        kind: "plannedDeletion",
        service: "reclaimerr",
        title: "Runner",
        posterUrl: "https://image.tmdb.org/t/p/original/runner.jpg",
        at: now / 1000 + day / 1000,
        timed: true,
        earliest: false,
        freesBytes: 7e9,
        libraryId: "movie:12",
        fixId: "deletion-9"
      }])
    expect(plannedDeletionItems([deletion(now / 1000 - 60)], now, new Map(), listed)[0]).toMatchObject({
      at: now / 1000
    })
    // Its deletion task's schedule unknown: the day its delay ends, at the earliest.
    expect(plannedDeletionItems([deletion(now / 1000 + day / 1000, false)], now, new Map(), listed)[0]).toMatchObject({
      timed: false,
      earliest: true
    })
    expect(plannedDeletionItems([deletion(now / 1000)], now, new Map(), listed)[0]?.freesBytes).toBeUndefined()
  })

  it("a row opens its title when found, and its To fix card only while To fix lists it", () => {
    // Let go, or of a kind the home doesn't watch: it happens all the same, To fix doesn't show it.
    const notListed = plannedDeletionItems([deletion(now / 1000 + day / 1000)], now, new Map(), new Set())[0]
    expect(notListed?.libraryId).toBe("movie:12")
    expect(notListed?.fixId).toBeUndefined()
    // Not found in Radarr or Sonarr: no title to open.
    const unknown = {
      ...deletion(now / 1000),
      target: { kind: "deletion" as const, service: "reclaimerr" as const, deletionId: 9 }
    }
    expect(plannedDeletionItems([unknown], now, new Map(), listed)[0]).not.toHaveProperty("libraryId")
    expect(stuckRemovalItems([removal(now / 1000)], now, new Set())[0]).toMatchObject({ libraryId: "series:4" })
    expect(stuckRemovalItems([removal(now / 1000)], now, new Set())[0]).not.toHaveProperty("fixId")
  })

  const removal = (removesAt: number | undefined): Detected => ({
    fix: {
      id: "removal-1",
      kind: "stuckRemoval",
      service: "cleanuparr",
      title: "Lost",
      reason: "Stalled, no progress",
      actions: ["letGo"],
      removal: {
        release: "Lost.S01",
        reason: "stalled",
        strikes: 2,
        maxStrikes: 3,
        ...(removesAt === undefined ? {} : { removesAt })
      }
    },
    target: { kind: "removal", downloadItemId: "1", downloadId: "abc", libraryId: "series:4" }
  })

  it("a stuck removal is at the earliest; one whose run is past goes at the next, soon: now, with no time", () => {
    expect(stuckRemovalItems([removal(now / 1000 + 600)], now, listed)[0]).toMatchObject({
      at: now / 1000 + 600,
      timed: true,
      earliest: true,
      fixId: "removal-1"
    })
    expect(stuckRemovalItems([removal(now / 1000 - 600)], now, listed)[0]).toMatchObject({
      at: now / 1000,
      timed: false
    })
    expect(stuckRemovalItems([removal(undefined)], now, listed)[0]).toMatchObject({ at: now / 1000, timed: false })
  })
})

describe("seed cleanup rows", () => {
  const torrent = (hash: string): SeedingTorrent => ({
    hash,
    name: hash,
    category: "tv-sonarr",
    progress: 1,
    ratio: 0,
    seeding_time: 0,
    private: true,
    state: "uploading"
  })
  const cleanup = (hash: string, at: number | undefined, overrides: Partial<SeedCleanup> = {}): SeedCleanup => ({
    torrent: torrent(hash),
    rule: rule(),
    at,
    timing: "at",
    atOnce: false,
    freesFiles: true,
    ...overrides
  })

  it("groups them by the home's week, those taken at once left out, the undated last", () => {
    const monday = Date.parse("2026-11-30T09:00:00Z")
    const items = seedItems(
      [
        cleanup("a", monday),
        cleanup("b", monday + 3 * day),
        cleanup("c", monday, { atOnce: true }),
        cleanup("d", undefined)
      ],
      paris,
      new Map([["b", 3e9]])
    )
    expect(items).toEqual([
      {
        id: "seed-2026-11-30",
        kind: "seedCleanup",
        service: "cleanuparr",
        title: "2 torrents",
        at: monday / 1000,
        until: (monday + 3 * day) / 1000,
        timed: false,
        earliest: false,
        count: 2,
        freesBytes: 3e9
      },
      {
        id: "seed-ratio",
        kind: "seedCleanup",
        service: "cleanuparr",
        title: "1 torrent",
        timed: false,
        earliest: false,
        count: 1
      }
    ])
  })

  it("a torrent two instances have gives its space back once, with the last of them", () => {
    const monday = Date.parse("2026-11-30T09:00:00Z")
    const freed = (cleanups: Parameters<typeof seedItems>[0]) =>
      seedItems(cleanups, paris, new Map([["a", 3e9]])).map((item) => [item.id, item.freesBytes])
    expect(freed([cleanup("a", monday), cleanup("A", monday + 7 * day)])).toEqual([
      ["seed-2026-11-30", undefined],
      ["seed-2026-12-07", 3e9]
    ])
    expect(freed([cleanup("a", monday), cleanup("a", monday)])).toEqual([["seed-2026-11-30", 3e9]])
  })

  it("a week is at the earliest when one of its torrents may go later", () => {
    const monday = Date.parse("2026-11-30T09:00:00Z")
    expect(seedItems([cleanup("a", monday), cleanup("b", monday, { timing: "from" })], paris, new Map())[0]?.earliest)
      .toBe(true)
  })

  it("weeks start on Monday", () => {
    expect(mondayOf("2026-12-03")).toBe("2026-11-30")
    expect(mondayOf("2026-11-30")).toBe("2026-11-30")
    expect(mondayOf("2026-12-06")).toBe("2026-11-30")
  })
})
