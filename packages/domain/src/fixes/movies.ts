import { InvalidFix, say } from "@quai/api"
import { Effect, Option, Result } from "effect"
import type { Read } from "../home/HomeReads.ts"
import {
  echoed,
  epochSeconds,
  fileOf,
  grabbedSince,
  isImportBlocked,
  knownYear,
  latestGrabs,
  posterOf,
  queueMessages,
  QueuePage,
  type QueueRecord
} from "../integrations/arr.ts"
import {
  deleteMovie,
  type MissingMovie,
  monitorMovie,
  RadarrGrabs,
  radarrGrabsRead,
  RadarrMissing,
  radarrMissingPath,
  type RadarrMovie,
  radarrMoviesRead,
  radarrQueuePath,
  searchMovie
} from "../integrations/radarr.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { type Detected, noSourceAfterMs } from "./Detected.ts"
import * as FixId from "./FixId.ts"
import {
  type ImportCommandFile,
  importFileOf,
  type ImportInput,
  type MediaFixes,
  type QueuedMedia
} from "./MediaFixes.ts"
import { grabsLookedBackFrom, slowly } from "./WorkedOut.ts"

/** What a movie's problem acts on: its blocked download, the movie without a source, or not monitored. */
export type MovieTarget =
  | {
    readonly kind: "movie"
    readonly _tag: "Queue"
    readonly queueId: number
    readonly downloadId: string | undefined
    readonly movieId: number | undefined
  }
  | { readonly kind: "movie"; readonly _tag: "Missing"; readonly movieId: number }
  | { readonly kind: "movie"; readonly _tag: "NotMonitored"; readonly movieId: number }

/** When the movie became something Radarr searches for: its minimum availability, never before it was added. */
export const availableSince = (movie: MissingMovie): number | undefined => {
  const added = epochSeconds(movie.added)
  const dates = movie.minimumAvailability === "announced"
    ? []
    : movie.minimumAvailability === "inCinemas"
    ? [movie.inCinemas]
    : [movie.digitalRelease, movie.physicalRelease]
  const released = dates.map(epochSeconds).filter((date): date is number => date !== undefined)
  const availableAt = released.length === 0 ? undefined : Math.min(...released)
  if (added === undefined) return availableAt
  return availableAt === undefined ? added : Math.max(added, availableAt)
}

/** A download in Radarr's queue: its movie, or the release when Radarr doesn't know which movie it is. */
export const queuedMovie = (records: ReadonlyArray<QueueRecord>): QueuedMedia => {
  const record = records[0]
  const movie = record?.movie
  // Its id only with its movie: a release Radarr couldn't place has no title to open.
  const movieId = movie === undefined ? undefined : record?.movieId ?? undefined
  return {
    title: movie?.title ?? record?.title ?? say({ en: "Unknown download", fr: "Téléchargement inconnu" }),
    year: knownYear(movie?.year),
    posterUrl: posterOf(movie?.images),
    libraryId: movieId === undefined ? undefined : LibraryId.movie(movieId),
    messages: record === undefined ? [] : queueMessages(record)
  }
}

/** Radarr's queue, with the movies. */
export const radarrQueue: Read<typeof QueuePage.Type> = { service: "radarr", path: radarrQueuePath, schema: QueuePage }

/** A finished download Radarr won't import. Import anyway needs the movie, and no file for it yet. */
export const blockedMovie = (record: QueueRecord): Detected<MovieTarget> => {
  const { title, year, posterUrl, messages } = queuedMovie([record])
  const movie = record.movie
  const since = epochSeconds(record.added)
  const movieId = record.movieId ?? undefined
  const importable = movieId !== undefined && movie !== undefined && movie.hasFile !== true
  return {
    fix: {
      id: FixId.blocked("radarr", record.id),
      kind: "importBlocked",
      service: "radarr",
      title,
      ...(year === undefined ? {} : { year }),
      ...(posterUrl === undefined ? {} : { posterUrl }),
      reason: messages[0] ?? say({ en: "Waiting for a manual import", fr: "En attente d'un import manuel" }),
      ...(since === undefined ? {} : { since }),
      actions: importable ? ["importAnyway", "remove"] : ["remove"],
      download: {
        release: record.title ?? "",
        messages,
        ...(record.downloadClient ? { downloadClient: record.downloadClient } : {})
      }
    },
    target: { kind: "movie", _tag: "Queue", queueId: record.id, downloadId: record.downloadId ?? undefined, movieId }
  }
}

/**
 * Monitored movies Radarr considers available, still without a file, with nothing in the queue and
 * no grab since they became available, for over 2 hours.
 */
