import { NodeFileSystem } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { linkSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { diskFiles } from "../src/Disk.ts"
import { tempDir } from "./config.ts"

describe("the files on Quai Home's disk", () => {
  it.effect("a hardlink is the same file, every path counted; a symlink is a path to it, not one of its links", () =>
    Effect.gen(function*() {
      // Real: a temporary folder may be under a symlink itself (macOS's /var).
      const dir = realpathSync(yield* tempDir)
      const torrent = join(dir, "Up.mkv")
      const library = join(dir, "Up (2009).mkv")
      const crossSeed = join(dir, "Up cross-seed.mkv")
      writeFileSync(torrent, "up")
      linkSync(torrent, library)
      symlinkSync(torrent, crossSeed)
      const [first, second, third] = yield* diskFiles(yield* FileSystem.FileSystem)([torrent, library, crossSeed])
      expect(first).toMatchObject({ links: 2, realPath: torrent })
      expect(second).toMatchObject({ id: first?.id, links: 2, realPath: library })
      expect(third).toMatchObject({ id: first?.id, links: 2, realPath: torrent })
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("what it can't see: gone, a folder, a relative path", () =>
    Effect.gen(function*() {
      const dir = yield* tempDir
      mkdirSync(join(dir, "Andor.S01"))
      writeFileSync(join(dir, "nfo"), "")
      const files = yield* diskFiles(yield* FileSystem.FileSystem)([
        join(dir, "gone.mkv"),
        join(dir, "Andor.S01"),
        "nfo",
        join(dir, "nfo")
      ])
      expect(files.map((file) => file?.links)).toEqual([undefined, undefined, undefined, 1])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("nothing asked, nothing looked at", () =>
    Effect.gen(function*() {
      expect(yield* diskFiles(yield* FileSystem.FileSystem)([])).toEqual([])
    }).pipe(Effect.provide(NodeFileSystem.layer)))
})
