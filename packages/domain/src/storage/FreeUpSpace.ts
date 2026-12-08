import {
  FreeUpSpaceFailed,
  type HomeOffline,
  type SeedingOnly as SeedingOnlyList,
  SeedingOnlyService,
  type SeedingOnlyTitle,
  type SpaceFreed
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { sizeText } from "../gone/Gone.ts"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { lookedUpPoster, lookupRead } from "../integrations/arr.ts"
import { type FinishedTorrent, finishedTorrentsRead, torrentFilesRead } from "../integrations/qbittorrent.ts"
import { radarrQueueRowsRead } from "../integrations/radarr.ts"
import { sonarrQueueRowsRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { DiskReadings } from "./DiskReadings.ts"
import { posterLookup, type SeededFile, seedingOnly } from "./SeedingOnly.ts"

/** The services of `unavailable` that Free up space reads, in order. */
const ofSeedingOnly = (services: ReadonlyArray<string>): Array<SeedingOnlyService> =>
  SeedingOnlyService.literals.filter((service) => services.includes(service))

const nothing = (unavailable: ReadonlyArray<SeedingOnlyService>): SeedingOnlyList => ({
  items: [],
  sizeBytes: 0,
  unavailable: [...unavailable]
})

/** "About Time (2013)", "About Time (2013) and Andor · Season 1", "About Time (2013) and 2 more". */
const titlesText = (titles: ReadonlyArray<string>) =>
  titles.length <= 2 ? titles.join(" and ") : `${titles[0]} and ${titles.length - 1} more`

/** A file's path on the disk, as qBittorrent has it: its name under the torrent's folder. */
const pathOf = (savePath: string, name: string) => `${savePath.replace(/\/+$/, "")}/${name}`

/** The hashes of the downloads in a queue, lowercase. */
const queuedHashes = (records: ReadonlyArray<{ readonly downloadId?: string | null | undefined }>) =>
  records.flatMap((record) => record.downloadId ? [record.downloadId.toLowerCase()] : [])

/**
 * Free up space (GLOSSARY): the titles whose torrents only seed (`SeedingOnly.ts`), read when
 * asked, and Remove, which takes the chosen ones out of qBittorrent with their files. Quai Home's
 * disk says which files only torrents hold: without the downloads mounted, nothing is listed.
 * Nothing is kept but each torrent's file names: the list is worked out again each time, and
 * before a removal.
 */
export class FreeUpSpace extends Context.Service<FreeUpSpace, {
  /** `posters`: each title's, looked up in Radarr or Sonarr; an app from before them can't read them. */
  readonly list: (asked: { readonly posters: boolean }) => Effect.Effect<SeedingOnlyList, HomeOffline>
  /** Each item whole: its torrents and their files. An id no longer listed is a 404, and nothing goes. */
  readonly remove: (
    ids: ReadonlyArray<string>
  ) => Effect.Effect<SpaceFreed, HomeOffline | FreeUpSpaceFailed | HttpApiError.NotFound>
}>()("quai/FreeUpSpace") {
  static readonly layer = Layer.effect(
    FreeUpSpace,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const journal = yield* Journal
      const diskReadings = yield* DiskReadings

      /**
       * Each finished torrent's file names, by lowercase hash, read once: a torrent's files don't
       * change. A torrent qBittorrent no longer lists is forgotten; one whose files didn't come
       * back is asked again next time, and meanwhile isn't listed.
       */
      const fileNames = new Map<string, ReadonlyArray<string>>()
      const namesOf = (torrents: ReadonlyArray<FinishedTorrent>) =>
        Effect.gen(function*() {
          const listed = new Set(torrents.map((torrent) => torrent.hash.toLowerCase()))
          for (const hash of fileNames.keys()) if (!listed.has(hash)) fileNames.delete(hash)
          const unread = [...listed].filter((hash) => !fileNames.has(hash))
          yield* Effect.forEach(
            unread,
            (hash) =>
              Effect.map(reads.read(torrentFilesRead(hash)), (files) => {
                if (Option.isSome(files)) fileNames.set(hash, files.value.map((file) => file.name))
              }),
            { concurrency: 8, discard: true }
          )
          return fileNames
        })

      /** Each torrent's files on Quai Home's disk, by lowercase hash, in one look. */
      const filesOnDisk = (torrents: ReadonlyArray<FinishedTorrent>) =>
        Effect.gen(function*() {
          const names = yield* namesOf(torrents)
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
          return files
        })

      /**
       * Each lookup's poster (none when the title wasn't found), kept once Radarr or Sonarr
       * answered: a lookup goes on to TMDB or TheTVDB, seconds each, and a title's poster doesn't
       * change. Forgotten once no title listed asks it; one that didn't answer is asked again next time.
       */
      const posters = new Map<string, string | undefined>()

      /** Each title with its poster, when Radarr or Sonarr finds it by name; without, otherwise. */
      const withPosters = (items: ReadonlyArray<SeedingOnlyTitle>) =>
        Effect.gen(function*() {
          const lookups = items.map((item) => {
            const lookup = posterLookup(item)
            return lookup === undefined ? undefined : { ...lookup, key: `${lookup.kind} ${lookup.year} ${lookup.term}` }
          })
          const asked = new Set(lookups.flatMap((lookup) => lookup === undefined ? [] : [lookup.key]))
          for (const key of posters.keys()) if (!asked.has(key)) posters.delete(key)
          return yield* Effect.forEach(
            items,
            (item, index) => {
              const lookup = lookups[index]
              if (lookup === undefined) return Effect.succeed(item)
              const withPoster = (posterUrl: string | undefined) =>
                posterUrl === undefined ? item : { ...item, posterUrl }
              if (posters.has(lookup.key)) return Effect.succeed(withPoster(posters.get(lookup.key)))
              return Effect.map(reads.read(lookupRead(lookup.kind, lookup.term)), (found) => {
                if (Option.isNone(found)) return item
                const posterUrl = lookedUpPoster(found.value, lookup.year)
                posters.set(lookup.key, posterUrl)
                return withPoster(posterUrl)
              })
            },
            { concurrency: 4 }
          )
        })

      const list = (asked: { readonly posters: boolean }) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const reached = yield* reads.services
          if (!reached.includes("qbittorrent")) return nothing([])
          // A download Radarr or Sonarr still has in its queue may wait on an import: each queue is needed.
          const read = yield* reads.all({
            torrents: finishedTorrentsRead,
            radarrQueue: reached.includes("radarr") ? radarrQueueRowsRead : null,
            sonarrQueue: reached.includes("sonarr") ? sonarrQueueRowsRead : null
          })
          const unavailable = ofSeedingOnly(read.unavailable)
          if (unavailable.length > 0 || Option.isNone(read.values.torrents)) return nothing(unavailable)
          const torrents = read.values.torrents.value
          const queued = [read.values.radarrQueue, read.values.sonarrQueue].flatMap((queue) =>
            Option.isSome(queue) ? queuedHashes(queue.value.records) : []
          )
          const items = seedingOnly({ torrents, files: yield* filesOnDisk(torrents), queued: new Set(queued), now })
          return {
            items: asked.posters ? [...yield* withPosters(items)] : [...items],
            sizeBytes: items.reduce((total, item) => total + item.sizeBytes, 0),
            unavailable
          }
        })

      const remove = (ids: ReadonlyArray<string>) =>
        Effect.gen(function*() {
          // Unreached, the list is empty, not unsure: said here, not as ids no longer listed.
          if (!(yield* reads.services).includes("qbittorrent")) {
            return yield* Effect.fail(new FreeUpSpaceFailed({ message: "qbittorrent isn't reached" }))
          }
          const { items, unavailable } = yield* list({ posters: false })
          if (unavailable.length > 0) {
            return yield* Effect.fail(new FreeUpSpaceFailed({ message: `${unavailable.join(", ")} didn't answer` }))
          }
          const chosen = [...new Set(ids)].map((id) => items.find((item) => item.id === id))
          if (chosen.some((item) => item === undefined)) return yield* Effect.fail(new HttpApiError.NotFound())
          const titles = chosen.flatMap((item) => item === undefined ? [] : [item])
          const hashes = titles.flatMap((item) => item.torrents.map((torrent) => torrent.hash))
          const sizeBytes = titles.reduce((total, item) => total + item.sizeBytes, 0)
          yield* journal.outcome(
            {
              level: "info",
              source: "qbittorrent",
              kind: "storage.freeUpSpace",
              text: `Removed ${hashes.length} torrent${hashes.length === 1 ? "" : "s"} that only seeded: ${
                titlesText(titles.map((item) => item.title))
              } · ${sizeText(sizeBytes)} back`
            },
            // qBittorrent takes a form, which Quai Home makes of the body; with the files, what frees the space.
            reads.write({
              service: "qbittorrent",
              method: "POST",
              path: "/api/v2/torrents/delete",
              body: { hashes: hashes.join("|"), deleteFiles: "true" }
            }, (message) => new FreeUpSpaceFailed({ message }))
          )
          // Each title a gone mark, on every media disk: Quai can't tell which disk qBittorrent keeps it on.
          // Items of one title (two of its releases, each with its cross-seeds) are one mark.
          const at = yield* Clock.currentTimeMillis
          const byTitle = new Map<string, number>()
          for (const item of titles) byTitle.set(item.title, (byTitle.get(item.title) ?? 0) + item.sizeBytes)
          yield* Effect.forEach(
            byTitle,
            ([title, bytes]) =>
              diskReadings.gone({ service: "qbittorrent", at, title, detail: "Free up space", bytes }),
            { discard: true }
          )
          return { torrents: hashes.length, sizeBytes }
        })

      return { list, remove }
    })
  )
}
