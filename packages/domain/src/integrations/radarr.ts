import type { LibraryItem, SearchResult } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import type { FlowEvent } from "../flows/Events.ts"
import { knownId, movieKey } from "../flows/Events.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import { HomeReads, type Read, slowAnswerKeptMs } from "../home/HomeReads.ts"
import { Journal } from "../journal/Journal.ts"
import { AddedToPick } from "../library/AddedToPick.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { type Arrival, DiskReadings } from "../storage/DiskReadings.ts"
import {
  ArrFiles,
  ArrImage,
  ArrImports,
  arrLibrary,
  ArrRating,
  epochSeconds,
  grabMetadata,
  GrabRelease,
  grabsSincePath,
  importBlockedDetail,
  importedEvent,
  knownYear,
  lookedUpTitle,
  lookupRead,
  posterOf,
  qualityName,
  queuePageSize,
  ratingOf,
  runtimeAndGenres
} from "./arr.ts"
import { type HistoryRecord, historyWatcher, releaseOf, webhookEventOf } from "./arrHistory.ts"
import type { Integration, TitleDeleted } from "./Integration.ts"
import type { LibraryServiceApi, TitleEdit } from "./libraryService.ts"

const Movie = Schema.Struct({
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  tmdbId: Schema.Number,
  imdbId: Schema.optional(Schema.NullOr(Schema.String))
})

/** The Radarr webhook payload, only the fields Quai reads. Unknown event types are kept as-is. */
export const RadarrWebhook = Schema.Struct({
  eventType: Schema.String,
  movie: Schema.optional(Movie),
  movieFile: Schema.optional(Schema.Struct({ size: Schema.optional(Schema.Number) })),
  release: Schema.optional(GrabRelease),
  downloadId: Schema.optional(Schema.String)
})
export type RadarrWebhook = typeof RadarrWebhook.Type

const titleOf = (movie: typeof Movie.Type) => movie.title

/** Radarr's events in the catalog's terms. Events Quai doesn't follow give nothing. */
export const radarrEvents = (payload: RadarrWebhook): ReadonlyArray<FlowEvent> => {
  const movie = payload.movie
  if (movie === undefined) return []
  const subject = {
    kind: "media" as const,
    key: movieKey(movie.tmdbId),
    title: titleOf(movie),
    mediaType: "movie" as const,
    lookup: {
      _tag: "Movie" as const,
      tmdbId: movie.tmdbId,
      ...(knownId(movie.imdbId) === undefined ? {} : { imdbId: movie.imdbId! }),
      title: movie.title
    }
  }
  switch (payload.eventType) {
    case "MovieAdded":
      return [{ type: "media.added", subject }]
    case "Grab":
      return payload.downloadId === undefined
        ? []
        : [{ type: "media.grabbed", subject, downloadId: payload.downloadId.toLowerCase(), ...grabMetadata(payload) }]
    case "Download":
      return [{ type: "media.imported", subject }]
    case "ManualInteractionRequired":
      return [{ type: "media.importBlocked", subject, values: { detail: importBlockedDetail } }]
    default:
      return []
  }
}

export const decodeRadarrWebhook = Schema.decodeUnknownEffect(RadarrWebhook)

/**
 * The events of Radarr's history rows, read in place of its webhook (arrHistory.ts): each grab and
 * import as the webhook's payload would have said it. A row without its movie or its download gives nothing.
 */
export const radarrHistoryEvents = (rows: ReadonlyArray<HistoryRecord>): ReadonlyArray<FlowEvent> =>
  rows.flatMap((row) => {
    const eventType = webhookEventOf(row)
    if (eventType === undefined || row.movie === undefined || !row.downloadId) return []
    return radarrEvents({ eventType, movie: row.movie, downloadId: row.downloadId, release: releaseOf(row) })
  })

/** A movie deleted in Radarr (`MovieDelete`, with its files or not); none for any other event. */
export const radarrDeletion = (payload: RadarrWebhook): TitleDeleted | undefined =>
  payload.eventType !== "MovieDelete" || payload.movie === undefined
    ? undefined
    : { _tag: "TitleDeleted", titleKey: movieKey(payload.movie.tmdbId) }

