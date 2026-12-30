import type { HomeOffline, SeedingClientService } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeedingClient } from "../integrations/downloadClients.ts"
import { type OnDisk, onDiskOf, type SeededFile } from "./Copies.ts"

/** A download client's finished torrents; None: it didn't answer. */
export interface FinishedOf {
  readonly client: SeedingClient
  readonly torrents: Option.Option<ReadonlyArray<FinishedTorrent>>
}

/** What each client asked answered. */
export type Finished = ReadonlyArray<FinishedOf>

/**
 * The clients that didn't answer, by their service. Any of them may seed the very files another's torrent does: each
 * reader decides what it can still say without them.
 */
export const silentClients = (
  finished: Finished
): ReadonlyArray<SeedingClientService> => [...new Set(silentAmong(finished).map((client) => client.service))]

/** The clients that didn't answer, each instance (GLOSSARY) one. */
export const silentAmong = (finished: Finished): ReadonlyArray<SeedingClient> =>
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
       * Each finished torrent's file names, by its client and lowercase hash, read once: a torrent's
       * files don't change. A torrent its client no longer lists is forgotten; one whose files didn't
       * come back is asked again next time.
       */
      const fileNames = new Map<string, ReadonlyArray<string>>()
      const listedOf = (finished: Finished) =>
        finished.flatMap(({ client, torrents }) =>
          Option.getOrElse(torrents, () => []).map((torrent) => {
            const hash = torrent.hash.toLowerCase()
            return { client, torrent, hash, key: `${client.id} ${hash}` }
          })
        )
      const readNames = (listed: ReturnType<typeof listedOf>) =>
        Effect.gen(function*() {
          const keys = new Set(listed.map(({ key }) => key))
          for (const key of fileNames.keys()) if (!keys.has(key)) fileNames.delete(key)
          yield* Effect.forEach(
            listed.filter(({ key }) => !fileNames.has(key)),
            ({ client, hash, key }) =>
              Effect.map(reads.read(client.seeding.filesRead(hash)), (files) => {
                if (Option.isSome(files)) fileNames.set(key, files.value.map((file) => file.name))
              }),
            { concurrency: 8, discard: true }
          )
        })

      return {
        read: (clients) =>
          Effect.forEach(
            clients,
            (client) => Effect.map(reads.read(client.seeding.finishedRead), (torrents) => ({ client, torrents })),
            { concurrency: "unbounded" }
          ),
        onDisk: (finished) =>
          Effect.gen(function*() {
            const listed = listedOf(finished)
            yield* readNames(listed)
            // A torrent two clients have has the files of both: known once each said its own.
            const pathsOf = new Map<string, ReadonlyArray<string> | undefined>()
            for (const { hash, key, torrent } of listed) {
              const files = fileNames.get(key)
              const paths = files === undefined || torrent.save_path === undefined
                ? undefined
                : files.map((name) => pathOf(torrent.save_path!, name))
              const others = pathsOf.has(hash) ? pathsOf.get(hash) : []
              pathsOf.set(hash, paths === undefined || others === undefined ? undefined : [...others, ...paths])
            }
            const known = [...pathsOf].flatMap(([hash, paths]) => paths === undefined ? [] : [{ hash, paths }])
            const found = yield* Effect.mapError(link.files(known.flatMap(({ paths }) => paths)), toOffline)
            const files = new Map<string, ReadonlyArray<SeededFile>>()
            let at = 0
            for (const { hash, paths } of known) {
              files.set(hash, found.slice(at, at + paths.length))
              at += paths.length
            }
            return onDiskOf({ torrents: listed.map(({ torrent }) => torrent), files })
          })
      }
    })
  )
}
