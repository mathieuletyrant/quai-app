import { describe, expect, it } from "@effect/vitest"
import {
  cleanedCopiesLeft,
  cleanedSpaceBack,
  type SeenSeed,
  spaceBack,
  type SpaceBackInput,
  surelyLast,
  type TorrentInput
} from "@quai/domain/upcoming/SpaceBack.ts"

const day = 24 * 3600_000
const T1 = Date.parse("2026-11-30T10:00:00Z")
const T2 = Date.parse("2027-02-12T10:00:00Z")

const movieTorrent = (overrides: Partial<TorrentInput> = {}): TorrentInput => ({
  hash: "aaa",
  name: "Dune.2021.1080p",
  size: 58e9,
  category: "radarr",
  cleanup: { at: T2, timing: "at", freesFiles: true },
  ...overrides
})

const base = (overrides: Partial<SpaceBackInput> = {}): SpaceBackInput => ({
  deletions: [{ id: "deletion-9", title: "Dune", key: "movie:1", at: T1, sizeBytes: 57e9 }],
  torrents: [movieTorrent()],
  titles: new Map([["aaa", "movie:1"]]),
  releases: [{ key: "movie:1", name: "Dune.2021.1080p", size: 58e9 }],
  inLibrary: () => true,
  hardlinks: { movie: true, series: true },
  unlinkedCategory: "cleanuparr-unlinked",
  ...overrides
})

const claims = (input: SpaceBackInput) => {
  const result = spaceBack(input)
  return { deletions: [...result.deletions], torrents: [...result.torrents] }
}
const nothing = { deletions: [], torrents: [] }

describe("the copy that surely goes last", () => {
  it("is the one whose earliest is after every other's latest", () => {
    const exact = (at: number) => ({ row: { torrent: `${at}` }, earliest: at, latest: at })
    expect(surelyLast([exact(1), exact(3)])?.latest).toBe(3)
    // Its ratio may take it sooner than the other: no copy is surely last.
    expect(surelyLast([exact(1), { row: { torrent: "by" }, earliest: -Infinity, latest: 3 }])).toBeUndefined()
    expect(surelyLast([{ row: { torrent: "by" }, earliest: -Infinity, latest: 3 }])?.latest).toBe(3)
    expect(surelyLast([exact(1), { row: { torrent: "never" }, earliest: Infinity, latest: Infinity }])).toBeUndefined()
    expect(surelyLast([])).toBeUndefined()
  })

  it("is the same whatever order the copies come in, when two go at the same latest", () => {
    const exact = (torrent: string) => ({ row: { torrent }, earliest: 3, latest: 3 })
    const by = { row: { torrent: "by" }, earliest: -Infinity, latest: 3 }
    // The exact one goes no sooner than the other can: it is surely last, listed first or not.
    expect(surelyLast([exact("at"), by])?.row).toEqual({ torrent: "at" })
    expect(surelyLast([by, exact("at")])?.row).toEqual({ torrent: "at" })
    expect(surelyLast([exact("a"), exact("b")])?.row).toEqual(surelyLast([exact("b"), exact("a")])?.row)
  })
})