/** A movie's file imported, as its disk mark; none for any other event. */
export const radarrArrival = (payload: RadarrWebhook, at: number): Arrival | undefined =>
  payload.eventType !== "Download" || payload.movie === undefined ? undefined : {
    service: "radarr",
    titleKey: movieKey(payload.movie.tmdbId),
    title: titleOf(payload.movie),
    at,
    bytes: payload.movieFile?.size ?? 0
  }

/** A movie by its TMDB id, for Radarr's own verdict on it ("Missing" or "Not Available") and whether it monitors it. */
export const movieAvailabilityRead = (
  tmdbId: number
): Read<
  ReadonlyArray<{ readonly isAvailable?: boolean | undefined; readonly monitored?: boolean | undefined }>
> => ({
  service: "radarr",
  path: `/api/v3/movie?tmdbId=${tmdbId}`,
  schema: Schema.Array(Schema.Struct({
    isAvailable: Schema.optional(Schema.Boolean),
    monitored: Schema.optional(Schema.Boolean)
  }))
})

/**
 * Radarr pushes: added, grabbed, imported and deleted come by webhook (an import is a disk mark too). It has no actions yet. A movie added
 * before it is out (Radarr lists it "Not Available") starts nothing: Radarr won't search it until
 * then, and its grab starts the activity on the day. Nor does one added not monitored (Add):
 * nothing searches it until it is monitored. Nor one added with nothing searched (`AddedToPick`: an
 * interactive search, or none): its grab starts the activity. When Radarr can't say, the activity starts.
 * With no webhook to Quai Home (GLOSSARY: No webhook), its history is read instead, every minute.
 */
export const radarr = Effect.gen(function*() {
  const reads = yield* HomeReads
  const readings = yield* DiskReadings
  const journal = yield* Journal
  const toPick = yield* AddedToPick

  const notSearchedYet = (tmdbId: number) =>
    reads.read(movieAvailabilityRead(tmdbId)).pipe(
      Effect.map(Option.match({
        onNone: () => false,
        onSome: (movies) => movies[0]?.isAvailable === false || movies[0]?.monitored === false
      })),
      Effect.catchTag("HomeOffline", () => Effect.succeed(false))
    )

  const integration: Integration = {
    service: "radarr",
    webhook: {
      read: (body) =>
        Effect.gen(function*() {
          const payload = yield* decodeRadarrWebhook(body)
          const arrival = radarrArrival(payload, yield* Clock.currentTimeMillis)
          if (arrival !== undefined) yield* readings.arrived(arrival)
          const deleted = radarrDeletion(payload)
          if (deleted !== undefined) return [deleted]
          const events = radarrEvents(payload)
          if (payload.eventType !== "MovieAdded" || payload.movie === undefined) return events
          if (yield* toPick.take(payload.movie.tmdbId)) return []
          return (yield* notSearchedYet(payload.movie.tmdbId)) ? [] : events
        })
    },
    watcher: historyWatcher(journal, "radarr", radarrHistoryEvents),
    actions: {}
  }
  return integration
})

// The library: `GET /api/v3/movie`, read once when the app asks.

