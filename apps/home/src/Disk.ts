import type { DiskFile } from "@quai/domain/home/HomeLink.ts"
import { Effect, type FileSystem, Option } from "effect"

/** How many paths are looked at once: a home's torrents hold thousands of files. */
const concurrency = 32

/** Whether a path lies inside a folder: `..` never climbs out of it. */
const inside = (folder: string, path: string) => path.startsWith(`${folder}/`) && !path.split("/").includes("..")

/**
 * The file at a path in the downloads, as the disk knows it, through its symlinks: undefined when it
 * isn't a file Quai Home can see. Its real path, so a symlink and the file it points to are one path
 * of the file, as its link count has them. The paths come from the download client, which writes in the
 * downloads: a path, or a symlink, leading out of them is never looked at, so nothing on the rest of
 * Quai Home's disk (its `/data`) is told.
 */
const fileAt = (
  fs: FileSystem.FileSystem,
  downloads: { readonly asGiven: string; readonly real: string },
  path: string
): Effect.Effect<DiskFile | undefined> =>
  inside(downloads.asGiven, path)
    ? Effect.gen(function*() {
      const realPath = yield* fs.realPath(path)
      if (!inside(downloads.real, realPath)) return undefined
      const info = yield* fs.stat(realPath)
      if (info.type !== "File" || Option.isNone(info.ino) || Option.isNone(info.nlink)) return undefined
      return { id: `${info.dev}:${info.ino.value}`, links: Number(info.nlink.value), realPath }
    }).pipe(Effect.orElseSucceed(() => undefined))
    : Effect.undefined

/**
 * The files at these paths, in order (`HomeLink.files`), only inside the downloads folder: Quai Home
 * only looks, nothing is opened. No downloads folder, nothing seen.
 */
export const diskFiles = (fs: FileSystem.FileSystem, downloadsDir: string) => (paths: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const asGiven = downloadsDir.replace(/\/+$/, "")
    const real = yield* Effect.option(fs.realPath(downloadsDir))
    if (Option.isNone(real)) return paths.map(() => undefined)
    const downloads = { asGiven, real: real.value.replace(/\/+$/, "") }
    return yield* Effect.forEach(paths, (path) => fileAt(fs, downloads, path), { concurrency })
  })
