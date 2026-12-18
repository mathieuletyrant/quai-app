import type { GrabRelease, HomeOffline, Releases } from "@quai/api"
import { Effect, Option } from "effect"
import { answerKeptMs, AnswersKeptFor, type HomeReads } from "../home/HomeReads.ts"
import {
  isStillDownloading,
  type QueueRecord,
  type ReleaseRecord,
  ReleaseRecords,
  toReleases
} from "../integrations/arr.ts"
import { readJson } from "../integrations/Integration.ts"
import { radarrQueueRowsRead } from "../integrations/radarr.ts"
import { episodesRead, sonarrQueueRowsRead } from "../integrations/sonarr.ts"
import { serviceName } from "../library/TitleReads.ts"

/**
 * An interactive search (GLOSSARY): the releases the indexers have for what a title misses, and
 * grabbing the one picked. The To fix list and a title's page both run it here, each with its own
 * way to say what is wanted and what went wrong.
 */

/** What is searched for: a movie, or episodes of one season, all without their file. */
export type Wanted =
  | { readonly kind: "movie"; readonly movieId: number }
  | {
    readonly kind: "series"
    readonly seriesId: number
    readonly seasonNumber: number
    readonly episodeIds: ReadonlyArray<number>
    /** Every episode a release may bring, when it is more than those searched for: the season's missing ones. */
    readonly missingIds?: ReadonlyArray<number>
  }

/** How the searcher reaches the home, and says what went wrong. */
interface Searcher<E> {
  readonly reads: HomeReads["Service"]
  readonly failed: (message: string) => E
}

/** It asks every indexer: it may take this long, much longer than a read. */
const searchTimeoutMs = 55_000

const serviceOf = (wanted: Wanted) => wanted.kind === "movie" ? "radarr" as const : "sonarr" as const

const searchPath = (wanted: Wanted) =>
  wanted.kind === "movie"
    ? `/api/v3/release?movieId=${wanted.movieId}`
    : wanted.episodeIds.length === 1
    ? `/api/v3/release?episodeId=${wanted.episodeIds[0]}`
    : `/api/v3/release?seriesId=${wanted.seriesId}&seasonNumber=${wanted.seasonNumber}`

const isFor = (wanted: Wanted, { episodeId, movieId }: QueueRecord) =>
  wanted.kind === "movie"
    ? movieId === wanted.movieId
    : typeof episodeId === "number" && wanted.episodeIds.includes(episodeId)

/**
 * Which releases to offer, so that grabbing never replaces a file: for episodes, only those bringing
 * one searched for and nothing but missing ones. `packsLeftOut` counts those that bring one with
 * episodes `onDisk`; a release of other episodes, or that Sonarr matched to none, is neither.
 */
export const offered = (
  wanted: Wanted,
  records: ReadonlyArray<ReleaseRecord>,
  onDisk: ReadonlySet<number>
): { readonly items: ReadonlyArray<ReleaseRecord>; readonly packsLeftOut: number } => {
  if (wanted.kind === "movie") return { items: records, packsLeftOut: 0 }
  const searched = new Set(wanted.episodeIds)
  const missing = new Set([...wanted.episodeIds, ...wanted.missingIds ?? []])
  const bringing = records.flatMap((record) => {
    const ids = (record.mappedEpisodeInfo ?? []).map((info) => info.id)
    return ids.some((id) => id !== undefined && searched.has(id)) ? [{ ids, record }] : []
  })
  return {
    items: bringing.filter(({ ids }) => ids.every((id) => id !== undefined && missing.has(id))).map(({ record }) =>
      record
    ),
    packsLeftOut: bringing.filter(({ ids }) => ids.some((id) => id !== undefined && onDisk.has(id))).length
  }
}

/** The episodes of the season's series with their file; None when Sonarr didn't say. */
const episodesOnDisk = (reads: HomeReads["Service"], wanted: Wanted) =>
  wanted.kind === "movie"
    ? Effect.succeed(Option.some(new Set<number>()))
    : Effect.map(
      reads.read(episodesRead(wanted.seriesId)),
      Option.map((episodes) => new Set(episodes.filter(({ hasFile }) => hasFile === true).map(({ id }) => id)))
    )

/** The releases the indexers have now, accepted ones first, then as Radarr or Sonarr ranks them. */
export const searchReleases = <E>(
  { failed, reads }: Searcher<E>,
  wanted: Wanted
): Effect.Effect<Releases, HomeOffline | E> =>
  Effect.gen(function*() {
    const service = serviceOf(wanted)
    const [body, queue, onDisk] = yield* Effect.all([
      reads.write({ service, method: "GET", path: searchPath(wanted) }, failed, { timeoutMs: searchTimeoutMs }),
      // What a grab would double: not the queue of a minute ago, which a screen may be shown.
      Effect.provideService(
        reads.read(wanted.kind === "movie" ? radarrQueueRowsRead : sonarrQueueRowsRead),
        AnswersKeptFor,
        answerKeptMs
      ),
      episodesOnDisk(reads, wanted)
    ], { concurrency: "unbounded" })
    const records = readJson(ReleaseRecords, body)
    if (Option.isNone(records)) {
      return yield* Effect.fail(failed(`${serviceName[service]} answered something Quai can't read`))
    }
    const { items, packsLeftOut } = offered(wanted, records.value, Option.getOrElse(onDisk, () => new Set<number>()))
    return {
      items: toReleases(items),
      ...(Option.isSome(onDisk) ? { packsLeftOut } : {}),
      ...(Option.isSome(queue)
        ? { downloading: queue.value.records.some((record) => isFor(wanted, record) && isStillDownloading(record)) }
        : {})
    }
  })

/** Grabs the release picked: Radarr or Sonarr sends it to the download client. */
export const grabRelease = <E>(
  { failed, reads }: Searcher<E>,
  wanted: Wanted,
  { guid, indexerId }: GrabRelease
): Effect.Effect<void, HomeOffline | E> =>
  Effect.asVoid(
    reads.write(
      { service: serviceOf(wanted), method: "POST", path: "/api/v3/release", body: { guid, indexerId } },
      failed
    )
  )