const LibraryMovie = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  /** The title in its own language ("About Time" for "Il était temps"): release names often use it. */
  originalTitle: Schema.optional(Schema.String),
  year: Schema.optional(Schema.Number),
  tmdbId: Schema.Number,
  /** The movie's page in Radarr's web UI is `/movie/<titleSlug>`. */
  titleSlug: Schema.optional(Schema.String),
  added: Schema.optional(Schema.String),
  hasFile: Schema.optional(Schema.Boolean),
  monitored: Schema.optional(Schema.Boolean),
  /** Radarr's own verdict: past its minimum availability. False is its "Not Available". */
  isAvailable: Schema.optional(Schema.Boolean),
  digitalRelease: Schema.optional(Schema.String),
  physicalRelease: Schema.optional(Schema.String),
  sizeOnDisk: Schema.optional(Schema.Number),
  /** Its file: the name it was imported under (often the release's), its bytes and its quality. */
  movieFile: Schema.optional(Schema.Struct({
    relativePath: Schema.optional(Schema.String),
    size: Schema.optional(Schema.Number),
    quality: Schema.optional(Schema.Unknown)
  })),
  /** Minutes, 0 when unknown. */
  runtime: Schema.optional(Schema.Number),
  genres: Schema.optional(Schema.Array(Schema.String)),
  overview: Schema.optional(Schema.String),
  images: Schema.optional(Schema.Array(ArrImage)),
  ratings: Schema.optional(Schema.NullOr(Schema.Struct({ tmdb: Schema.optional(Schema.NullOr(ArrRating)) }))),
  /** The collection it is part of, by TMDB's id: absent, or an id of 0, for a movie in none. */
  collection: Schema.optional(Schema.NullOr(Schema.Struct({
    title: Schema.optional(Schema.NullOr(Schema.String)),
    tmdbId: Schema.optional(Schema.Number)
  }))),
  // How it was added: a title added next gets the same (AddTitle.ts).
  qualityProfileId: Schema.optional(Schema.Number),
  rootFolderPath: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(Schema.Number)),
  minimumAvailability: Schema.optional(Schema.String)
})
export const RadarrMovies = Schema.Array(LibraryMovie)
export type RadarrMovie = typeof LibraryMovie.Type

/** A movie Radarr's lookup found: as its library lists one, with an id only when it holds it. */
export const FoundMovie = Schema.Struct({ ...LibraryMovie.fields, id: Schema.optional(Schema.Number) })
export const FoundMovies = Schema.Array(FoundMovie)
export type FoundMovie = typeof FoundMovie.Type

/** Radarr's lookup of one movie by TMDB id: a 404 when TMDB doesn't know it. */
export const movieLookupPath = (tmdbId: number) => `/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`

/** The *Search*'s movies: Radarr's lookup of the words typed. */
export const movieSearchRead = (query: string) => lookupRead("movie", query, FoundMovies)

/** A movie the *Search* found: in the library once Radarr holds it, else free to add. */
export const foundMovie = (movie: FoundMovie): SearchResult => ({
  kind: "movie",
  tmdbId: movie.tmdbId,
  ...lookedUpTitle(movie, ratingOf(movie.ratings?.tmdb?.value, movie.ratings?.tmdb?.votes)),
  state: movie.id !== undefined && movie.id > 0 ? "available" : "requestable"
})

/** Every movie: the library, the posters of Reclaimerr's deletions, Upcoming's space back. */
export const radarrMoviesRead: Read<typeof RadarrMovies.Type> & { readonly service: "radarr" } = {
  service: "radarr",
  path: "/api/v3/movie",
  schema: RadarrMovies,
  keptMs: slowAnswerKeptMs
}

const OneMovie = Schema.NullOr(LibraryMovie)

/** One movie, as the list has it; null when Radarr holds none of this id. */
export const radarrMovieRead = (id: number): Read<typeof OneMovie.Type> & { readonly service: "radarr" } => ({
  service: "radarr",
  path: `/api/v3/movie/${id}`,
  schema: OneMovie,
  notFound: null
})

/** A movie's files (one at most): what its page says of its quality and languages. */
export const movieFilesRead = (movieId: number): Read<typeof ArrFiles.Type> & { readonly service: "radarr" } => ({
  service: "radarr",
  path: `/api/v3/moviefile?movieId=${movieId}`,
  schema: ArrFiles
})

/** What a movie's files were imported from. */
export const movieImportsRead = (movieId: number): Read<ArrImports> & { readonly service: "radarr" } => ({
  service: "radarr",
  path: `/api/v3/history/movie?movieId=${movieId}&eventType=${importedEvent}`,
  schema: ArrImports
})

/** The movie's page at each of Radarr's web addresses. */
export const movieWebUrls = (movie: RadarrMovie, bases: ReadonlyArray<string>) =>
  movie.titleSlug === undefined ? [] : bases.map((base) => `${base}/movie/${encodeURIComponent(movie.titleSlug!)}`)