export const moviesWithoutSource = (
  missing: ReadonlyArray<MissingMovie>,
  queue: ReadonlyArray<QueueRecord>,
  grabs: typeof RadarrGrabs.Type,
  nowMs: number
): ReadonlyArray<Detected<MovieTarget>> => {
  const queued = new Set(
    queue.flatMap((record) => record.movieId === undefined || record.movieId === null ? [] : [record.movieId])
  )
  const grabbed = latestGrabs(grabs, (grab) => grab.movieId)
  return missing.flatMap((movie): ReadonlyArray<Detected<MovieTarget>> => {
    if (movie.hasFile === true || movie.monitored === false || movie.isAvailable !== true || queued.has(movie.id)) {
      return []
    }
    const since = availableSince(movie)
    if (since === undefined || nowMs - since * 1000 < noSourceAfterMs) return []
    if (grabbedSince(grabbed, movie.id, since)) return []
    const year = knownYear(movie.year)
    const posterUrl = posterOf(movie.images)
    const added = epochSeconds(movie.added)
    return [{
      fix: {
        id: FixId.missingMovie(movie.id),
        kind: "noSource",
        service: "radarr",
        title: movie.title,
        ...(year === undefined ? {} : { year }),
        ...(posterUrl === undefined ? {} : { posterUrl }),
        reason: added !== undefined && since > added
          ? say({ en: "No release grabbed since it came out", fr: "Aucune release récupérée depuis sa sortie" })
          : say({ en: "No release grabbed since it was added", fr: "Aucune release récupérée depuis son ajout" }),
        since,
        actions: ["searchReleases", "ignoreAndWait"],
        missing: { episodes: [] }
      },
      target: { kind: "movie", _tag: "Missing", movieId: movie.id }
    }]
  })
}

/**
 * Movies Radarr doesn't monitor, without a file, that nothing downloads: Radarr will never get
 * them. One a cleanup unmonitored after deleting its file is one too: what Radarr lists it keeps.
 */
export const moviesNotMonitored = (
  movies: ReadonlyArray<RadarrMovie>,
  queue: ReadonlyArray<QueueRecord>
): ReadonlyArray<Detected<MovieTarget>> => {
  const queued = new Set(
    queue.flatMap((record) => record.movieId === undefined || record.movieId === null ? [] : [record.movieId])
  )
  return movies.flatMap((movie): ReadonlyArray<Detected<MovieTarget>> => {
    if (movie.monitored !== false || movie.hasFile === true || queued.has(movie.id)) return []
    const year = knownYear(movie.year)
    const posterUrl = posterOf(movie.images)
    const since = epochSeconds(movie.added)
    return [{
      fix: {
        id: FixId.notMonitoredMovie(movie.id),
        kind: "notMonitored",
        service: "radarr",
        title: movie.title,
        ...(year === undefined ? {} : { year }),
        ...(posterUrl === undefined ? {} : { posterUrl }),
        reason: say({
          en: "Not monitored: Radarr won't download it",
          fr: "Non surveillé\u00a0: Radarr ne le téléchargera pas"
        }),
        ...(since === undefined ? {} : { since }),
        actions: ["monitor", "delete", "letGo"]
      },
      target: { kind: "movie", _tag: "NotMonitored", movieId: movie.id }
    }]
  })
}

/** Each file is the movie Radarr matched it to, or the download's; never over a file already there. */
export const movieImportFiles = (
  { downloadId, rows, target }: ImportInput<MovieTarget>
): Result.Result<ReadonlyArray<ImportCommandFile>, InvalidFix> => {
  const files: Array<ImportCommandFile> = []
  for (const row of rows) {
    const movieId = row.movie?.id ?? target.movieId
    if (movieId === undefined) {
      return Result.fail(
        new InvalidFix({
          message: say({
            en: `Radarr doesn't know which movie ${fileOf(row)} is`,
            fr: `Radarr ne sait pas de quel film est ${fileOf(row)}`
          })
        })
      )
    }
    // Importing over a file would replace it: the owner's rule is no upgrades.
    if (row.movie?.hasFile === true) {
      return Result.fail(
        new InvalidFix({ message: say({ en: "This movie already has a file", fr: "Ce film a déjà un fichier" }) })
      )
    }
    files.push({ path: row.path!, movieId, downloadId, ...echoed(row) })
  }
  return Result.succeed(files)
}

/** The To fix list's movies: Radarr's. */
export const movies: MediaFixes<MovieTarget> = {
  kind: "movie",
  service: "radarr",
  queue: radarrQueue,
  queued: queuedMovie,
  detect: (reads, nowMs) =>
    Effect.map(
      Effect.all([
        reads.read(radarrQueue),
        // What's missing, the grabs and the library move least: read as old as To fix allows.
        slowly(reads.all({
          missing: { service: "radarr", path: radarrMissingPath, schema: RadarrMissing },
          grabs: radarrGrabsRead(grabsLookedBackFrom(nowMs)),
          movies: radarrMoviesRead
        }))
      ], { concurrency: "unbounded" }),
      ([queue, { values }]) =>
        // The rules need every read.
        Option.map(
          Option.all([queue, values.missing, values.grabs, values.movies]),
          ([queue, missing, grabs, movies]) => [
            ...queue.records.filter(isImportBlocked).map(blockedMovie),
            ...moviesWithoutSource(missing.records, queue.records, grabs, nowMs),
            ...moviesNotMonitored(movies, queue.records)
          ]
        )
    ),
  importHints: () => "",
  importFile: (row) => importFileOf(row, [], false),
  choices: () => Effect.succeed([]),
  importFiles: movieImportFiles,
  // It has no file to delete.
  delete: (target) => [deleteMovie(target.movieId, { files: false })],
  // Monitored, Radarr only grabs what its RSS brings next: the search finds what is already out.
  monitor: (target, seasons) =>
    seasons.length > 0
      ? Result.fail(
        new InvalidFix({ message: say({ en: "A movie has no seasons", fr: "Un film n'a pas de saisons" }) })
      )
      : Result.succeed([
        monitorMovie(target.movieId),
        searchMovie(target.movieId)
      ])
}