describe("space back, with hardlinks", () => {
  it("a deleted title still seeding comes back when its seed goes, on that row", () => {
    expect(claims(base())).toEqual({ deletions: [], torrents: [["aaa", 58e9]] })
  })

  it("comes back on the deletion when the seed went before, or none held it", () => {
    expect(claims(base({ torrents: [movieTorrent({ cleanup: { at: T1 - day, timing: "at", freesFiles: true } })] })))
      .toEqual({ deletions: [["deletion-9", 58e9]], torrents: [] })
    expect(claims(base({ torrents: [] }))).toEqual({ deletions: [["deletion-9", 57e9]], torrents: [] })
  })

  it("gives nothing while one copy stays: in the library, or a torrent no rule takes, or that keeps its files", () => {
    expect(claims(base({ deletions: [] }))).toEqual(nothing)
    expect(claims(base({ torrents: [movieTorrent({ cleanup: undefined })] }))).toEqual(nothing)
    expect(claims(base({ torrents: [movieTorrent({ cleanup: { at: T2, timing: "at", freesFiles: false } })] })))
      .toEqual(nothing)
  })

  it("a seed waiting for seeders or inactivity may never go: nothing", () => {
    const waiting = movieTorrent({ cleanup: { at: T1 - day, timing: "from", freesFiles: true } })
    expect(claims(base({ torrents: [waiting] }))).toEqual(nothing)
  })

  it("a seed a ratio may take sooner: the deletion is surely last only when it's after the latest date", () => {
    const by = (at: number) => movieTorrent({ cleanup: { at, timing: "by", freesFiles: true } })
    expect(claims(base({ torrents: [by(T1 - day)] }))).toEqual({ deletions: [["deletion-9", 58e9]], torrents: [] })
    expect(claims(base({ torrents: [by(T2)] }))).toEqual(nothing)
  })

  it("a seed whose title left the library comes back when it goes", () => {
    expect(claims(base({ deletions: [], inLibrary: () => false }))).toEqual({
      deletions: [],
      torrents: [["aaa", 58e9]]
    })
  })

  it("a cross-seed holds the same files: back when the last of the two goes", () => {
    const cross = movieTorrent({
      hash: "bbb",
      category: "cross-seed-link",
      cleanup: { at: T2 + day, timing: "at", freesFiles: true }
    })
    expect(claims(base({ deletions: [], inLibrary: () => false, torrents: [movieTorrent(), cross] }))).toEqual({
      deletions: [],
      torrents: [["bbb", 58e9]]
    })
    const forever = movieTorrent({ hash: "bbb", category: "cross-seed-link", cleanup: undefined })
    expect(claims(base({ deletions: [], inLibrary: () => false, torrents: [movieTorrent(), forever] }))).toEqual(
      nothing
    )
  })

  it("a cross-seed under another name holds the same files: its size says so", () => {
    const renamed = movieTorrent({
      hash: "bbb",
      name: "Dune.Part.One.2021.MULTi.1080p.mkv",
      category: "cross-seed-link",
      cleanup: { at: T2 + day, timing: "at", freesFiles: true }
    })
    const both = base({ deletions: [], inLibrary: () => false, torrents: [movieTorrent(), renamed] })
    expect(claims(both)).toEqual({ deletions: [], torrents: [["bbb", 58e9]] })
  })

  it("a torrent Quai can't place that may hold the title keeps its deletion from freeing anything", () => {
    // A cross-seed of the release grabbed, under another name: the same bytes…
    const sameSize = movieTorrent({ hash: "zzz", name: "Some.Other.Name.MULTi", cleanup: undefined })
    expect(claims(base({ torrents: [sameSize] }))).toEqual(nothing)
    // …or every word of the title in its name.
    const named = movieTorrent({ hash: "zzz", name: "Dune.2021.MULTi.2160p", size: 90e9, cleanup: undefined })
    expect(claims(base({ torrents: [named] }))).toEqual(nothing)
  })

  it("a title that's only a year or a letter still matches by name", () => {
    const year = { id: "deletion-10", title: "1917", key: "movie:3", at: T1, sizeBytes: 5e9 }
    const release = movieTorrent({ hash: "zzz", name: "1917.2019.2160p.UHD", size: 30e9, cleanup: undefined })
    expect(claims(base({ deletions: [year], torrents: [release], titles: new Map() }))).toEqual(nothing)
  })

  it("a torrent Quai can't place that can't hold the title doesn't keep it from freeing", () => {
    const unrelated = movieTorrent({
      hash: "zzz",
      name: "Paddington.in.Peru.2024.1080p",
      size: 9e9,
      cleanup: undefined
    })
    expect(claims(base({ torrents: [unrelated] }))).toEqual({ deletions: [["deletion-9", 57e9]], torrents: [] })
  })

  it("a cross-seed of the release grabbed holds the title, whatever Reclaimerr calls it", () => {
    const reze = {
      id: "deletion-8",
      title: "Chainsaw Man – Le Film : L'arc de Reze",
      key: "movie:2",
      at: T1,
      sizeBytes: 5.45e9
    }
    const release = { key: "movie:2", name: "Chainsaw.Man.The.Movie.Reze.Arc.2025.1080p-GRP", size: 5.5e9 }
    // Its hash is the cross-seed's own, not the grab's: by the release's name (a single file adds its extension)…
    const named = movieTorrent({ hash: "zzz", name: `${release.name}.mkv`, size: 5.6e9, cleanup: undefined })
    expect(claims(base({ deletions: [reze], torrents: [named], titles: new Map(), releases: [release] })))
      .toEqual(nothing)
    // …or by its very size, under a name of another tracker.
    const sized = movieTorrent({ hash: "zzz", name: "Reze.2025.1080p.WEB", size: 5.5e9, cleanup: undefined })
    expect(claims(base({ deletions: [reze], torrents: [sized], titles: new Map(), releases: [release] })))
      .toEqual(nothing)
  })

  it("a torrent about the title's size, of another release, doesn't keep it from freeing", () => {
    // The Vampire Diaries S07: its torrent is gone, a remux of another movie weighs about as much.
    const season7 = {
      id: "deletion-4",
      title: "Vampire Diaries S07",
      key: "series:123:s7",
      at: T1,
      sizeBytes: 42.5e9
    }
    const remux = movieTorrent({
      hash: "257ded50",
      name: "Schinders.List.1993.MULTi.1080p.BluRay.REMUX.AVC-HDForever.mkv",
      size: 41.1e9,
      cleanup: undefined
    })
    const releases = [
      { key: "series:123:s7", name: "Vampire.Diaries.2009.S07.MULTI.VFF.1080p.WEB.EAC3.5.1.x264-BTT", size: 42.4e9 },
      { key: "movie:270", name: "La.Liste.De.Schindler.1993.MULTI.VFF.1080p.BluRay.Remux-HDForever", size: 41.2e9 }
    ]
    expect(claims(base({ deletions: [season7], torrents: [remux], titles: new Map(), releases })))
      .toEqual({ deletions: [["deletion-4", 42.5e9]], torrents: [] })
  })

  it("a cross-seed of another season doesn't hold this one; one of the whole series does", () => {
    const season7 = { id: "deletion-4", title: "Vampire Diaries S07", key: "series:123:s7", at: T1, sizeBytes: 42.5e9 }
    const season8 = movieTorrent({ hash: "zzz", name: "TVD.S08.1080p", size: 10.2e9, cleanup: undefined })
    const of = (key: string) => [{ key, name: "The.Vampire.Diaries.S08.MULTi.1080p.WEB.H265-CHiLL", size: 10.2e9 }]
    expect(
      claims(base({ deletions: [season7], torrents: [season8], titles: new Map(), releases: of("series:123:s8") }))
    )
      .toEqual({ deletions: [["deletion-4", 42.5e9]], torrents: [] })
    expect(claims(base({ deletions: [season7], torrents: [season8], titles: new Map(), releases: of("series:123") })))
      .toEqual(nothing)
  })

  it("a season pack placed on the whole series holds every season", () => {
    const pack = movieTorrent({ hash: "ppp", name: "Show.S01-S03", category: "tv-sonarr", cleanup: undefined })
    const input = base({
      deletions: [{ id: "deletion-7", title: "Show", key: "series:5:s2", at: T1, sizeBytes: 2e10 }],
      torrents: [pack],
      titles: new Map([["ppp", "series:5"]])
    })
    expect(claims(input)).toEqual(nothing)
  })
})

