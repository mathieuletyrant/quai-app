import { describe, expect, it } from "@effect/vitest"
import { type Planned, plannedTitle } from "@quai/domain/fixes/PlannedDeletion.ts"
import { epochSeconds, type LibraryImports, seasonOfRelease } from "@quai/domain/integrations/arr.ts"
import type { SeedCleanup } from "@quai/domain/integrations/DownloadCleaner.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { RadarrMovies } from "@quai/domain/integrations/radarr.ts"
import { type Candidate, CandidatePage, plannedOf } from "@quai/domain/integrations/reclaimerr.ts"
import { SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import {
  grabKey,
  libraryHolds,
  releasesOf,
  spaceInputs,
  type SpaceReads,
  titlesByHash
} from "@quai/domain/upcoming/SpaceInputs.ts"
import { grabsSince, maxGrabLookbackMs } from "@quai/domain/upcoming/Upcoming.ts"
import { Schema } from "effect"
import { fixture } from "../fixtures.ts"

const now = Date.parse("2026-11-24T21:00:00Z")
const day = 24 * 3600_000
const candidates = () => Schema.decodeUnknownSync(CandidatePage)(fixture("real/reclaimerr/candidates.json")).items
const runner = () => candidates().find((candidate) => candidate.title === "Runner")!
const radarrMovie = (overrides: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(RadarrMovies)([{
    id: 55,
    title: "Runner",
    year: 2026,
    tmdbId: 1377237,
    hasFile: true,
    sizeOnDisk: 7268360548,
    ...overrides
  }])
const finished: FinishedTorrent = {
  hash: "AAA",
  name: "Runner.2026.1080p",
  category: "radarr",
  progress: 1,
  ratio: 0.5,
  seeding_time: 0,
  private: true,
  state: "uploading",
  size: 7e9
}

describe("where a release's files are in the library", () => {
  it("a season when the release names one, the whole series for a pack or none", () => {
    expect(seasonOfRelease("Notre.Maison.2022.S01.INTEGRALE.VFF.1080p")).toBe(1)
    expect(seasonOfRelease("Phony.S01E07.VOSTFR.1080p")).toBe(1)
    expect(seasonOfRelease("Show.S02E05E06.1080p")).toBe(2)
    expect(seasonOfRelease("Show.S01-S03.1080p")).toBeUndefined()
    expect(seasonOfRelease("Show.S01-03.1080p")).toBeUndefined()
    expect(seasonOfRelease("Show.S01.S02.1080p")).toBeUndefined()
    expect(seasonOfRelease("Dune.Part.Two.2024.1080p")).toBeUndefined()
    expect(grabKey({ seriesId: 233, sourceTitle: "Notre.Maison.2022.S01.INTEGRALE" })).toBe("series:233:s1")
    expect(grabKey({ seriesId: 5, sourceTitle: "Show.S01-S03" })).toBe("series:5")
    expect(grabKey({ movieId: 304 })).toBe("movie:304")
  })

  it("each release grabbed, with its title and the size its indexer listed", () => {
    expect(releasesOf({
      radarr: [{
        movieId: 270,
        date: "x",
        sourceTitle: "La.Liste.De.Schindler.1993",
        data: { size: "41101114996" }
      }],
      sonarr: [
        { episodeId: 1, seriesId: 123, date: "x", sourceTitle: "Vampire.Diaries.2009.S07.1080p", data: {} },
        { episodeId: 2, seriesId: 123, date: "x", sourceTitle: "Vampire.Diaries.S08", data: { size: "n/a" } },
        // No name or no title: nothing to match a cross-seed to.
        { episodeId: 3, seriesId: 123, date: "x" },
        { episodeId: 4, date: "x", sourceTitle: "Lost.S01" }
      ]
    })).toEqual([
      { key: "movie:270", name: "La.Liste.De.Schindler.1993", size: 41101114996 },
      { key: "series:123:s7", name: "Vampire.Diaries.2009.S07.1080p", size: undefined },
      { key: "series:123:s8", name: "Vampire.Diaries.S08", size: undefined }
    ])
    expect(releasesOf({ radarr: null, sonarr: undefined })).toEqual([])
  })
})

/** An episode's file imported: from a torrent, or by hand (null). */
const episodeImport = (
  hash: string | null,
  fileId: number,
  [season, episode]: readonly [number, number],
  date = "2026-11-02T00:00:00Z"
): LibraryImports[number] => ({
  eventType: "downloadFolderImported",
  seriesId: 5,
  episodeId: season * 100 + episode,
  episode: { seasonNumber: season },
  date,
  downloadId: hash,
  data: { fileId: String(fileId) }
})

/** The titles of the one torrent "AAA", grabbed for series 5 by that release name. */
const tied = (release: string | undefined, sonarr: LibraryImports, radarr: LibraryImports = []) => {
  const { maybe, titles } = titlesByHash({
    grabs: {
      radarr: [],
      sonarr: release === undefined ? [] : [{
        episodeId: 101,
        seriesId: 5,
        date: "2026-11-01T00:00:00Z",
        downloadId: "AAA",
        sourceTitle: release
      }]
    },
    imports: { radarr, sonarr }
  })
  return { title: titles.get("aaa"), maybe: maybe?.get("aaa") }
}

describe("the title a torrent is tied to", () => {
  it("the season its files were imported as, with or without a grab, whatever the hash's case", () => {
    expect(tied("Show.S01.1080p", [episodeImport("AAA", 1, [1, 1])])).toEqual({ title: "series:5:s1" })
    expect(tied(undefined, [episodeImport("aaa", 1, [1, 1])])).toEqual({ title: "series:5:s1" })
  })

  it("retied only when imported as another title than the one grabbed: a pack's season isn't", () => {
    const retied = (sourceTitle: string) => [
      ...titlesByHash({
        grabs: { radarr: [], sonarr: [{ episodeId: 101, seriesId: 5, date: "x", downloadId: "AAA", sourceTitle }] },
        imports: { radarr: [], sonarr: [episodeImport("AAA", 1, [2, 1])] }
      }).retied ?? []
    ]
    expect(retied("Show.S01")).toEqual(["aaa"])
    expect(retied("Show.S02")).toEqual([])
    expect(retied("Show.INTEGRALE")).toEqual([])
  })

  it("the season imported, not the one its name says", () => {
    expect(tied("Show.S01.1080p", [episodeImport("AAA", 1, [2, 1])])).toEqual({ title: "series:5:s2" })
  })

  it("a pack: the whole series, even with one season imported or left of it", () => {
    expect(tied("Show.S01-S02", [episodeImport("AAA", 1, [1, 1]), episodeImport("AAA", 2, [2, 1])]))
      .toEqual({ title: "series:5" })
    expect(tied("Show.INTEGRALE", [episodeImport("AAA", 1, [1, 1])])).toEqual({ title: "series:5" })
    const replaced = episodeImport("BBB", 3, [2, 1], "2026-11-09T00:00:00Z")
    expect(tied("Show.S01", [episodeImport("AAA", 1, [1, 1]), episodeImport("AAA", 2, [2, 1]), replaced]))
      .toEqual({ title: "series:5" })
  })

  it("every file replaced since, by another torrent or by hand: not surely, whatever the history's order", () => {
    const first = episodeImport("AAA", 1, [1, 1])
    for (const from of ["BBB", null]) {
      const then = episodeImport(from, 2, [1, 1], "2026-11-09T00:00:00Z")
      expect(tied("Show.S01", [first, then])).toEqual({ maybe: ["series:5:s1"] })
      expect(tied("Show.S01", [then, first])).toEqual({ maybe: ["series:5:s1"] })
    }
  })

  it("one of its files replaced since: still the season's", () => {
    const imports = [episodeImport("AAA", 1, [1, 1]), episodeImport("AAA", 2, [1, 2])]
    expect(tied("Show.S01", [...imports, episodeImport("BBB", 3, [1, 2], "2026-11-09T00:00:00Z")]))
      .toEqual({ title: "series:5:s1" })
  })

  it("grabbed and never imported, or imported as two series: not surely", () => {
    expect(tied("Show.S01", [])).toEqual({ maybe: ["series:5:s1"] })
    expect(tied("Show.S01", [episodeImport("AAA", 1, [1, 1]), { ...episodeImport("AAA", 2, [1, 9]), seriesId: 6 }]))
      .toEqual({ maybe: ["series:5:s1", "series:6:s1"] })
  })

  it("an import that names no season is the series'; another event, or no file named, is no import", () => {
    expect(tied(undefined, [{ ...episodeImport("AAA", 1, [1, 1]), episode: null }])).toEqual({ title: "series:5" })
    expect(tied(undefined, [{ ...episodeImport("AAA", 1, [1, 1]), eventType: "grabbed" }])).toEqual({})
    expect(tied(undefined, [{ ...episodeImport("AAA", 1, [1, 1]), data: null }])).toEqual({})
  })

  it("a file's id is its service's own: Radarr's and Sonarr's of one number are two files", () => {
    const movie = { movieId: 55, date: "2026-11-09T00:00:00Z", downloadId: "BBB", data: { fileId: "1" } }
    expect(tied("Show.S01", [episodeImport("AAA", 1, [1, 1])], [movie])).toEqual({ title: "series:5:s1" })
  })
})

describe("whether the library still holds a title", () => {
  const holds = libraryHolds({
    movies: radarrMovie().concat(radarrMovie({ id: 56, hasFile: false })),
    series: Schema.decodeUnknownSync(SonarrSeries)([{ id: 5, title: "Lost", tvdbId: 1, statistics: { sizeOnDisk: 0 } }])
  })

  it("is gone only when listed with no file: one not listed may have been removed without its files", () => {
    expect(holds("movie:55")).toBe(true)
    expect(holds("movie:56")).toBe(false)
    expect(holds("movie:999")).toBe(true)
    expect(holds("series:5:s1")).toBe(false)
    expect(holds("series:999")).toBe(true)
    expect(libraryHolds({ movies: undefined, series: null })("movie:56")).toBe(true)
  })
})

/** A candidate as the planned deletion it would be, whatever its state. */
const planned = (candidate: Candidate): Planned =>
  plannedOf(candidate, {
    deletesAt: epochSeconds(candidate.auto_delete_eligible_at) ?? 0,
    exact: true,
    operation: candidate.delete_operation === "move" ? "move" : "delete"
  })

describe("the title a Reclaimerr deletion takes", () => {
  it("a movie version is the Radarr movie only when it weighs the same", () => {
    expect(plannedTitle(planned(runner()), { movies: radarrMovie() })?.deletedWhole).toBe("movie:55")
    expect(plannedTitle(planned(runner()), { movies: radarrMovie({ sizeOnDisk: 2 * 7268360548 }) })?.deletedWhole)
      .toBeUndefined()
    expect(
      plannedTitle(planned({ ...runner(), scope: "movie" }), { movies: radarrMovie({ sizeOnDisk: 1 }) })?.deletedWhole
    )
      .toBe("movie:55")
    expect(plannedTitle(planned({ ...runner(), delete_operation: "move" }), { movies: radarrMovie() })?.deletedWhole)
      .toBeUndefined()
    expect(plannedTitle(planned(runner()), {})?.deletedWhole).toBeUndefined()
  })

  it("a season, or the whole series; an episode is only part of it", () => {
    const vampire = candidates().find((candidate) => candidate.media_type === "series")!
    const series = Schema.decodeUnknownSync(SonarrSeries)([{
      id: 12,
      title: "Vampire Diaries",
      tvdbId: 1,
      tmdbId: vampire.tmdb_id
    }])
    expect(plannedTitle(planned(vampire), { series })?.deletedWhole).toBe(`series:12:s${vampire.season_number}`)
    expect(plannedTitle(planned({ ...vampire, scope: "series" }), { series })?.deletedWhole).toBe("series:12")
    expect(plannedTitle(planned({ ...vampire, scope: "episode" }), { series })?.deletedWhole).toBeUndefined()
  })
})

describe("space back's input", () => {
  const reads = (overrides: Partial<SpaceReads> = {}): SpaceReads => ({
    now,
    planned: [planned(runner())],
    movies: radarrMovie(),
    series: null,
    grabs: { radarr: [{ movieId: 55, date: "2026-11-01T00:00:00Z", downloadId: "AAA" }], sonarr: null },
    imports: {
      radarr: [{ movieId: 55, date: "2026-11-01T01:00:00Z", downloadId: "AAA", data: { fileId: "900" } }],
      sonarr: null
    },
    hardlinks: { movie: true, series: undefined },
    torrents: [finished],
    cleanups: [],
    unlinkedCategory: undefined,
    ...overrides
  })

  it("deletions at their date (now when past), torrents with the cleaner's plan", () => {
    const cleanup = { torrent: finished, at: now + day, timing: "at", freesFiles: true } as unknown as SeedCleanup
    const input = spaceInputs(reads({ cleanups: [cleanup] }))
    expect(input.deletions).toEqual([{
      id: "deletion-9",
      title: "Runner",
      key: "movie:55",
      at: Date.parse("2026-11-30T10:00:05Z"),
      sizeBytes: 7268360548
    }])
    expect(input.torrents).toEqual([{
      hash: "AAA",
      name: "Runner.2026.1080p",
      size: 7e9,
      category: "radarr",
      cleanup: { at: now + day, timing: "at", freesFiles: true }
    }])
    expect([...input.titles]).toEqual([["aaa", "movie:55"]])
  })

  it("a torrent two instances have is one, gone with the last of its cleanups, and never while one has none", () => {
    const cleanup = { torrent: finished, at: now + day, timing: "at", freesFiles: true } as unknown as SeedCleanup
    const later = { ...cleanup, at: now + 2 * day }
    const held = [finished, { ...finished, hash: "aaa" }]
    const inTwo = (cleanups: SpaceReads["cleanups"]) =>
      spaceInputs(reads({ torrents: held, cleanups })).torrents?.map((one) => one.cleanup?.at)
    expect(inTwo([later, cleanup])).toEqual([later.at])
    expect(inTwo([cleanup])).toEqual([undefined])
  })

  it("no qBittorrent reached: no torrent holds anything; reached but silent, or the history silent: nothing is sure", () => {
    expect(spaceInputs(reads({ torrents: null })).torrents).toEqual([])
    expect(spaceInputs(reads({ torrents: undefined })).torrents).toBeUndefined()
    expect(spaceInputs(reads({ grabs: { radarr: undefined, sonarr: [] } })).torrents).toBeUndefined()
    expect(spaceInputs(reads({ grabs: { radarr: [], sonarr: undefined } })).torrents).toBeUndefined()
    expect(spaceInputs(reads({ imports: { radarr: undefined, sonarr: [] } })).torrents).toBeUndefined()
    expect(spaceInputs(reads({ imports: { radarr: [], sonarr: undefined } })).torrents).toBeUndefined()
  })

  it("reads the grabs from a day before the oldest torrent, at most 400 days back", () => {
    expect(grabsSince([now / 1000 - 10 * 86400], now)).toBe(now - 11 * day)
    expect(grabsSince([], now)).toBe(now - day)
    expect(grabsSince([0], now)).toBe(now - maxGrabLookbackMs)
  })
})
