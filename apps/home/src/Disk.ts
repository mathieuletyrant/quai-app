import type { DiskFile } from "@quai/domain/home/HomeLink.ts"
import { Effect, type FileSystem, Option } from "effect"

/** How many paths are looked at once: a home's torrents hold thousands of files. */
const concurrency = 32

/**
 * The file at an absolute path, as the disk knows it, through its symlinks: undefined when it
 * isn't a file Quai Home can see. Its real path, so a symlink and the file it points to are one
 * path of the file, as its link count has them.
 */
const fileAt = (fs: FileSystem.FileSystem, path: string): Effect.Effect<DiskFile | undefined> =>
  path.startsWith("/")
    ? Effect.gen(function*() {
      const realPath = yield* fs.realPath(path)
      const info = yield* fs.stat(realPath)
      if (info.type !== "File" || Option.isNone(info.ino) || Option.isNone(info.nlink)) return undefined
      return { id: `${info.dev}:${info.ino.value}`, links: Number(info.nlink.value), realPath }
    }).pipe(Effect.orElseSucceed(() => undefined))
    : Effect.undefined

/** The files at these paths, in order (`HomeLink.files`): Quai Home only looks, nothing is opened. */
export const diskFiles = (fs: FileSystem.FileSystem) => (paths: ReadonlyArray<string>) =>
  Effect.forEach(paths, (path) => fileAt(fs, path), { concurrency })