/** As Radarr sorts it: on disk, not monitored, Not Available, or Missing (wanted). */
const movieStatus = (movie: RadarrMovie): LibraryItem["status"] => {
  if (movie.hasFile === true) return "available"
  if (movie.monitored === false) return "notMonitored"
  if (movie.isAvailable === false) return "notAvailable"
  return "wanted"
}

/** A movie's home release days ("2026-11-17"): digital and on disc, the ones Radarr knows. Cinemas don't count. */
export const homeReleaseDays = (
  movie: { readonly digitalRelease?: string | undefined; readonly physicalRelease?: string | undefined }
) =>
  [movie.digitalRelease, movie.physicalRelease].flatMap((date) =>
    epochSeconds(date) === undefined ? [] : [date!.slice(0, 10)]
  )

/** The movie's release day ("2026-11-17"): the first of its home releases. */
export const movieReleaseDay = (movie: Pick<RadarrMovie, "digitalRelease" | "physicalRelease">) =>
  homeReleaseDays(movie).sort()[0]

/**
 * A movie as the library lists it: on disk when it has its file; else wanted while Radarr is
 * monitoring it (before it's out too: Radarr grabs it once it is), not monitored otherwise.
 */
export const libraryMovie = (movie: RadarrMovie, webBases: ReadonlyArray<string> = []): LibraryItem => {
  const webUrls = movieWebUrls(movie, webBases)
  const year = knownYear(movie.year)
  const posterUrl = posterOf(movie.images)
  const rating = ratingOf(movie.ratings?.tmdb?.value, movie.ratings?.tmdb?.votes)
  const addedAt = epochSeconds(movie.added)
  const releaseDay = movieReleaseDay(movie)
  const quality = movie.hasFile === true ? qualityName(movie.movieFile?.quality) : undefined
  return {
    id: LibraryId.movie(movie.id),
    kind: "movie",
    title: movie.title,
    ...(year === undefined ? {} : { year }),
    tmdbId: movie.tmdbId,
    ...(posterUrl === undefined ? {} : { posterUrl }),
    status: movieStatus(movie),
    ...(addedAt === undefined ? {} : { addedAt }),
    ...(releaseDay === undefined ? {} : { releaseDay }),
    sizeBytes: movie.sizeOnDisk ?? 0,
    ...(quality === undefined ? {} : { quality }),
    ...runtimeAndGenres(movie),
    ...(rating === undefined ? {} : { rating }),
    ...(webUrls.length === 0 ? {} : { webUrls })
  }
}

// The To fix list's reads (fixes/movies.ts): the queue (blocked imports), the movies still without
// a file, and the grabs that happened for them.

export const radarrQueuePath =
  `/api/v3/queue?page=1&pageSize=${queuePageSize}&includeUnknownMovieItems=true&includeMovie=true`

/** Monitored movies without a file. One page: a home rarely misses a thousand. */
export const radarrMissingPath = "/api/v3/wanted/missing?page=1&pageSize=1000&monitored=true"

const MissingMovie = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  added: Schema.optional(Schema.String),
  hasFile: Schema.optional(Schema.Boolean),
  monitored: Schema.optional(Schema.Boolean),
  /** Radarr's own verdict: past its minimum availability (and the availability delay). */
  isAvailable: Schema.optional(Schema.Boolean),
  minimumAvailability: Schema.optional(Schema.String),
  inCinemas: Schema.optional(Schema.String),
  digitalRelease: Schema.optional(Schema.String),
  physicalRelease: Schema.optional(Schema.String),
  images: Schema.optional(Schema.Array(ArrImage))
})
export type MissingMovie = typeof MissingMovie.Type
export const RadarrMissing = Schema.Struct({ records: Schema.Array(MissingMovie) })

export const RadarrGrabs = Schema.Array(Schema.Struct({
  movieId: Schema.Number,
  date: Schema.String,
  eventType: Schema.optional(Schema.String),
  /** The release's name. */
  sourceTitle: Schema.optional(Schema.String),
  /** The download's id: a torrent's hash. */
  downloadId: Schema.optional(Schema.NullOr(Schema.String)),
  /** The release's size in bytes, as the indexer listed it (a string). */
  data: Schema.optional(Schema.Struct({ size: Schema.optional(Schema.NullOr(Schema.String)) }))
}))

