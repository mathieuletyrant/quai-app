import { describe, expect, it } from "@effect/vitest"
import { lookedUpPoster } from "@quai/domain/integrations/arr.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/qbittorrent.ts"
import type { RadarrMovie } from "@quai/domain/integrations/radarr.ts"
import type { SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import * as LibraryId from "@quai/domain/library/LibraryId.ts"
import {
  importWindowMs,
  posterLookup,
  releaseKindOf,
  seedingOnly,
  type SeedingOnlyInput,
  shownTitle,
  trackerHost
} from "@quai/domain/storage/SeedingOnly.ts"
import { libraryHolds } from "@quai/domain/upcoming/SpaceInputs.ts"

const torrent = (hash: string, name: string, overrides: Partial<FinishedTorrent> = {}): FinishedTorrent => ({
  hash,
  name,
  category: "radarr",
  progress: 1,
  ratio: 1,
  seeding_time: 3600,
  state: "stalledUP",
  size: 5e9,
  ...overrides
})

const movie = (id: number, title: string, overrides: Partial<RadarrMovie> = {}): RadarrMovie => ({
  id,
  title,
  tmdbId: id,
  hasFile: true,
  ...overrides
})

const show = (id: number, title: string): SonarrSeries => ({ id, title, tvdbId: id, statistics: { sizeOnDisk: 1e9 } })

const now = Date.parse("2026-12-07T10:00:00Z")

const aboutTime = "About Time 2013 MULTi VFF 1080p BluRay AC3 x265-Winks.mkv"

/** A library of a movie and a series, nothing grabbed: each case adds its torrents and what it changes. */
const input = (overrides: Partial<SeedingOnlyInput>): SeedingOnlyInput => {
  const movies = overrides.movies === undefined && "movies" in overrides ? undefined : overrides.movies ??
    [movie(12, "Dune : Deuxième partie", { originalTitle: "Dune: Part Two" })]
  const series = overrides.series === undefined && "series" in overrides ? undefined : overrides.series ??
    [show(3, "Severance")]
  return {
    torrents: [],
    grabs: new Map(),
    releases: [],
    largestFiles: new Map(),
    unlinkedCategory: undefined,
    now,
    ...overrides,
    movies,
    series,
    inLibrary: overrides.inLibrary ?? libraryHolds({ movies, series })
  }
}

describe("what a release is of", () => {
  it("a season or an episode is a series, a year a movie, anything else neither", () => {
    expect(releaseKindOf("Severance.S01.MULTi.1080p.WEB.H264-GRP")).toBe("series")
    expect(releaseKindOf("Tracker.2024.S04E03.MULTi.1080p")).toBe("series")
    expect(releaseKindOf("The Office Saison 2 FRENCH")).toBe("series")
    expect(releaseKindOf(aboutTime)).toBe("movie")
    expect(releaseKindOf("ubuntu-24.04.1-desktop-amd64.iso")).toBeUndefined()
    expect(releaseKindOf("")).toBeUndefined()
  })

  it("its title as the app shows it, the name itself when it doesn't say", () => {
    expect(shownTitle(aboutTime)).toBe("About Time (2013)")
    expect(shownTitle("Severance.S01.MULTi.1080p.WEB.H264-GRP")).toBe("Severance · Season 1")
    expect(shownTitle("Tracker.2024.S04E03.MULTi.1080p")).toBe("Tracker (2024) · S04E03")
    expect(shownTitle("1917.2019.MULTi.1080p")).toBe("1917 (2019)")
    expect(shownTitle("ubuntu-24.04.1-desktop-amd64.iso")).toBe("ubuntu-24.04.1-desktop-amd64.iso")
  })

  it("the tracker's host, never its passkey; none when no tracker works", () => {
    expect(trackerHost("https://tracker.c411.org/announce/0123456789abcdef")).toBe("tracker.c411.org")
    expect(trackerHost("")).toBeUndefined()
    expect(trackerHost(undefined)).toBeUndefined()
    expect(trackerHost("not a url")).toBeUndefined()
  })
})

describe("seeding only", () => {
  it("nothing to list without torrents", () => {
    expect(seedingOnly(input({}))).toEqual([])
  })

  it("a movie no title of the library is named in: one item for it and its cross-seed, by its smallest hash", () => {
    const items = seedingOnly(input({
      torrents: [
        torrent("BBB", aboutTime, { category: "cross-seed-link", tracker: "https://tracker.c411.org/announce/x" }),
        torrent("aaa", aboutTime, { category: "cross-seed-link", ratio: 0, tracker: "" })
      ]
    }))
    expect(items).toEqual([{
      id: "aaa",
      title: "About Time (2013)",
      sizeBytes: 5e9,
      why: "notInLibrary",
      torrents: [
        { hash: "bbb", name: aboutTime, category: "cross-seed-link", ratio: 1, tracker: "tracker.c411.org" },
        { hash: "aaa", name: aboutTime, category: "cross-seed-link", ratio: 0 }
      ]
    }])
  })

  it("a cross-seed under another name: one item, by the name that says what it is", () => {
    const named = torrent("b", "Love.Hard.2021.MULTI.1080p.BluRay.x264.EAC3-NoTag.mkv", { category: "cross-seed-link" })
    const renamed = [torrent("a", "Love Hard.mkv", { category: "cross-seed-link" }), named]
    expect(seedingOnly(input({ torrents: renamed })).map((item) => [item.id, item.title, item.torrents.length]))
      .toEqual([["a", "Love Hard (2021)", 2]])
    // Its other name names a title of the library: not listed.
    expect(seedingOnly(input({ movies: [movie(7, "Love Hard")], torrents: renamed }))).toEqual([])
  })

  it("a folder with an .nfo more holds the same file: one item once its files are read, its size the folder's", () => {
    const up = [
      torrent("a", "Up (2009) MULTi VF2 [1080p] BluRay x264-PopHD.mkv", { size: 2_811_140_526 }),
      torrent("b", "Up (2009) MULTi VF2 [1080p] BluRay x264-PopHD", { size: 2_813_560_401 })
    ]
    expect(seedingOnly(input({ torrents: up })).map((item) => item.torrents.length)).toEqual([1, 1])
    const read = seedingOnly(input({ torrents: up, largestFiles: new Map([[2_813_560_401, 2_811_140_526]]) }))
    expect(read.map((item) => [item.title, item.sizeBytes, item.torrents.length])).toEqual([[
      "Up (2009)",
      2_813_560_401,
      2
    ]])
  })

  it("a title the library may hold isn't listed: named in it (its original title too), or a movie file of its name or size", () => {
    const dune = "Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED"
    expect(seedingOnly(input({ torrents: [torrent("a", dune)] }))).toEqual([])
    expect(seedingOnly(input({ torrents: [torrent("a", "Severance.S01.MULTi.1080p.WEB.H264-GRP")] }))).toEqual([])
    // "The Office (US)" is named "The.Office" in its releases.
    expect(seedingOnly(input({
      series: [show(9, "The Office (US)")],
      torrents: [torrent("a", "The.Office.S01.1080p.WEB")]
    }))).toEqual([])
    // Releases drop a title's apostrophes: "Don't" is "Dont", "L'Odyssée" is "L.Odyssee" or "LOdyssee".
    const glhf = movie(30, "Good Luck, Have Fun, Don't Die")
    const supply = "Good.Luck.Have.Fun.Dont.Die.2026.READNFO.MULTi.1080p.WEB.H264-SUPPLY"
    expect(seedingOnly(input({ movies: [glhf], torrents: [torrent("a", supply)] }))).toEqual([])
    const odyssey = movie(31, "L'Odyssée")
    for (const name of ["L.Odyssee.2026.MULTi.1080p.WEB", "LOdyssee.2026.MULTi.1080p.WEB"]) {
      expect(seedingOnly(input({ movies: [odyssey], torrents: [torrent("a", name)] }))).toEqual([])
    }
    const imported = movie(20, "Il était temps", { movieFile: { relativePath: aboutTime, size: 1 } })
    expect(seedingOnly(input({ movies: [imported], torrents: [torrent("a", aboutTime)] }))).toEqual([])
    const sameSize = movie(20, "Il était temps", { movieFile: { relativePath: "Il.etait.temps.mkv", size: 5e9 } })
    expect(seedingOnly(input({ movies: [sameSize], torrents: [torrent("a", aboutTime)] }))).toEqual([])
  })

  it("grabbed for a title: listed only once the library lists it without a file, and no longer monitors it", () => {
    const grabs = new Map([["a", LibraryId.movie(12)]])
    const grabbed = [torrent("A", "Some.Release.2020.1080p")]
    expect(seedingOnly(input({ torrents: grabbed, grabs }))).toEqual([])
    // Still monitored: Radarr imports it, or downloads it again.
    const waited = [movie(12, "Dune : Deuxième partie", { hasFile: false, monitored: true })]
    expect(seedingOnly(input({ torrents: grabbed, grabs, movies: waited }))).toEqual([])
    const noFile = [movie(12, "Dune : Deuxième partie", { hasFile: false, monitored: false })]
    expect(seedingOnly(input({ torrents: grabbed, grabs, movies: noFile })).map((item) => item.why)).toEqual(["noFile"])
  })

  it("a torrent finished within the day isn't listed: its import may be on its way", () => {
    const finishedAt = (ms: number) => [torrent("a", aboutTime, { completion_on: ms / 1000 })]
    expect(seedingOnly(input({ torrents: finishedAt(now - importWindowMs + 60_000) }))).toEqual([])
    expect(seedingOnly(input({ torrents: finishedAt(now - importWindowMs) })).map((item) => item.id)).toEqual(["a"])
  })

  it("a cross-seed under another hash is its release's: listed only as that title is", () => {
    const releases = [{
      key: LibraryId.movie(12),
      name: "About.Time.2013.MULTi.VFF.1080p.BluRay.AC3.x265-Winks",
      size: 5e9
    }]
    expect(seedingOnly(input({ torrents: [torrent("a", aboutTime)], releases }))).toEqual([])
    const noFile = [movie(12, "Il était temps", { hasFile: false, monitored: false })]
    expect(seedingOnly(input({ torrents: [torrent("a", aboutTime)], releases, movies: noFile }))[0]?.why).toBe(
      "noFile"
    )
  })

  it("Cleanuparr's unlinked category, its cross-seeds with it, whatever its name says", () => {
    const andor = "Andor.S01.MULTi.1080p.WEB.H264-GRP"
    const items = seedingOnly(input({
      unlinkedCategory: "cleanuparr-unlinked",
      series: [show(4, "Andor")],
      torrents: [
        torrent("a", andor, { category: "cleanuparr-unlinked" }),
        torrent("b", andor, { category: "cross-seed-link" })
      ]
    }))
    expect(items.map((item) => [item.title, item.why, item.torrents.length])).toEqual([[
      "Andor · Season 1",
      "unlinked",
      2
    ]])
  })

  it("unsure, nothing: not a movie or series release, grabbed for two titles, or the service that would hold it not read", () => {
    expect(seedingOnly(input({ torrents: [torrent("a", "ubuntu-24.04.1-desktop-amd64.iso", { category: "" })] })))
      .toEqual([])
    const twoTitles = new Map([["a", LibraryId.movie(1)], ["b", LibraryId.movie(2)]])
    expect(seedingOnly(input({ torrents: [torrent("a", aboutTime), torrent("b", aboutTime)], grabs: twoTitles })))
      .toEqual([])
    expect(seedingOnly(input({ movies: undefined, torrents: [torrent("a", aboutTime)] }))).toEqual([])
    expect(seedingOnly(input({ series: undefined, torrents: [torrent("a", "Andor.S01.1080p")] }))).toEqual([])
  })

  it("largest first", () => {
    const items = seedingOnly(input({
      torrents: [
        torrent("a", aboutTime),
        torrent("b", "Andor.S01.MULTi.1080p.WEB.H264-GRP", { size: 2e10 }),
        torrent("c", "Past.Lives.2023.1080p", { size: 6e9 })
      ]
    }))
    expect(items.map((item) => item.title)).toEqual(["Andor · Season 1", "Past Lives (2023)", "About Time (2013)"])
  })
})

describe("a seeding-only title's poster", () => {
  const seeding = (title: string, ...names: ReadonlyArray<string>) => ({
    title,
    torrents: names.map((name, index) => ({ hash: String(index), name, ratio: 1 }))
  })

  it("looked up by the name it is shown by: a movie with its year, a series without its season", () => {
    expect(posterLookup(seeding("About Time (2013)", "About.Time.2013.1080p.mkv"))).toEqual({
      kind: "movie",
      term: "About Time",
      year: 2013
    })
    expect(posterLookup(seeding("Andor · Season 1", "Andor.S01.1080p"))).toEqual({
      kind: "series",
      term: "Andor",
      year: undefined
    })
    expect(posterLookup(seeding("Tracker (2024) · S04E03", "Tracker.2024.S04E03.1080p"))).toEqual({
      kind: "series",
      term: "Tracker",
      year: 2024
    })
    // A cross-seed renamed: the release that says what it is decides.
    expect(posterLookup(seeding("Love Hard (2021)", "Love Hard.mkv", "Love.Hard.2021.MULTi.1080p.mkv"))?.kind)
      .toBe("movie")
  })

  it("a release that says neither movie nor series: nothing looked up", () => {
    expect(posterLookup(seeding("ubuntu-24.04-desktop-amd64.iso", "ubuntu-24.04-desktop-amd64.iso"))).toBeUndefined()
  })

  it("the first title found, or the first of the year asked; none of another year, none found, none public", () => {
    const poster = (url: string) => [{ coverType: "poster", remoteUrl: url }]
    const found = [
      { title: "About Time", year: 2023, images: poster("https://image.tmdb.org/2023.jpg") },
      { title: "About Time", year: 2013, images: poster("https://image.tmdb.org/2013.jpg") }
    ]
    expect(lookedUpPoster(found, 2013)).toBe("https://image.tmdb.org/2013.jpg")
    expect(lookedUpPoster(found, undefined)).toBe("https://image.tmdb.org/2023.jpg")
    expect(lookedUpPoster(found, 1999)).toBeUndefined()
    expect(lookedUpPoster([], undefined)).toBeUndefined()
    expect(lookedUpPoster([{ title: "Up", year: 2009, images: poster("/MediaCover/1/poster.jpg") }], 2009))
      .toBeUndefined()
  })
})
