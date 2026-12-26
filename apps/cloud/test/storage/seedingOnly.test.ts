import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import type { DiskFile } from "@quai/domain/home/HomeLink.ts"
import { lookedUpPoster } from "@quai/domain/integrations/arr.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { onDiskOf, type SeededFile } from "@quai/domain/storage/Copies.ts"
import {
  importWindowMs,
  posterLookup,
  releaseKindOf,
  seedingOnly,
  type SeedingOnlyInput,
  shownTitle,
  trackerHost
} from "@quai/domain/storage/SeedingOnly.ts"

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

const now = Date.parse("2026-12-07T10:00:00Z")

const aboutTime = "About Time 2013 MULTi VFF 1080p BluRay AC3 x265-Winks.mkv"

/** A file on the disk: its inode, its links, and the path a torrent has for it. */
const file = (id: string, links: number, realPath = `/downloads/${id}-${links}`): DiskFile => ({ id, links, realPath })

/** Torrents and their files, by hash; nothing queued. */
const input = (
  torrents: ReadonlyArray<FinishedTorrent>,
  files: Readonly<Record<string, ReadonlyArray<SeededFile>>>,
  overrides: Partial<SeedingOnlyInput> = {}
): SeedingOnlyInput => ({
  copies: onDiskOf({ torrents, files: new Map(Object.entries(files)) }).copies(),
  queued: new Set(),
  now,
  ...overrides
})

const listed = (from: SeedingOnlyInput) =>
  seedingOnly(from).map((item) => [item.id, item.torrents.map((torrent) => torrent.hash)])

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
    expect(shownTitle("Severance.S01.MULTi.1080p.WEB.H264-GRP")).toEqual("Severance · Season 1")
    expect(inLanguage(shownTitle("Severance.S01.MULTi.1080p.WEB.H264-GRP"), "fr")).toBe("Severance · Saison 1")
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
    expect(seedingOnly(input([], {}))).toEqual([])
  })

  it("a torrent whose file no other path links: listed, named after its release, with its seed time", () => {
    expect(seedingOnly(input([torrent("A", aboutTime, { tracker: "https://c411.org/announce/x" })], {
      a: [file("mkv", 1)]
    }))).toEqual([{
      id: "a",
      title: "About Time (2013)",
      sizeBytes: 5e9,
      why: "notInLibrary",
      torrents: [{
        hash: "a",
        name: aboutTime,
        category: "radarr",
        ratio: 1,
        tracker: "c411.org",
        seedingSeconds: 3600
      }]
    }])
  })

  it("a file the library links too (one more link than the torrents' paths): not listed", () => {
    expect(seedingOnly(input([torrent("a", aboutTime)], { a: [file("mkv", 2)] }))).toEqual([])
  })

  it("its cross-seeds, linked to its file under other names: one item, gone with it, or kept with it", () => {
    const torrents = [
      torrent("b", "Up (2009) MULTi VF2 [1080p] BluRay x264-PopHD"),
      torrent("a", "Up (2009) MULTi VF2 [1080p] BluRay x264-PopHD.mkv", { category: "cross-seed-link" })
    ]
    const folder = [file("up", 2, "/downloads/radarr/Up/Up.mkv"), file("nfo", 1, "/downloads/radarr/Up/Up.nfo")]
    const crossSeed = [file("up", 2, "/downloads/cross-seed/TR4KER/Up.mkv")]
    expect(listed(input(torrents, { b: folder, a: crossSeed }))).toEqual([["a", ["b", "a"]]])
    // The library's link more: the file is still a title's.
    const imported = [file("up", 3, "/downloads/radarr/Up/Up.mkv"), file("nfo", 1, "/downloads/radarr/Up/Up.nfo")]
    expect(listed(input(torrents, { b: imported, a: [file("up", 3, "/downloads/cross-seed/TR4KER/Up.mkv")] })))
      .toEqual([])
  })

  it("any file still linked keeps it all: the .mkv in the library, the .nfo not", () => {
    expect(seedingOnly(input([torrent("a", "Up.2009.1080p")], { a: [file("mkv", 2), file("nfo", 1)] }))).toEqual([])
  })

  it("a cross-seed seeding the very files, or through a symlink: one path, so one link", () => {
    const torrents = [torrent("a", aboutTime), torrent("b", aboutTime)]
    const samePath = file("mkv", 1, "/downloads/radarr/About Time.mkv")
    expect(listed(input(torrents, { a: [samePath], b: [samePath] }))).toEqual([["a", ["a", "b"]]])
    // Imported too: two links, one path.
    const linked = file("mkv", 2, "/downloads/radarr/About Time.mkv")
    expect(listed(input(torrents, { a: [linked], b: [linked] }))).toEqual([])
  })

  it("unsure, nothing: a file Quai Home can't see, files not read, none at all", () => {
    expect(seedingOnly(input([torrent("a", aboutTime)], { a: [file("mkv", 1), undefined] }))).toEqual([])
    expect(seedingOnly(input([torrent("a", aboutTime)], {}))).toEqual([])
    expect(seedingOnly(input([torrent("a", aboutTime)], { a: [] }))).toEqual([])
  })

  it("a cross-seed Quai Home can't see is still a link: the one it sees is kept", () => {
    // b's path isn't seen: the file's second link is a path no torrent seen has.
    const torrents = [torrent("a", aboutTime), torrent("b", aboutTime)]
    expect(seedingOnly(input(torrents, { a: [file("mkv", 2)], b: [undefined] }))).toEqual([])
  })

  it("in Radarr's or Sonarr's queue, an import may wait on it: not listed, nor its cross-seeds", () => {
    const torrents = [torrent("a", aboutTime), torrent("b", aboutTime)]
    const files = { a: [file("mkv", 2, "/downloads/a.mkv")], b: [file("mkv", 2, "/downloads/b.mkv")] }
    expect(listed(input(torrents, files))).toEqual([["a", ["a", "b"]]])
    expect(seedingOnly(input(torrents, files, { queued: new Set(["b"]) }))).toEqual([])
  })

  it("a torrent finished within the day isn't listed: its import may be on its way", () => {
    const finishedAt = (ms: number) => [torrent("a", aboutTime, { completion_on: ms / 1000 })]
    const files = { a: [file("mkv", 1)] }
    expect(seedingOnly(input(finishedAt(now - importWindowMs + 60_000), files))).toEqual([])
    expect(seedingOnly(input(finishedAt(now - importWindowMs), files))).toHaveLength(1)
  })

  it("whatever its name: a release that says nothing is listed all the same, as itself", () => {
    expect(
      seedingOnly(input([torrent("a", "ubuntu-24.04.1-desktop-amd64.iso")], { a: [file("iso", 1)] }))
        .map((item) => item.title)
    ).toEqual(["ubuntu-24.04.1-desktop-amd64.iso"])
  })

  it("largest first", () => {
    const items = seedingOnly(input([
      torrent("a", aboutTime, { size: 5e9 }),
      torrent("b", "Andor.S01.MULTi.1080p.WEB.H264-GRP", { size: 21e9 }),
      torrent("c", "Past.Lives.2023.1080p.mkv", { size: 8e9 })
    ], { a: [file("a", 1)], b: [file("b", 1)], c: [file("c", 1)] }))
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
