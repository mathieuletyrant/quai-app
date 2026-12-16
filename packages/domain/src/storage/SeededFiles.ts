import type { HomeOffline } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import type { DownloadClient, FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeededFile } from "./Copies.ts"

/** A download client's finished torrents. */
export interface SeededBy {
  readonly client: DownloadClient
  readonly torrents: ReadonlyArray<FinishedTorrent>
}

/** A file's path on the disk, as the download client has it: its name under the torrent's folder. */
const pathOf = (savePath: string, name: string) => `${savePath.replace(/\/+$/, "")}/${name}`

/**
 * The finished torrents' files as Quai Home's disk has them: what their copies (`Copies.ts`) are
 * counted on. One service, so Free up space and Upcoming ask each torrent's file names once.
 */
export class SeededFiles extends Context.Service<SeededFiles, {
  /**
   * Each torrent's files on Quai Home's disk, by lowercase hash, in one look: undefined for a file
   * it can't see. A torrent whose file names didn't come back, or without a folder, isn't there.
   */
  readonly onDisk: (
    seeded: ReadonlyArray<SeededBy>
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<SeededFile>>, HomeOffline>
}>()("quai/SeededFiles") {
  static readonly layer = Layer.effect(
    SeededFiles,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink

      /**
       * Each finished torrent's file names, by lowercase hash, read once: a torrent's files don't
       * change. A torrent the clients no longer list is forgotten; one whose files didn't come
       * back is asked again next time.
       */
      const fileNames = new Map<string, ReadonlyArray<string>>()
      const namesOf = (seeded: ReadonlyArray<SeededBy>) =>
        Effect.gen(function*() {
          const owner = new Map<string, DownloadClient>()
          for (const { client, torrents } of seeded) {
            for (const torrent of torrents) {
              const hash = torrent.hash.toLowerCase()
              if (!owner.has(hash)) owner.set(hash, client)
            }
          }
          for (const hash of fileNames.keys()) if (!owner.has(hash)) fileNames.delete(hash)
          yield* Effect.forEach(
            [...owner].filter(([hash]) => !fileNames.has(hash)),
            ([hash, client]) =>
              Effect.map(reads.read(client.seeding.filesRead(hash)), (files) => {
                if (Option.isSome(files)) fileNames.set(hash, files.value.map((file) => file.name))
              }),
            { concurrency: 8, discard: true }
          )
          return fileNames
        })

      const onDisk = (seeded: ReadonlyArray<SeededBy>) =>
        Effect.gen(function*() {
          const names = yield* namesOf(seeded)
          const paths = seeded.flatMap(({ torrents }) => torrents).map((torrent) => {
            const hash = torrent.hash.toLowerCase()
            const files = names.get(hash)
            return {
              hash,
              paths: files === undefined || torrent.save_path === undefined
                ? undefined
                : files.map((name) => pathOf(torrent.save_path!, name))
            }
          })
          const found = yield* Effect.mapError(link.files(paths.flatMap((torrent) => torrent.paths ?? [])), toOffline)
          const files = new Map<string, ReadonlyArray<SeededFile>>()
          let at = 0
          for (const torrent of paths) {
            if (torrent.paths === undefined) continue
            files.set(torrent.hash, found.slice(at, at + torrent.paths.length))
            at += torrent.paths.length
          }
          return files
        })

      return { onDisk }
    })
  )
}
