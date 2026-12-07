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
import { HomeReads } from "../home/HomeReads.ts"
import { lookedUpPoster, lookupRead } from "../integrations/arr.ts"
import { downloadCleanerRead, unlinkedCategory } from "../integrations/cleanuparr.ts"
import { finishedTorrentsRead, type TorrentFile, torrentFilesRead } from "../integrations/qbittorrent.ts"
import { radarrGrabsRead, radarrMoviesRead } from "../integrations/radarr.ts"
import { sonarrGrabsRead, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { filesToRead } from "../upcoming/SpaceBack.ts"
import { grabsByHash, libraryHolds, releasesOf } from "../upcoming/SpaceInputs.ts"
import { maxGrabLookbackMs } from "../upcoming/Upcoming.ts"
import { DiskReadings } from "./DiskReadings.ts"
import { posterLookup, seedingOnly } from "./SeedingOnly.ts"

/** Without one of these, nothing is listed: Quai can't be sure what the library holds. */
const needed: ReadonlyArray<SeedingOnlyService> = ["qbittorrent", "radarr", "sonarr"]

/** The services of `unavailable` that Free up space reads, in order. */
const ofSeedingOnly = (services: ReadonlyArray<string>): Array<SeedingOnlyService> =>
  SeedingOnlyService.literals.filter((service) => services.includes(service))

const nothing = (unavailable: ReadonlyArray<SeedingOnlyService>): SeedingOnlyList => ({
  items: [],
  sizeBytes: 0,
  unavailable: [...unavailable]
})

/** The bytes of a torrent's largest file; undefined when it has none. */
const largestOf = (files: ReadonlyArray<TorrentFile>) =>
  files.length === 0 ? undefined : Math.max(...files.map((file) => file.size))

/** "About Time (2013)", "About Time (2013) and Andor · Season 1", "About Time (2013) and 2 more". */
const titlesText = (titles: ReadonlyArray<string>) =>
  titles.length <= 2 ? titles.join(" and ") : `${titles[0]} and ${titles.length - 1} more`

/**
 * Free up space (GLOSSARY): the titles whose torrents only seed (`SeedingOnly.ts`), read when
 * asked, and Remove, which takes the chosen ones out of qBittorrent with their files. Nothing is
 * kept: the list is worked out again each time, and before a removal.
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
      const journal = yield* Journal
      const diskReadings = yield* DiskReadings

      /**
       * The largest file of the torrents `filesToRead` names, by torrent size. One not read is left
       * out: its torrent is then held with those of its size only.
       */
      const largestFiles = (
        torrents: ReadonlyArray<{ readonly hash: string; readonly name: string; readonly size: number }>
      ) =>
        Effect.map(
          Effect.forEach(
            filesToRead(torrents),
            ({ hash, size }) =>
              Effect.map(reads.read(torrentFilesRead(hash)), (files) => {
                const largest = Option.isSome(files) ? largestOf(files.value) : undefined
                return largest === undefined ? [] : [[size, largest] as const]
              }),
            { concurrency: 4 }
          ),
          (found) => new Map(found.flat())
        )

      /** Each title with its poster, when Radarr or Sonarr finds it by name; without, otherwise. */
      const withPosters = (items: ReadonlyArray<SeedingOnlyTitle>) =>
        Effect.forEach(
          items,
          (item) => {
            const lookup = posterLookup(item)
            if (lookup === undefined) return Effect.succeed(item)
            return Effect.map(reads.read(lookupRead(lookup.kind, lookup.term)), (found) => {
              const posterUrl = Option.isSome(found) ? lookedUpPoster(found.value, lookup.year) : undefined
              return posterUrl === undefined ? item : { ...item, posterUrl }
            })
          },
          { concurrency: 4 }
        )

      const list = (asked: { readonly posters: boolean }) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const reached = yield* reads.services
          if (!reached.includes("qbittorrent")) return nothing([])
          const client = yield* reads.all({
            torrents: finishedTorrentsRead,
            cleaner: reached.includes("cleanuparr") ? downloadCleanerRead : null
          })
          if (Option.isNone(client.values.torrents)) return nothing(ofSeedingOnly(client.unavailable))
          const torrents = client.values.torrents.value
          // As far back as Quai looks, not from the oldest torrent: one re-added to qBittorrent (moved from
          // another client, injected again by cross-seed) is newer there than its grab, and a grab missed
          // would list a title the library still holds.
          const since = now - maxGrabLookbackMs
          const library = yield* reads.all({
            movies: radarrMoviesRead,
            series: sonarrSeriesRead,
            radarrGrabs: radarrGrabsRead(since),
            sonarrGrabs: sonarrGrabsRead(since)
          })
          const unavailable = ofSeedingOnly([...client.unavailable, ...library.unavailable])
          if (unavailable.some((service) => needed.includes(service))) return nothing(unavailable)
          const movies = Option.getOrUndefined(library.values.movies)
          const series = Option.getOrUndefined(library.values.series)
          const grabs = {
            radarr: Option.getOrUndefined(library.values.radarrGrabs),
            sonarr: Option.getOrUndefined(library.values.sonarrGrabs)
          }
          const items = seedingOnly({
            torrents,
            largestFiles: yield* largestFiles(torrents),
            grabs: grabsByHash(grabs),
            releases: releasesOf(grabs),
            inLibrary: libraryHolds({ movies, series }),
            movies,
            series,
            unlinkedCategory: Option.getOrUndefined(Option.map(client.values.cleaner, unlinkedCategory)),
            now
          })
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
          const missing = unavailable.filter((service) => needed.includes(service))
          if (missing.length > 0) {
            return yield* Effect.fail(new FreeUpSpaceFailed({ message: `${missing.join(", ")} didn't answer` }))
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
          // Items of one title (a folder whose files weren't read, apart from its file) are one mark.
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