describe("space back, without hardlinks", () => {
  it("each copy is its own space", () => {
    expect(claims(base({ hardlinks: { movie: false, series: true } }))).toEqual({
      deletions: [["deletion-9", 57e9]],
      torrents: [["aaa", 58e9]]
    })
  })
})

describe("the torrents holding a deletion's files", () => {
  const held = (input: SpaceBackInput) => [...spaceBack(input).held]

  it("are said when the deletion isn't the last copy to go, or isn't surely", () => {
    expect(held(base())).toEqual([["deletion-9", ["aaa"]]])
    expect(held(base({ torrents: [movieTorrent({ hash: "AAA", cleanup: undefined })] }))).toEqual([["deletion-9", [
      "aaa"
    ]]])
  })

  it("are none when the deletion goes last, or no torrent is placed on its files", () => {
    expect(held(base({ torrents: [movieTorrent({ cleanup: { at: T1 - day, timing: "at", freesFiles: true } })] })))
      .toEqual([])
    expect(held(base({ torrents: [] }))).toEqual([])
    expect(held(base({ titles: new Map() }))).toEqual([])
    expect(held(base({ torrents: undefined }))).toEqual([])
  })

  it("every set on its files counts: the one grabbed and a cross-seed the disk shows with it", () => {
    const crossSeed = movieTorrent({ hash: "bbb", name: "Dune.mkv", size: 57e9 })
    expect(held(base({
      torrents: [movieTorrent(), crossSeed],
      copies: [{ hashes: ["aaa", "bbb"], elsewhere: true }]
    }))).toEqual([["deletion-9", ["aaa", "bbb"]]])
  })
})