/** The grabs since `ms`: what To fix knows was grabbed, the releases Upcoming matches a cross-seed to. */
export const radarrGrabsRead = (ms: number): Read<typeof RadarrGrabs.Type> & { readonly service: "radarr" } => ({
  service: "radarr",
  path: grabsSincePath(ms),
  schema: RadarrGrabs,
  keptMs: slowAnswerKeptMs
})

// Today's releases: the movies out today, `GET /api/v3/calendar`.

/**
 * Monitored movies with a date between two instants. Radarr's release dates are days (midnight
 * UTC): the caller asks a little wider and keeps those whose day is the home's.
 */
export const radarrCalendarPath = (startMs: number, endMs: number) =>
  `/api/v3/calendar?start=${encodeURIComponent(new Date(startMs).toISOString())}&end=${
    encodeURIComponent(new Date(endMs).toISOString())
  }&unmonitored=false`

export const RadarrCalendar = Schema.Array(Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  hasFile: Schema.optional(Schema.Boolean),
  monitored: Schema.optional(Schema.Boolean),
  inCinemas: Schema.optional(Schema.String),
  digitalRelease: Schema.optional(Schema.String),
  physicalRelease: Schema.optional(Schema.String),
  images: Schema.optional(Schema.Array(ArrImage))
}))
export type RadarrCalendarMovie = (typeof RadarrCalendar.Type)[number]

/** The queue's rows, without the movies: which download is whose, and how far it is. */
export const radarrQueueRowsRead = arrLibrary("radarr").queueRowsRead

/** Radarr deletes the movie, with its files or leaving them on disk; it may be added again (no exclusion). */
export const deleteMovie = (id: number, { files }: { readonly files: boolean }): CallRequest => ({
  service: "radarr",
  method: "DELETE",
  path: `/api/v3/movie/${id}?deleteFiles=${files}&addImportExclusion=false`
})

/** Radarr's own search for the movie, grabbing what it finds: only for one it monitors. */
export const searchMovie = (id: number): CallRequest => ({
  service: "radarr",
  method: "POST",
  path: "/api/v3/command",
  body: { name: "MoviesSearch", movieIds: [id] }
})

/** Radarr monitors the movie (or stops), and searches nothing for it until it is asked to. */
export const monitorMovie = (id: number, monitored = true): CallRequest => ({
  service: "radarr",
  method: "PUT",
  path: "/api/v3/movie/editor",
  body: { movieIds: [id], monitored }
})

/** What Edit changes of a movie: a library service's, but the type only a series has. */
export type MovieEdit = Omit<TitleEdit, "seriesType">

/**
 * Radarr changes the movie's profile, root folder or tags. A new root folder moves its file
 * (`moveFiles`): without it Radarr would look for it where it isn't.
 */
export const editMovie = (id: number, edit: MovieEdit): CallRequest => ({
  service: "radarr",
  method: "PUT",
  path: "/api/v3/movie/editor",
  body: {
    movieIds: [id],
    ...edit,
    ...(edit.rootFolderPath === undefined ? {} : { moveFiles: true }),
    // Without it the editor adds them to those the title has.
    ...(edit.tags === undefined ? {} : { applyTags: "replace" })
  }
})

/** Radarr as a library service: the movies. */
export const radarrLibrary: LibraryServiceApi<"radarr", RadarrMovie> = {
  ...arrLibrary("radarr"),
  kind: "movie",
  libraryId: LibraryId.movie,
  titlesRead: radarrMoviesRead,
  titleRead: radarrMovieRead,
  filesRead: movieFilesRead,
  importsRead: movieImportsRead,
  queuedTitle: (row) => row.movieId ?? undefined,
  add: (body) => ({ service: "radarr", method: "POST", path: "/api/v3/movie", body }),
  delete: deleteMovie,
  edit: (id, { seriesType: _, ...edit }) => editMovie(id, edit)
}
