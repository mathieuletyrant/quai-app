import {
  DownloadClientService,
  FreeUpSpaceFailed,
  type HomeOffline,
  type SeedingOnly as SeedingOnlyList,
  SeedingOnlyService,
  type SeedingOnlyTitle,
  type SpaceFreed
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule } from "effect"
import { HttpApiError } from "effect/http-api"
import { sizeText } from "../gone/Gone.ts"
import { HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { workedOutList, type WorkingOut } from "../home/WorkedOutList.ts"
import { lookedUpPoster, lookupRead } from "../integrations/arr.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import { type FreeingClient, freeingClientOf } from "../integrations/downloadClients.ts"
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

/** How often Quai Home works out what only seeds, so the app shows it at once. */
export const seedingOnlyCheckedEvery = "15 minutes"
const seedingOnlyCheckedEveryMs = 15 * 60_000

/** What an app asks of the list beyond its items: each field one an app from before it can't read. */
type Asked = {
  readonly posters: boolean
  readonly checkedAt: boolean
  readonly since: boolean
  readonly seedTime: boolean
}

/** A title as the app asked it: without its poster or its torrents' seed time, for an app that can't read them. */
const titleAsAsked = ({ posterUrl, torrents, ...title }: SeedingOnlyTitle, asked: Asked): SeedingOnlyTitle => ({
  ...title,
  ...(asked.posters && posterUrl !== undefined ? { posterUrl } : {}),
  torrents: asked.seedTime ? torrents : torrents.map(({ seedingSeconds: _, ...torrent }) => torrent)
})

/**
 * The list as the app asked it: without the posters, the seed times, the time of its check or
 * since when, for an app that can't read them.
 */
const asAsked = ({ checkedAt, unavailableSince, ...list }: SeedingOnlyList, asked: Asked): SeedingOnlyList => ({
  ...list,
  items: list.items.map((item) => titleAsAsked(item, asked)),
  ...(asked.checkedAt && checkedAt !== undefined ? { checkedAt } : {}),
  ...(asked.since && unavailableSince !== undefined ? { unavailableSince } : {})
})

/** The list as last worked out, and whether a download client was reached for it. */
export interface SeedingOnlyWorkedOut {
  readonly list: SeedingOnlyList
  readonly reached: boolean
}

/**
 * This working out, or, when a service didn't answer it (nothing is listed: Quai can't be sure),
 * the titles of the last one (GLOSSARY: worked-out list), with since when each is silent.
 * Without a download client, nothing is kept; after a removal (`change`), no title: the last one may
 * hold what was just removed.
 */
export const carryOverSeedingOnly = (
  before: SeedingOnlyWorkedOut | undefined,
  next: SeedingOnlyWorkedOut,
  at: { readonly startedAt: number; readonly why: WorkingOut }
): SeedingOnlyWorkedOut => {
  const { startedAt, why } = at
  if (next.list.unavailable.length === 0 || !next.reached) return next
  const sinceBefore = new Map((before?.list.unavailableSince ?? []).map((entry) => [entry.service, entry.since]))
  const unavailableSince = next.list.unavailable.map((service) => ({
    service,
    since: sinceBefore.get(service) ?? Math.floor(startedAt / 1000)
  }))
  const kept = before?.reached === true && next.list.items.length === 0 && why !== "change" ? before.list : next.list
  return { reached: true, list: { ...next.list, items: kept.items, sizeBytes: kept.sizeBytes, unavailableSince } }
}

/** "About Time (2013)", "About Time (2013) and Andor · Season 1", "About Time (2013) and 2 more". */
const titlesText = (titles: ReadonlyArray<string>) =>
  titles.length <= 2 ? titles.join(" and ") : `${titles[0]} and ${titles.length - 1} more`

/** A file's path on the disk, as the download client has it: its name under the torrent's folder. */
const pathOf = (savePath: string, name: string) => `${savePath.replace(/\/+$/, "")}/${name}`

/** The hashes of the downloads in a queue, lowercase. */
const queuedHashes = (records: ReadonlyArray<{ readonly downloadId?: string | null | undefined }>) =>
  records.flatMap((record) => record.downloadId ? [record.downloadId.toLowerCase()] : [])

/**
 * Free up space (GLOSSARY): the titles whose torrents only seed (`SeedingOnly.ts`), and Remove,
 * which takes the chosen ones out of the download client with their files. Quai Home's disk says which
 * files only torrents hold: without the downloads mounted, nothing is listed. The list is a
 * worked-out list, every 15 minutes with its posters, served as it is: each title's lookup takes
 * seconds. It is worked out again on a pull, after a removal, and once a download client is reached or
 * no longer; a removal reads it anew first. Only with a client that seeds and removes with the files
 * (`FreeingClient`): with another (rTorrent), as without one, nothing is listed.
 */
export class FreeUpSpace extends Context.Service<FreeUpSpace, {
  /** Works out the list, with its posters, and keeps it to serve. Never fails: offline, next time. */
  readonly check: Effect.Effect<void>
  /**
   * `posters`: each title's, looked up in Radarr or Sonarr; an app from before them can't read them.
   * `now`: worked out now (a pull), not the list kept. `checkedAt`: when it was worked out;
   * `since`: since when a service that didn't answer is silent; `seedTime`: each torrent's
   * (GLOSSARY: seed time). An app from before them can't read them.
   */
  readonly list: (asked: Asked & { readonly now: boolean }) => Effect.Effect<SeedingOnlyList, HomeOffline>
  /** Each item whole: its torrents and their files. An id no longer listed is a 404, and nothing goes. */
  readonly remove: (
    ids: ReadonlyArray<string>
  ) => Effect.Effect<SpaceFreed, HomeOffline | FreeUpSpaceFailed | HttpApiError.NotFound>
}>()("quai/FreeUpSpace") {
  static readonly make = Effect.gen(function*() {
    const reads = yield* HomeReads
    const link = yield* HomeLink
    const journal = yield* Journal
    const diskReadings = yield* DiskReadings

    /**
     * Each finished torrent's file names, by lowercase hash, read once: a torrent's files don't
     * change. A torrent the client no longer lists is forgotten; one whose files didn't come
     * back is asked again next time, and meanwhile isn't listed.
     */
    const fileNames = new Map<string, ReadonlyArray<string>>()
    const namesOf = (client: FreeingClient, torrents: ReadonlyArray<FinishedTorrent>) =>
      Effect.gen(function*() {
        const listed = new Set(torrents.map((torrent) => torrent.hash.toLowerCase()))
        for (const hash of fileNames.keys()) if (!listed.has(hash)) fileNames.delete(hash)
        const unread = [...listed].filter((hash) => !fileNames.has(hash))
        yield* Effect.forEach(
          unread,
          (hash) =>
            Effect.map(reads.read(client.seeding.filesRead(hash)), (files) => {
              if (Option.isSome(files)) fileNames.set(hash, files.value.map((file) => file.name))
            }),
          { concurrency: 8, discard: true }
        )
        return fileNames
      })

    /** Each torrent's files on Quai Home's disk, by lowercase hash, in one look. */
    const filesOnDisk = (client: FreeingClient, torrents: ReadonlyArray<FinishedTorrent>) =>
      Effect.gen(function*() {
        const names = yield* namesOf(client, torrents)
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

    /** Each title with its poster, when Radarr or Sonarr (reached) finds it by name; without, otherwise. */
    const withPosters = (items: ReadonlyArray<SeedingOnlyTitle>, reached: ReadonlyArray<string>) =>
      Effect.gen(function*() {
        const lookups = items.map((item) => {
          const lookup = posterLookup(item)
          // A movie is looked up in Radarr, a series in Sonarr: one Quai Home doesn't reach, no poster.
          if (lookup === undefined || !reached.includes(lookup.kind === "movie" ? "radarr" : "sonarr")) return undefined
          return { ...lookup, key: `${lookup.kind} ${lookup.year} ${lookup.term}` }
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

    const workOut = (asked: { readonly posters: boolean }) =>
      Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const reached = yield* reads.services
        const client = freeingClientOf(reached)
        if (client === undefined) return { ...nothing([]), checkedAt: now }
        // A download Radarr or Sonarr still has in its queue may wait on an import: each queue is needed.
        const read = yield* reads.all({
          torrents: client.seeding.finishedRead,
          radarrQueue: reached.includes("radarr") ? radarrQueueRowsRead : null,
          sonarrQueue: reached.includes("sonarr") ? sonarrQueueRowsRead : null
        })
        const unavailable = ofSeedingOnly(read.unavailable)
        if (unavailable.length > 0 || Option.isNone(read.values.torrents)) {
          return { ...nothing(unavailable), checkedAt: now }
        }
        const torrents = read.values.torrents.value
        const queued = [read.values.radarrQueue, read.values.sonarrQueue].flatMap((queue) =>
          Option.isSome(queue) ? queuedHashes(queue.value.records) : []
        )
        const items = seedingOnly({
          torrents,
          files: yield* filesOnDisk(client, torrents),
          queued: new Set(queued),
          now
        })
        return {
          items: asked.posters ? [...yield* withPosters(items, reached)] : [...items],
          sizeBytes: items.reduce((total, item) => total + item.sizeBytes, 0),
          unavailable,
          checkedAt: now
        }
      })

    /** The list worked out with its posters, kept to serve (GLOSSARY: worked-out list). */
    const kept = yield* workedOutList<SeedingOnlyWorkedOut, HomeOffline, never>({
      everyMs: seedingOnlyCheckedEveryMs,
      workOut: (why, before, startedAt) =>
        Effect.gen(function*() {
          // A pull reads again what was read a moment ago: what it pulls for may be there.
          if (why === "pull") {
            yield* Effect.forEach(
              [...DownloadClientService.literals, "radarr", "sonarr"] as const,
              (service) => reads.forget(service)
            )
          }
          const reached = freeingClientOf(yield* reads.services) !== undefined
          const list = yield* workOut({ posters: true })
          return carryOverSeedingOnly(before?.value, { list, reached }, { startedAt, why })
        })
    })
    const list = (asked: Asked & { readonly now: boolean }) =>
      Effect.gen(function*() {
        const reached = freeingClientOf(yield* reads.services) !== undefined
        const last = (yield* kept.latest({ pull: asked.now })).value
        // A download client reached since, or no longer: the list kept can't say.
        const served = last.reached === reached ? last : yield* kept.workOut("change")
        return asAsked(served.list, asked)
      })
    const check = kept.workOut("check").pipe(
      Effect.asVoid,
      Effect.catch((error) => Effect.logDebug(`seeding only not worked out: ${error.message}`))
    )
    const remove = (ids: ReadonlyArray<string>) =>
      kept.changing(Effect.gen(function*() {
        // Unreached, the list is empty, not unsure: said here, not as ids no longer listed.
        const client = freeingClientOf(yield* reads.services)
        if (client === undefined) {
          return yield* Effect.fail(
            new FreeUpSpaceFailed({ message: "no download client that can remove torrents is reached" })
          )
        }
        const { items, unavailable } = yield* workOut({ posters: false })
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
            source: client.service,
            kind: "storage.freeUpSpace",
            text: `Removed ${hashes.length} torrent${hashes.length === 1 ? "" : "s"} that only seeded: ${
              titlesText(titles.map((item) => item.title))
            } · ${sizeText(sizeBytes)} back`
          },
          // With the files: what frees the space.
          Effect.flatMap(
            reads.write(client.removal.call(hashes), (message) => new FreeUpSpaceFailed({ message })),
            (answer) => {
              const refusal = client.removal.refusal(answer)
              return refusal === undefined ? Effect.void : Effect.fail(new FreeUpSpaceFailed({ message: refusal }))
            }
          )
        )
        // Each title a gone mark, on every media disk: Quai can't tell which disk the client keeps it on.
        // Items of one title (two of its releases, each with its cross-seeds) are one mark.
        const at = yield* Clock.currentTimeMillis
        const byTitle = new Map<string, number>()
        for (const item of titles) byTitle.set(item.title, (byTitle.get(item.title) ?? 0) + item.sizeBytes)
        yield* Effect.forEach(
          byTitle,
          ([title, bytes]) => diskReadings.gone({ service: client.service, at, title, detail: "Free up space", bytes }),
          { discard: true }
        )
        return { torrents: hashes.length, sizeBytes }
      }))

    return { check, list, remove }
  })

  /** Without its own loop: tests call `check` themselves. */
  static readonly layerWithoutLoop = Layer.effect(FreeUpSpace, FreeUpSpace.make)

  /** Worked out at once, then every 15 minutes. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(FreeUpSpace), (freeUpSpace) =>
      freeUpSpace.check.pipe(
        Effect.catchCause((cause) => Effect.logError("seeding only not worked out", cause)),
        Effect.repeat(Schedule.spaced(seedingOnlyCheckedEvery)),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(FreeUpSpace.layerWithoutLoop))
}