describe("a torrent Quai knows of but can't surely tie to a title", () => {
  const unsure = (overrides: Partial<SpaceBackInput> = {}) =>
    base({ titles: new Map(), maybe: new Map([["aaa", ["movie:1"]]]), ...overrides })

  it("gives nothing, and keeps the deletion of a title it may hold from giving its own", () => {
    expect(claims(unsure())).toEqual(nothing)
    expect(claims(unsure({ torrents: [movieTorrent({ name: "renamed" })], releases: [] }))).toEqual(nothing)
  })

  it("says nothing of another title, even one its name has every word of", () => {
    expect(claims(unsure({ maybe: new Map([["aaa", ["movie:2"]]]), releases: [] })))
      .toEqual({ deletions: [["deletion-9", 57e9]], torrents: [] })
  })

  it("imports that are copies, not hardlinks: its files are its own all the same", () => {
    expect(claims(unsure({ hardlinks: { movie: false, series: false } })))
      .toEqual({ deletions: [["deletion-9", 57e9]], torrents: [["aaa", 58e9]] })
  })

  it("Cleanuparr found no hardlink holding its files: they are its alone", () => {
    expect(claims(unsure({ torrents: [movieTorrent({ category: "cleanuparr-unlinked" })] })).torrents)
      .toEqual([["aaa", 58e9]])
  })

  it("of one size with a torrent Cleanuparr found unlinked: that says nothing of its own files", () => {
    const unlinked = movieTorrent({ hash: "bbb", category: "cleanuparr-unlinked" })
    expect(claims(unsure({ torrents: [movieTorrent(), unlinked] }))).toEqual(nothing)
  })

  it("of one size with a torrent tied to another title: neither is sure", () => {
    const other = movieTorrent({ hash: "bbb", category: "cleanuparr-unlinked" })
    expect(claims(unsure({ torrents: [movieTorrent(), other], titles: new Map([["bbb", "movie:2"]]) })))
      .toEqual(nothing)
  })
})

describe("torrents of one size grabbed for a movie and for a series", () => {
  const movies = movieTorrent({ cleanup: { at: T1, timing: "at", freesFiles: true } })
  const series = movieTorrent({ hash: "bbb", cleanup: { at: T1, timing: "by", freesFiles: true } })
  const claimsWith = (hardlinks: SpaceBackInput["hardlinks"]) =>
    [[movies, series], [series, movies]].map((torrents) =>
      claims(base({
        deletions: [],
        torrents,
        titles: new Map([["aaa", "movie:1"], ["bbb", "series:1:s1"]]),
        releases: [],
        inLibrary: () => false,
        hardlinks
      }))
    )

  it("give nothing unless both kinds are imported as copies, whatever order they are listed in", () => {
    expect(claimsWith({ movie: undefined, series: false })).toEqual([nothing, nothing])
    expect(claimsWith({ movie: false, series: undefined })).toEqual([nothing, nothing])
    expect(claimsWith({ movie: true, series: false })).toEqual([nothing, nothing])
  })

  it("come back with the last of them when both kinds are imported as copies", () => {
    const back = { deletions: [], torrents: [["aaa", 58e9]] }
    expect(claimsWith({ movie: false, series: false })).toEqual([back, back])
  })
})

describe("a torrent imported as another title than the one grabbed", () => {
  const retied = (
    overrides: Partial<SpaceBackInput> = {}
  ) => [...spaceBack(base({ titles: new Map([["aaa", "movie:2"]]), retied: new Set(["aaa"]), ...overrides })).disproved]

  it("disproves what was worked out for it and its cross-seeds, while it gives nothing back", () => {
    expect(retied({ torrents: [movieTorrent({ hash: "AAA" }), movieTorrent({ hash: "bbb" })] })).toEqual(["aaa", "bbb"])
    expect(retied({ retied: new Set() })).toEqual([])
  })

  it("not once its own space is sure, nor when the torrents weren't read", () => {
    expect(retied({ inLibrary: () => false })).toEqual([])
    expect(retied({ copies: [{ hashes: ["aaa"], elsewhere: false }] })).toEqual([])
    expect(retied({ torrents: undefined })).toEqual([])
  })
})

