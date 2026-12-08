import { NodeFileSystem } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { linkSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { diskFiles } from "../src/Disk.ts"
import { tempDir } from "./config.ts"

/** A downloads folder, and a secret next to it, as Quai Home's `/data` is. */
const downloadsAndData = Effect.gen(function*() {
  // Real: a temporary folder may be under a symlink itself (macOS's /var).
  const dir = realpathSync(yield* tempDir)
  const downloads = join(dir, "downloads")
  const data = join(dir, "data")
  mkdirSync(downloads)
  mkdirSync(data)
  writeFileSync(join(data, "services.json"), "keys")
  return { dir, downloads, data }
})

describe("the files on Quai Home's disk", () => {
  it.effect("a hardlink is the same file, every path counted; a symlink is a path to it, not one of its links", () =>
    Effect.gen(function*() {
      const { downloads } = yield* downloadsAndData
      const torrent = join(downloads, "Up.mkv")
      const library = join(downloads, "Up (2009).mkv")
      const crossSeed = join(downloads, "Up cross-seed.mkv")
      writeFileSync(torrent, "up")
      linkSync(torrent, library)
      symlinkSync(torrent, crossSeed)
      const [first, second, third] = yield* diskFiles(yield* FileSystem.FileSystem, downloads)([
        torrent,
        library,
        crossSeed
      ])
      expect(first).toMatchObject({ links: 2, realPath: torrent })
      expect(second).toMatchObject({ id: first?.id, links: 2, realPath: library })
      expect(third).toMatchObject({ id: first?.id, links: 2, realPath: torrent })
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("what it can't see: gone, a folder, a relative path", () =>
    Effect.gen(function*() {
      const { downloads } = yield* downloadsAndData
      mkdirSync(join(downloads, "Andor.S01"))
      writeFileSync(join(downloads, "nfo"), "")
      const files = yield* diskFiles(yield* FileSystem.FileSystem, `${downloads}/`)([
        join(downloads, "gone.mkv"),
        join(downloads, "Andor.S01"),
        "nfo",
        join(downloads, "nfo")
      ])
      expect(files.map((file) => file?.links)).toEqual([undefined, undefined, undefined, 1])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("never out of the downloads: a path elsewhere, a `..`, a symlink leading out, a folder named alike", () =>
    Effect.gen(function*() {
      const { dir, downloads, data } = yield* downloadsAndData
      const secret = join(data, "services.json")
      symlinkSync(secret, join(downloads, "keys.mkv"))
      mkdirSync(`${downloads}-old`)
      writeFileSync(join(`${downloads}-old`, "Up.mkv"), "up")
      const files = yield* diskFiles(yield* FileSystem.FileSystem, downloads)([
        secret,
        `${downloads}/../data/services.json`,
        join(downloads, "keys.mkv"),
        join(`${downloads}-old`, "Up.mkv"),
        dir
      ])
      expect(files).toEqual([undefined, undefined, undefined, undefined, undefined])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("no downloads mounted: nothing seen", () =>
    Effect.gen(function*() {
      const { dir } = yield* downloadsAndData
      writeFileSync(join(dir, "Up.mkv"), "up")
      const files = yield* diskFiles(yield* FileSystem.FileSystem, join(dir, "nowhere"))([
        join(dir, "nowhere", "Up.mkv")
      ])
      expect(files).toEqual([undefined])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("nothing asked, nothing looked at", () =>
    Effect.gen(function*() {
      const { downloads } = yield* downloadsAndData
      expect(yield* diskFiles(yield* FileSystem.FileSystem, downloads)([])).toEqual([])
    }).pipe(Effect.provide(NodeFileSystem.layer)))
})
