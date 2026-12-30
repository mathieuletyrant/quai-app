import type { HomeOffline } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { ClientAnswers } from "../integrations/ClientAnswers.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeedingClient } from "../integrations/downloadClients.ts"
import { type OnDisk, onDiskOf, type SeededFile } from "./Copies.ts"

/** The finished torrents of the home's download clients, as each answered. */
export class Finished extends ClientAnswers<ReadonlyArray<FinishedTorrent>, SeedingClient> {
  /** Those of the clients that answered. A silent one may seed the very files another's torrent does: see `all`. */
  get torrents(): ReadonlyArray<FinishedTorrent> {
    return this.answered.flatMap(({ answer }) => answer)
  }

  /** Every client's; none while one of them didn't answer: Quai can't be sure. */
  get all(): Option.Option<ReadonlyArray<FinishedTorrent>> {
    return this.silent.length > 0 ? Option.none() : Option.some(this.torrents)
  }
}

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
        finished.answered.flatMap(({ answer, client }) =>
          answer.map((torrent) => {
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
          Effect.map(
            ClientAnswers.ask(clients, (client) => reads.read(client.seeding.finishedRead)),
            (each) => new Finished(each)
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