describe("space back, by the copies the disk shows", () => {
  const crossSeed = movieTorrent({ hash: "bbb", name: "Dune.mkv", size: 57_999_999_000 })

  it("a cross-seed of another size is the same files: the space comes back once, on the last to go", () => {
    const later = { ...crossSeed, cleanup: { at: T2 + day, timing: "at" as const, freesFiles: true } }
    // By their sizes they were two sets: the seed's cleanup claimed the space while the cross-seed still held the files.
    expect(claims(base({ torrents: [movieTorrent(), later] })).torrents).toEqual([["aaa", 58e9]])
    expect(claims(base({
      torrents: [movieTorrent(), later],
      copies: [{ hashes: ["aaa", "bbb"], elsewhere: true }]
    }))).toEqual({ deletions: [], torrents: [["bbb", 58e9]] })
  })

  it("two torrents of one size that share no file are two sets, each its own space", () => {
    const other = movieTorrent({ hash: "bbb", name: "Arrival.2016.1080p", category: "cleanuparr-unlinked" })
    expect(
      claims(base({
        deletions: [],
        torrents: [movieTorrent({ category: "cleanuparr-unlinked" }), other],
        titles: new Map(),
        copies: [{ hashes: ["aaa"], elsewhere: false }, { hashes: ["bbb"], elsewhere: false }]
      })).torrents
    ).toEqual([["aaa", 58e9], ["bbb", 58e9]])
  })

  it("files no copy holds but the torrents' come back with the last torrent, whatever it was grabbed for", () => {
    // The library's file is another (an upgrade since): the deletion gives its own size, the seed its own.
    expect(claims(base({ copies: [{ hashes: ["aaa"], elsewhere: false }] })))
      .toEqual({ deletions: [["deletion-9", 57e9]], torrents: [["aaa", 58e9]] })
  })

  it("a copy elsewhere with no deletion to take it gives nothing, even gone from the library", () => {
    const input = base({ deletions: [], inLibrary: () => false })
    expect(claims(input).torrents).toEqual([["aaa", 58e9]])
    expect(claims({ ...input, copies: [{ hashes: ["aaa"], elsewhere: true }] })).toEqual(nothing)
  })

  it("a copy the disk shows is a hardlink, whatever the setting says", () => {
    const input = base({ hardlinks: { movie: false, series: false }, copies: [{ hashes: ["aaa"], elsewhere: true }] })
    expect(claims(input)).toEqual({ deletions: [], torrents: [["aaa", 58e9]] })
  })

  it("a copy elsewhere of torrents no import places gives nothing", () => {
    expect(claims(base({ titles: new Map(), copies: [{ hashes: ["aaa"], elsewhere: true }] })).torrents).toEqual([])
  })

  it("a torrent the disk didn't show is placed by its size, as without the disk", () => {
    expect(claims(base({ copies: [] }))).toEqual(claims(base()))
    expect(claims(base({ copies: [{ hashes: ["zzz"], elsewhere: false }] }))).toEqual(claims(base()))
  })

  it("the hashes are matched whatever their case", () => {
    expect(claims(base({ copies: [{ hashes: ["AAA"], elsewhere: false }] })).torrents).toEqual([["aaa", 58e9]])
  })
})

describe("space back says nothing it can't be sure of", () => {
  it("hardlinks unknown, qBittorrent unread", () => {
    expect(claims(base({ hardlinks: { movie: undefined, series: undefined } }))).toEqual(nothing)
    expect(claims(base({ torrents: undefined }))).toEqual(nothing)
  })

  it("a torrent no hardlink holds (Cleanuparr's unlinked category) is its own files, whatever the setting", () => {
    const unlinked = movieTorrent({ hash: "ccc", category: "cleanuparr-unlinked" })
    expect(
      claims(
        base({
          deletions: [],
          torrents: [unlinked],
          titles: new Map(),
          hardlinks: { movie: undefined, series: undefined }
        })
      )
    )
      .toEqual({ deletions: [], torrents: [["ccc", 58e9]] })
  })

  it("a deletion of an unknown title, or with no size, frees nothing", () => {
    expect(
      claims(
        base({
          deletions: [{ id: "deletion-9", title: "Dune", key: undefined, at: T1, sizeBytes: 57e9 }],
          torrents: []
        })
      )
    ).toEqual(nothing)
    expect(
      claims(
        base({
          deletions: [{ id: "deletion-9", title: "Dune", key: "movie:1", at: T1, sizeBytes: undefined }],
          torrents: []
        })
      )
    ).toEqual(nothing)
  })
})

