import type { HomeOffline, SeedingClientService } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import { type SeedingClient, seedingClients } from "../integrations/downloadClients.ts"
import { type OnDisk, onDiskOf, type SeededFile } from "./Copies.ts"

/** A download client's finished torrents; None: it didn't answer. */
export interface FinishedOf {
  readonly client: SeedingClientService
  readonly torrents: Option.Option<ReadonlyArray<FinishedTorrent>>
}

/** What each client asked answered. */
export type Finished = ReadonlyArray<FinishedOf>

/**
 * The clients that didn't answer. Any of them may seed the very files another's torrent does: each
 * reader decides what it can still say without them.
 */
export const silentClients = (finished: Finished): ReadonlyArray<SeedingClientService> =>
  finished.flatMap(({ client, torrents }) => Option.isNone(torrents) ? [client] : [])

/** The finished torrents of the clients that answered. */
export const answeredTorrents = (finished: Finished): ReadonlyArray<FinishedTorrent> =>
  finished.flatMap(({ torrents }) => Option.getOrElse(torrents, () => []))

/** Every client's finished torrents as one list; none while one of them didn't answer: Quai can't be sure. */
export const allFinished = (finished: Finished): Option.Option<ReadonlyArray<FinishedTorrent>> =>
  silentClients(finished).length > 0 ? Option.none() : Option.some(answeredTorrents(finished))

/** A file's path on the disk, as the download client has it: its name under the torrent's folder. */
const pathOf = (savePath: string, name: string) => `${savePath.replace(/\/+$/, "")}/${name}`

/**
 * The finished torrents of the home's download clients, and their files as Quai Home's disk has
 * them with their copies (GLOSSARY): what Free up space, Upcoming, a title's page and Delete are
 * told by. One service, so each torrent's file names are asked once for all of them.
 */
export class FinishedTorrents extends Context.Service<FinishedTorrents, {
  /** Each of these clients, which seed, asked its finished torrents. */
  readonly read: (clients: ReadonlyArray<SeedingClient>) => Effect.Effect<Finished, HomeOffline>
  /** The files of the clients that answered, seen on the disk in one look. */
  readonly onDisk: (finished: Finished) => Effect.Effect<OnDisk, HomeOffline>
}>()("quai/FinishedTorrents") {
  static readonly layer = Layer.effect(
    FinishedTorrents,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink

      /**
       * Each finished torrent's file names, by lowercase hash, read once: a torrent's files don't
       * change. A torrent the clients no longer list is forgotten; one whose files didn't come
       * back is asked again next time.
       */
      const fileNames = new Map<string, ReadonlyArray<string>>()
      const namesOf = (finished: Finished) =>
        Effect.gen(function*() {
          const owner = new Map<string, SeedingClientService>()
          for (const { client, torrents } of finished) {
            for (const torrent of Option.getOrElse(torrents, () => [])) {
              const hash = torrent.hash.toLowerCase()
              if (!owner.has(hash)) owner.set(hash, client)
            }
          }
          for (const hash of fileNames.keys()) if (!owner.has(hash)) fileNames.delete(hash)
          yield* Effect.forEach(
            [...owner].filter(([hash]) => !fileNames.has(hash)),
            ([hash, client]) =>
              Effect.map(reads.read(seedingClients[client].seeding.filesRead(hash)), (files) => {
                if (Option.isSome(files)) fileNames.set(hash, files.value.map((file) => file.name))
              }),
            { concurrency: 8, discard: true }
          )
          return fileNames
        })

      return {
        read: (clients) =>
          Effect.forEach(
            clients,
            (client) =>
              Effect.map(reads.read(client.seeding.finishedRead), (torrents) => ({ client: client.service, torrents })),
            { concurrency: "unbounded" }
          ),
        onDisk: (finished) =>
          Effect.gen(function*() {
            const names = yield* namesOf(finished)
            const torrents = answeredTorrents(finished)
            const paths = torrents.map((torrent) => {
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
            return onDiskOf({ torrents, files })
          })
      }
    })
  )
}
