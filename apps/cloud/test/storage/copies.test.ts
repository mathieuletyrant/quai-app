import { describe, expect, it } from "@effect/vitest"
import type { DiskFile } from "@quai/domain/home/HomeLink.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { type CopiesInput, onDiskOf, onlyTorrents, type SeededFile } from "@quai/domain/storage/Copies.ts"

const torrent = (hash: string, name = hash): FinishedTorrent => ({
  hash,
  name,
  category: "tv-sonarr",
  progress: 1,
  ratio: 1,
  seeding_time: 3600,
  state: "stalledUP",
  size: 5e9
})

/** A file on the disk: its inode, its links, and the path a torrent has for it. */
const file = (id: string, links: number, realPath = `/downloads/${id}`): DiskFile => ({ id, links, realPath })

const input = (
  torrents: ReadonlyArray<FinishedTorrent>,
  files: Readonly<Record<string, ReadonlyArray<SeededFile>>>
): CopiesInput => ({ torrents, files: new Map(Object.entries(files)) })

const copies = (from: CopiesInput) => onDiskOf(from).copies()

describe("copies: who still holds the files the torrents seed", () => {
  it("a file the library imported has a copy that is no torrent's", () => {
    const [set] = copies(input([torrent("a")], { a: [file("1", 2)] }))
    expect(set!.files).toEqual([{ id: "1", seeded: 1, elsewhere: 1 }])
    expect(onlyTorrents(set!)).toBe(false)
  })

  it("the title gone from the library, its torrent and its cross-seed hold the last copies", () => {
    const sets = copies(input([torrent("a"), torrent("b")], {
      a: [file("1", 2, "/downloads/tv/show.mkv")],
      b: [file("1", 2, "/downloads/cross-seed/show.mkv")]
    }))
    expect(sets).toHaveLength(1)
    expect(sets[0]!.torrents.map((member) => member.hash)).toEqual(["a", "b"])
    expect(sets[0]!.files).toEqual([{ id: "1", seeded: 2, elsewhere: 0 }])
    expect(onlyTorrents(sets[0]!)).toBe(true)
  })

  it("two torrents on the very same path are one copy", () => {
    const [set] = copies(input([torrent("a"), torrent("b")], { a: [file("1", 2)], b: [file("1", 2)] }))
    expect(set!.files).toEqual([{ id: "1", seeded: 1, elsewhere: 1 }])
  })

  it("a season the library holds in part: each file has its own copies", () => {
    const [set] = copies(input([torrent("a")], { a: [file("1", 1), file("2", 2)] }))
    expect(set!.files).toEqual([{ id: "1", seeded: 1, elsewhere: 0 }, { id: "2", seeded: 1, elsewhere: 1 }])
    expect(onlyTorrents(set!)).toBe(false)
  })

  it("torrents sharing no file are sets of their own, in the client's order", () => {
    const sets = copies(input([torrent("b"), torrent("a")], { a: [file("1", 1)], b: [file("2", 1)] }))
    expect(sets.map((set) => set.torrents.map((member) => member.hash))).toEqual([["b"], ["a"]])
  })

  it("a torrent joining two sets by a file of each makes them one", () => {
    const sets = copies(input([torrent("a"), torrent("b"), torrent("c")], {
      a: [file("1", 2, "/downloads/a/1")],
      b: [file("2", 2, "/downloads/b/2")],
      c: [file("1", 2, "/downloads/c/1"), file("2", 2, "/downloads/c/2")]
    }))
    expect(sets).toHaveLength(1)
    expect(sets[0]!.torrents.map((member) => member.hash)).toEqual(["a", "b", "c"])
    expect(onlyTorrents(sets[0]!)).toBe(true)
  })

  it("a torrent whose files weren't read, has none, or has one Quai Home can't see is left out", () => {
    const sets = copies(input([torrent("a"), torrent("b"), torrent("c"), torrent("d")], {
      b: [],
      c: [file("3", 1), undefined],
      d: [file("4", 1)]
    }))
    expect(sets.map((set) => set.torrents.map((member) => member.hash))).toEqual([["d"]])
  })

  it("no torrent, no copies", () => {
    expect(copies(input([], {}))).toEqual([])
  })

  it("a link count below the torrents' paths (read a moment apart) is never negative", () => {
    const [set] = copies(input([torrent("a"), torrent("b")], {
      a: [file("1", 1, "/downloads/a/1")],
      b: [file("1", 1, "/downloads/b/1")]
    }))
    expect(set!.files).toEqual([{ id: "1", seeded: 2, elsewhere: 0 }])
  })
})