describe("space back of seed cleanups carried out", () => {
  const seed = (overrides: Partial<SeenSeed> = {}): SeenSeed => ({
    size: 2e9,
    frees: undefined,
    present: true,
    ...overrides
  })
  const seen = (seeds: Record<string, SeenSeed>) => new Map(Object.entries(seeds))

  it("files that were the torrent's alone come back with it, at its size", () => {
    expect([...cleanedSpaceBack([{ hash: "AAA", alone: true }], seen({ aaa: seed() }))]).toEqual([["aaa", 2e9]])
  })

  it("cross-seeds cleaned together held the same files: their space comes back once", () => {
    const back = cleanedSpaceBack(
      [{ hash: "aaa", alone: true }, { hash: "bbb", alone: true }, { hash: "ccc", alone: true }],
      seen({ aaa: seed(), bbb: seed(), ccc: seed({ size: 3e9 }) })
    )
    expect([...back]).toEqual([["aaa", 2e9], ["ccc", 3e9]])
  })

  it("nothing while a torrent holding the same files is still in its client; one gone from it doesn't hold them", () => {
    const cleaned = [{ hash: "aaa", alone: true }]
    expect(cleanedSpaceBack(cleaned, seen({ aaa: seed(), bbb: seed() })).size).toBe(0)
    expect([...cleanedSpaceBack(cleaned, seen({ aaa: seed(), bbb: seed({ present: false }) }))]).toEqual([
      ["aaa", 2e9]
    ])
  })

  it("cleaned out of one of its two clients: nothing back; out of both, or in none any more: its space", () => {
    const once = [{ hash: "aaa", alone: true }]
    const twoClients = seed({ clients: 2, frees: 2e9, alone: true, shares: ["aaa"] })
    expect(cleanedSpaceBack(once, seen({ aaa: twoClients })).size).toBe(0)
    expect([...cleanedCopiesLeft(once, seen({ aaa: twoClients }))]).toEqual([["aaa", { torrents: 1 }]])
    expect([...cleanedSpaceBack([...once, ...once], seen({ aaa: twoClients }))]).toEqual([["aaa", 2e9]])
    expect([...cleanedSpaceBack(once, seen({ aaa: { ...twoClients, present: false } }))]).toEqual([["aaa", 2e9]])
  })

  it("nothing when its files may be someone else's: the library's, or one of two cleaned together", () => {
    expect(cleanedSpaceBack([{ hash: "aaa", alone: false }], seen({ aaa: seed() })).size).toBe(0)
    expect(
      cleanedSpaceBack(
        [{ hash: "aaa", alone: true }, { hash: "bbb", alone: false }],
        seen({ aaa: seed(), bbb: seed() })
      )
        .size
    ).toBe(0)
  })

  it("what Upcoming was sure of comes back on its row, whatever the category it was cleaned in", () => {
    const back = cleanedSpaceBack(
      [{ hash: "aaa", alone: false }, { hash: "bbb", alone: false }],
      seen({ aaa: seed(), bbb: seed({ frees: 2e9 }) })
    )
    expect([...back]).toEqual([["bbb", 2e9]])
  })

  it("cross-seeds Upcoming each said go last, at two working outs: their space still comes back once", () => {
    const back = cleanedSpaceBack(
      [{ hash: "aaa", alone: true }, { hash: "bbb", alone: true }],
      seen({ aaa: seed({ frees: 2e9 }), bbb: seed({ frees: 2e9 }) })
    )
    expect([...back]).toEqual([["aaa", 2e9]])
  })

  it("nothing for a torrent never listed (its size isn't known), one listed twice counts once, none cleaned: none", () => {
    expect(cleanedSpaceBack([{ hash: "zzz", alone: true }], seen({ aaa: seed({ present: false }) })).size).toBe(0)
    expect(cleanedSpaceBack([{ hash: "aaa", alone: true }], seen({ aaa: seed({ size: 0 }) })).size).toBe(0)
    expect([...cleanedSpaceBack([{ hash: "aaa", alone: true }, { hash: "AAA", alone: true }], seen({ aaa: seed() }))])
      .toEqual([["aaa", 2e9]])
    expect(cleanedSpaceBack([], seen({ aaa: seed() })).size).toBe(0)
  })

  describe("with the copies the disk last showed", () => {
    const pack = { shares: ["aaa", "bbb"] }

    it("a cross-seed of another size held the same files: one space, the larger size", () => {
      const back = cleanedSpaceBack(
        [{ hash: "aaa", alone: true }, { hash: "bbb", alone: true }],
        seen({ aaa: seed(pack), bbb: seed({ ...pack, size: 1_999_999_000 }) })
      )
      expect([...back]).toEqual([["aaa", 2e9]])
    })

    it("two torrents of one size that shared no file each give their own space", () => {
      const back = cleanedSpaceBack(
        [{ hash: "aaa", alone: true }, { hash: "bbb", alone: true }],
        seen({ aaa: seed({ shares: ["aaa"] }), bbb: seed({ shares: ["bbb"] }) })
      )
      expect([...back]).toEqual([["aaa", 2e9], ["bbb", 2e9]])
    })

    it("nothing while a torrent sharing its files is still in its client; another of its size isn't one", () => {
      const cleaned = [{ hash: "aaa", alone: true }]
      expect(cleanedSpaceBack(cleaned, seen({ aaa: seed(pack), bbb: seed({ ...pack, size: 1e9 }) })).size).toBe(0)
      expect([...cleanedSpaceBack(cleaned, seen({ aaa: seed({ shares: ["aaa"] }), bbb: seed({ shares: ["bbb"] }) }))])
        .toEqual([["aaa", 2e9]])
    })

    it("files the disk showed theirs alone come back, in whatever category they were cleaned", () => {
      expect([
        ...cleanedSpaceBack([{ hash: "aaa", alone: false }], seen({ aaa: seed({ shares: ["aaa"], alone: true }) }))
      ])
        .toEqual([["aaa", 2e9]])
    })

    it("nothing when the disk showed a copy elsewhere and the download cleaner didn't find them alone", () => {
      const held = seen({ aaa: seed({ shares: ["aaa"], alone: false }) })
      expect(cleanedSpaceBack([{ hash: "aaa", alone: false }], held).size).toBe(0)
      // The title left the library since that look: the download cleaner, who checked as it cleaned, says so.
      expect([...cleanedSpaceBack([{ hash: "aaa", alone: true }], held)]).toEqual([["aaa", 2e9]])
    })

    it("a torrent sharing its files that was never listed doesn't hold them", () => {
      expect([...cleanedSpaceBack([{ hash: "aaa", alone: true }], seen({ aaa: seed(pack) }))]).toEqual([["aaa", 2e9]])
    })
  })

  describe("the copies left of a torrent that gave nothing back", () => {
    const left = (cleaned: Parameters<typeof cleanedCopiesLeft>[0], seeds: Record<string, SeenSeed>) => [
      ...cleanedCopiesLeft(cleaned, seen(seeds))
    ]
    const pack = { shares: ["aaa", "bbb", "ccc"] }

    it("the torrents sharing its files still in their client", () => {
      expect(left([{ hash: "AAA", alone: true }], { aaa: seed(pack), bbb: seed(pack), ccc: seed(pack) }))
        .toEqual([["aaa", { torrents: 2 }]])
    })

    it("not those cleaned with it, nor those gone from their client", () => {
      const seeds = { aaa: seed(pack), bbb: seed(pack), ccc: seed({ ...pack, present: false }) }
      expect(left([{ hash: "aaa", alone: true }, { hash: "bbb", alone: true }], seeds)).toEqual([])
    })

    it("a copy that is no torrent's, unless the download cleaner found none as it cleaned", () => {
      const seeds = { aaa: seed({ shares: ["aaa"], alone: false }) }
      expect(left([{ hash: "aaa", alone: false }], seeds)).toEqual([["aaa", { elsewhere: true }]])
      expect(left([{ hash: "aaa", alone: true }], seeds)).toEqual([])
    })

    it("nothing for a torrent the disk didn't show, or never listed", () => {
      expect(left([{ hash: "aaa", alone: false }, { hash: "zzz", alone: false }], { aaa: seed() })).toEqual([])
    })
  })
})
