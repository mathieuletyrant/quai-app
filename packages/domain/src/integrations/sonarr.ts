import { type LibraryItem, sayCount, type SearchResult, type SeasonChoice } from "@quai/api"
import { Clock, Effect, Schema } from "effect"
import type { FlowEvent } from "../flows/Events.ts"
import { knownId, seriesKey } from "../flows/Events.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import { type Read, slowAnswerKeptMs } from "../home/HomeReads.ts"
import { Journal } from "../journal/Journal.ts"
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
  queuePageSize,
  ratingOf,
  runtimeAndGenres
} from "./arr.ts"
import { type HistoryRecord, historyWatcher, releaseOf, webhookEventOf } from "./arrHistory.ts"
import type { Integration, TitleDeleted } from "./Integration.ts"
import type { LibraryServiceApi, TitleEdit } from "./libraryService.ts"

const Series = Schema.Struct({
  title: Schema.String,
  tvdbId: Schema.Number,
  tmdbId: Schema.optional(Schema.NullOr(Schema.Number)),
  imdbId: Schema.optional(Schema.NullOr(Schema.String))
})

const Episode = Schema.Struct({
  seasonNumber: Schema.Number,
  episodeNumber: Schema.Number
})

/** The Sonarr webhook payload, only the fields Quai reads. */
const EpisodeFile = Schema.Struct({ size: Schema.optional(Schema.Number) })

export const SonarrWebhook = Schema.Struct({
  eventType: Schema.String,
  series: Schema.optional(Series),
  episodes: Schema.optional(Schema.Array(Episode)),
  /** One file per import; a season pack sends them all in `episodeFiles`. */
  episodeFile: Schema.optional(EpisodeFile),
  episodeFiles: Schema.optional(Schema.Array(EpisodeFile)),
  release: Schema.optional(GrabRelease),
  downloadId: Schema.optional(Schema.String)
})
export type SonarrWebhook = typeof SonarrWebhook.Type

/** "S02E03", "S02" for the season alone. */
export const episodeCode = (season: number, episode?: number) => {
  const twoDigits = (value: number) => value.toString().padStart(2, "0")
  return `S${twoDigits(season)}${episode === undefined ? "" : `E${twoDigits(episode)}`}`
}

/** "Severance · S02E03", "Severance · S02" for a season pack, "Severance · 3 episodes" across seasons. */
export const episodeLabel = (series: string, episodes: ReadonlyArray<typeof Episode.Type>) => {
  if (episodes.length === 0) return series
  const seasons = new Set(episodes.map((episode) => episode.seasonNumber))
  if (episodes.length === 1) {
    const episode = episodes[0]!
    return `${series} · ${episodeCode(episode.seasonNumber, episode.episodeNumber)}`
  }
  if (seasons.size === 1) return `${series} · ${episodeCode(episodes[0]!.seasonNumber)}`
  return sayCount("sonarr.episodes", episodes.length, { series })
}

/**
 * One activity per download for series: a series has many episodes, each grabbed on its own, so
 * the key is the series plus the torrent. A series added without a grab yet starts nothing:
 * there is no single title to follow until Sonarr grabs something.
 */
export const sonarrKey = (tvdbId: number, downloadId: string) => `${seriesKey(tvdbId)}:dl:${downloadId.toLowerCase()}`

export const sonarrEvents = (payload: SonarrWebhook): ReadonlyArray<FlowEvent> => {
  const series = payload.series
  if (series === undefined || payload.downloadId === undefined) return []
  const subject = {
    kind: "media" as const,
    key: sonarrKey(series.tvdbId, payload.downloadId),
    title: episodeLabel(series.title, payload.episodes ?? []),
    mediaType: "series" as const,
    lookup: {
      _tag: "Episodes" as const,
      tvdbId: series.tvdbId,
      ...(knownId(series.tmdbId) === undefined ? {} : { tmdbId: series.tmdbId! }),
      ...(knownId(series.imdbId) === undefined ? {} : { imdbId: series.imdbId! }),
      title: series.title,
      episodes: (payload.episodes ?? []).map((episode) => ({
        season: episode.seasonNumber,
        episode: episode.episodeNumber
      }))
    }
  }
  switch (payload.eventType) {
    case "Grab":
      return [{
        type: "media.grabbed",
        subject,
        downloadId: payload.downloadId.toLowerCase(),
        ...grabMetadata(payload)
      }]
    case "Download":
      return [{ type: "media.imported", subject }]
    case "ManualInteractionRequired":
      return [{ type: "media.importBlocked", subject, values: { detail: importBlockedDetail } }]
    default:
      return []
  }
}

export const decodeSonarrWebhook = Schema.decodeUnknownEffect(SonarrWebhook)

/**
 * The events of Sonarr's history rows, read in place of its webhook (arrHistory.ts). Its history has
 * a row per episode: the rows of one download and one kind (its grab, its imports) are one event, as
 * the webhook names every episode of a grab at once. A row without its series or its download gives nothing.
 */
export const sonarrHistoryEvents = (rows: ReadonlyArray<HistoryRecord>): ReadonlyArray<FlowEvent> => {
  const payloads = new Map<string, SonarrWebhook & { episodes: Array<typeof Episode.Type> }>()
  for (const row of rows) {
    const eventType = webhookEventOf(row)
    if (eventType === undefined || row.series === undefined || !row.downloadId) continue
    const key = `${eventType}:${row.downloadId.toLowerCase()}`
    const payload = payloads.get(key) ??
      { eventType, series: row.series, downloadId: row.downloadId, release: releaseOf(row), episodes: [] }
    if (row.episode !== undefined) payload.episodes.push(row.episode)
    payloads.set(key, payload)
  }
  return [...payloads.values()].flatMap(sonarrEvents)
}

/** A whole series deleted in Sonarr (`SeriesDelete`, with its files or not); none for any other event. */
export const sonarrDeletion = (payload: SonarrWebhook): TitleDeleted | undefined =>
  payload.eventType !== "SeriesDelete" || payload.series === undefined
    ? undefined
    : { _tag: "TitleDeleted", titleKey: seriesKey(payload.series.tvdbId) }

/** A series' episodes imported, as their disk mark; none for any other event. */
export const sonarrArrival = (payload: SonarrWebhook, at: number): Arrival | undefined => {
  if (payload.eventType !== "Download" || payload.series === undefined) return undefined
  const files = payload.episodeFiles ?? (payload.episodeFile === undefined ? [] : [payload.episodeFile])
  return {
    service: "sonarr",
    titleKey: seriesKey(payload.series.tvdbId),
    title: payload.series.title,
    at,
    bytes: files.reduce((total, file) => total + (file.size ?? 0), 0),
    episodes: (payload.episodes ?? []).map((episode) => ({ season: episode.seasonNumber }))
  }
}

/**
 * Sonarr pushes: grabbed and imported come by webhook (an import is a disk mark too). It has no actions yet.
 * With no webhook to Quai Home (GLOSSARY: No webhook), its history is read instead, every minute.
 */
export const sonarr = Effect.gen(function*() {
  const readings = yield* DiskReadings
  const journal = yield* Journal
  const integration: Integration = {
    service: "sonarr",
    webhook: {
      read: (body) =>
        Effect.gen(function*() {
          const payload = yield* decodeSonarrWebhook(body)
          const arrival = sonarrArrival(payload, yield* Clock.currentTimeMillis)
          if (arrival !== undefined) yield* readings.arrived(arrival)
          const deleted = sonarrDeletion(payload)
          return deleted === undefined ? sonarrEvents(payload) : [deleted]
        })
    },
    watcher: historyWatcher(journal, "sonarr", sonarrHistoryEvents),
    actions: {}
  }
  return integration
})

// The library: `GET /api/v3/series`, read once when the app asks.

const LibrarySeries = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  tvdbId: Schema.Number,
  tmdbId: Schema.optional(Schema.Number),
  /** The series' page in Sonarr's web UI is `/series/<titleSlug>`. */
  titleSlug: Schema.optional(Schema.String),
  added: Schema.optional(Schema.String),
  monitored: Schema.optional(Schema.Boolean),
  /** `all` or `none`: whether a season announced later is monitored. */
  monitorNewItems: Schema.optional(Schema.String),
  /** continuing, ended, upcoming, deleted (from TheTVDB). */
  status: Schema.optional(Schema.String),
  /** The next monitored episode's air date, when one is coming. */
  nextAiring: Schema.optional(Schema.String),
  /** An episode's minutes, 0 when unknown. */
  runtime: Schema.optional(Schema.Number),
  genres: Schema.optional(Schema.Array(Schema.String)),
  overview: Schema.optional(Schema.String),
  images: Schema.optional(Schema.Array(ArrImage)),
  ratings: Schema.optional(Schema.NullOr(ArrRating)),
  statistics: Schema.optional(Schema.Struct({
    episodeFileCount: Schema.optional(Schema.Number),
    /** Monitored episodes that aired, plus every episode with a file. */
    episodeCount: Schema.optional(Schema.Number),
    sizeOnDisk: Schema.optional(Schema.Number)
  })),
  /** Each season, specials (0) included: whether Sonarr monitors it, and its episodes. */
  seasons: Schema.optional(Schema.Array(Schema.Struct({
    seasonNumber: Schema.Number,
    monitored: Schema.optional(Schema.Boolean),
    statistics: Schema.optional(Schema.Struct({
      episodeFileCount: Schema.optional(Schema.Number),
      /** Every episode, aired or not. */
      totalEpisodeCount: Schema.optional(Schema.Number)
    }))
  }))),
  network: Schema.optional(Schema.NullOr(Schema.String)),
  // How it was added: a series added next gets the same (AddTitle.ts).
  qualityProfileId: Schema.optional(Schema.Number),
  rootFolderPath: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(Schema.Number)),
  seasonFolder: Schema.optional(Schema.Boolean),
  /** "standard", "daily" or "anime": how Sonarr numbers and searches its episodes. */
  seriesType: Schema.optional(Schema.String),
  /** Sonarr v3's; v4 has none. */
  languageProfileId: Schema.optional(Schema.Number)
})
export const SonarrSeries = Schema.Array(LibrarySeries)
export type SonarrSeries = typeof LibrarySeries.Type

/** A series Sonarr's lookup found: as its library lists one, with an id only when it holds it. */
export const FoundSeries = Schema.Struct({ ...LibrarySeries.fields, id: Schema.optional(Schema.Number) })
export const FoundSeriesList = Schema.Array(FoundSeries)
export type FoundSeries = typeof FoundSeries.Type

/** The *Search*'s series: Sonarr's lookup of the words typed. */
export const seriesSearchRead = (query: string) => lookupRead("series", query, FoundSeriesList)

/** Whether Sonarr holds the series the lookup found. */
const held = (series: FoundSeries) => series.id !== undefined && series.id > 0

/**
 * A series' seasons to add, but the specials: those Sonarr monitors are in the library, one it
 * doesn't with some files partly; a series Sonarr doesn't hold has them all to add (its lookup
 * says each is monitored: what Sonarr would do, not what it does).
 */
export const seasonsToAdd = (series: FoundSeries): ReadonlyArray<SeasonChoice> =>
  (series.seasons ?? [])
    .filter((season) => season.seasonNumber > 0)
    .sort((left, right) => left.seasonNumber - right.seasonNumber)
    .map((season) => {
      const episodes = season.statistics?.totalEpisodeCount ?? 0
      const state = !held(series)
        ? "requestable"
        : season.monitored === true
        ? "available"
        : (season.statistics?.episodeFileCount ?? 0) > 0
        ? "partial"
        : "requestable"
      return { number: season.seasonNumber, ...(episodes > 0 ? { episodes } : {}), state }
    })

/**
 * A series the *Search* found: in the library once Sonarr holds it and monitors every season,
 * partly while it leaves some out, else free to add. A series Sonarr links to no TMDB id has none.
 */
export const foundSeries = (series: FoundSeries): SearchResult => {
  const network = series.network?.trim()
  return {
    kind: "series",
    ...(series.tmdbId === undefined || series.tmdbId <= 0 ? {} : { tmdbId: series.tmdbId }),
    tvdbId: series.tvdbId,
    ...lookedUpTitle(series, ratingOf(series.ratings?.value, series.ratings?.votes)),
    ...(network === undefined || network === "" ? {} : { network }),
    state: !held(series)
      ? "requestable"
      : seasonsToAdd(series).every((season) => season.state === "available")
      ? "available"
      : "partial"
  }
}

/** Every series: the library, the posters of Reclaimerr's deletions, Upcoming's space back. */
export const sonarrSeriesRead: Read<typeof SonarrSeries.Type> & { readonly service: "sonarr" } = {
  service: "sonarr",
  path: "/api/v3/series",
  schema: SonarrSeries,
  keptMs: slowAnswerKeptMs
}

const OneSeries = Schema.NullOr(LibrarySeries)

/** One series, as the list has it; null when Sonarr holds none of this id. */
export const sonarrOneSeriesRead = (id: number): Read<typeof OneSeries.Type> & { readonly service: "sonarr" } => ({
  service: "sonarr",
  path: `/api/v3/series/${id}`,
  schema: OneSeries,
  notFound: null
})

/**
 * A series as the library lists it. `episodeCount` is Sonarr's own count: its monitored episodes
 * that aired, plus every episode that has a file (monitored or not), 0 when none.
 * - wanted: the series is monitored and has fewer files than `episodeCount`: monitored aired
 *   episodes without their file, what Sonarr lists in Wanted → Missing;
 * - available: otherwise, once some episode has its file, monitored or not;
 * - not available: monitored, nothing on disk and nothing missing: announced, or only episodes
 *   still to air (or unmonitored) are left;
 * - not monitored: the series isn't monitored, and nothing is on disk.
 */
const seriesStatus = (series: SonarrSeries, have: number, total: number): LibraryItem["status"] => {
  const monitored = series.monitored !== false
  if (monitored && have < total) return "wanted"
  if (have > 0) return "available"
  return monitored ? "notAvailable" : "notMonitored"
}

/** The series' page at each of Sonarr's web addresses. */
export const seriesWebUrls = (series: SonarrSeries, bases: ReadonlyArray<string>) =>
  series.titleSlug === undefined ? [] : bases.map((base) => `${base}/series/${encodeURIComponent(series.titleSlug!)}`)

export const librarySeries = (series: SonarrSeries, webBases: ReadonlyArray<string> = []): LibraryItem => {
  const webUrls = seriesWebUrls(series, webBases)
  const year = knownYear(series.year)
  const posterUrl = posterOf(series.images)
  const rating = ratingOf(series.ratings?.value, series.ratings?.votes)
  const addedAt = epochSeconds(series.added)
  const have = Math.trunc(series.statistics?.episodeFileCount ?? 0)
  const total = Math.trunc(series.statistics?.episodeCount ?? 0)
  return {
    id: LibraryId.series(series.id),
    kind: "series",
    title: series.title,
    ...(year === undefined ? {} : { year }),
    ...(series.tmdbId === undefined || series.tmdbId === 0 ? {} : { tmdbId: series.tmdbId }),
    tvdbId: series.tvdbId,
    ...(posterUrl === undefined ? {} : { posterUrl }),
    status: seriesStatus(series, have, total),
    ...(addedAt === undefined ? {} : { addedAt }),
    sizeBytes: series.statistics?.sizeOnDisk ?? 0,
    ...runtimeAndGenres(series),
    episodes: { have, total },
    ...(rating === undefined ? {} : { rating }),
    ...(webUrls.length === 0 ? {} : { webUrls })
  }
}

// The To fix list's reads (fixes/series.ts): the queue (blocked imports), the aired episodes still
// without a file, and the grabs that happened for them.

export const sonarrQueuePath =
  `/api/v3/queue?page=1&pageSize=${queuePageSize}&includeUnknownSeriesItems=true&includeSeries=true&includeEpisode=true`

/** Monitored aired episodes without a file, newest first, with their series. */
export const sonarrMissingPath =
  "/api/v3/wanted/missing?page=1&pageSize=1000&monitored=true&includeSeries=true&sortKey=episodes.airDateUtc&sortDirection=descending"

/** Every episode of a series: to choose which one a file is. */
export const episodesPath = (seriesId: number) => `/api/v3/episode?seriesId=${seriesId}`

const MissingEpisode = Schema.Struct({
  id: Schema.Number,
  seriesId: Schema.Number,
  seasonNumber: Schema.Number,
  episodeNumber: Schema.Number,
  airDateUtc: Schema.optional(Schema.String),
  hasFile: Schema.optional(Schema.Boolean),
  monitored: Schema.optional(Schema.Boolean),
  series: Schema.optional(Schema.Struct({
    title: Schema.String,
    year: Schema.optional(Schema.Number),
    added: Schema.optional(Schema.String),
    monitored: Schema.optional(Schema.Boolean),
    images: Schema.optional(Schema.Array(ArrImage))
  }))
})
export type MissingEpisode = typeof MissingEpisode.Type
export const SonarrMissing = Schema.Struct({ records: Schema.Array(MissingEpisode) })

export const SonarrGrabs = Schema.Array(Schema.Struct({
  episodeId: Schema.Number,
  seriesId: Schema.optional(Schema.Number),
  date: Schema.String,
  eventType: Schema.optional(Schema.String),
  /** The release's name: "Severance.S02.1080p…". */
  sourceTitle: Schema.optional(Schema.String),
  /** The download's id: a torrent's hash. */
  downloadId: Schema.optional(Schema.NullOr(Schema.String)),
  /** The release's size in bytes, as the indexer listed it (a string). */
  data: Schema.optional(Schema.Struct({ size: Schema.optional(Schema.NullOr(Schema.String)) }))
}))

/** The grabs since `ms`: what To fix knows was grabbed, the releases Upcoming matches a cross-seed to. */
export const sonarrGrabsRead = (ms: number): Read<typeof SonarrGrabs.Type> & { readonly service: "sonarr" } => ({
  service: "sonarr",
  path: grabsSincePath(ms),
  schema: SonarrGrabs,
  keptMs: slowAnswerKeptMs
})

export const SonarrEpisodes = Schema.Array(Schema.Struct({
  id: Schema.Number,
  seasonNumber: Schema.Number,
  episodeNumber: Schema.Number,
  title: Schema.optional(Schema.String),
  hasFile: Schema.optional(Schema.Boolean),
  /** Its file's id; 0 without one. Episodes of one file share it. */
  episodeFileId: Schema.optional(Schema.Number),
  monitored: Schema.optional(Schema.Boolean),
  airDateUtc: Schema.optional(Schema.String)
}))
export type SonarrEpisode = (typeof SonarrEpisodes.Type)[number]

/** Every episode of a series. */
export const episodesRead = (seriesId: number): Read<typeof SonarrEpisodes.Type> & { readonly service: "sonarr" } => ({
  service: "sonarr",
  path: episodesPath(seriesId),
  schema: SonarrEpisodes
})

/** Every episode file of a series: what its seasons say of their quality and languages. */
export const episodeFilesRead = (seriesId: number): Read<typeof ArrFiles.Type> & { readonly service: "sonarr" } => ({
  service: "sonarr",
  path: `/api/v3/episodefile?seriesId=${seriesId}`,
  schema: ArrFiles
})

/** What a series' files were imported from. */
export const seriesImportsRead = (seriesId: number): Read<ArrImports> & { readonly service: "sonarr" } => ({
  service: "sonarr",
  path: `/api/v3/history/series?seriesId=${seriesId}&eventType=${importedEvent}`,
  schema: ArrImports
})

// Today's releases: the episodes airing today, `GET /api/v3/calendar` with their series.

/** Monitored episodes airing between two instants (epoch milliseconds), with their series. */
export const sonarrCalendarPath = (startMs: number, endMs: number) =>
  `/api/v3/calendar?start=${encodeURIComponent(new Date(startMs).toISOString())}&end=${
    encodeURIComponent(new Date(endMs).toISOString())
  }&unmonitored=false&includeSeries=true`

export const SonarrCalendar = Schema.Array(Schema.Struct({
  id: Schema.Number,
  seriesId: Schema.Number,
  seasonNumber: Schema.Number,
  episodeNumber: Schema.Number,
  title: Schema.optional(Schema.String),
  airDateUtc: Schema.optional(Schema.String),
  hasFile: Schema.optional(Schema.Boolean),
  monitored: Schema.optional(Schema.Boolean),
  series: Schema.optional(Schema.Struct({
    title: Schema.String,
    images: Schema.optional(Schema.Array(ArrImage))
  }))
}))
export type SonarrCalendarEpisode = (typeof SonarrCalendar.Type)[number]

/** The queue's rows, without the series and episodes: which episode, and whether it downloads. */
export const sonarrQueueRowsRead = arrLibrary("sonarr").queueRowsRead

/** Sonarr deletes the series, with its files or leaving them on disk; it may be added again (no exclusion). */
export const deleteSeries = (id: number, { files }: { readonly files: boolean }): CallRequest => ({
  service: "sonarr",
  method: "DELETE",
  path: `/api/v3/series/${id}?deleteFiles=${files}&addImportListExclusion=false`
})

/** Sonarr monitors the series or stops, its seasons' own monitoring left as it is; nothing is searched. */
export const monitorSeries = (id: number, monitored: boolean): CallRequest => ({
  service: "sonarr",
  method: "PUT",
  path: "/api/v3/series/editor",
  body: { seriesIds: [id], monitored }
})

/**
 * Sonarr monitors one season or stops; the series and its other seasons as they are. Its episodes
 * too: Sonarr's season pass leaves them as they were unless it is sent monitoring options
 * (`SetEpisodeMonitoredStatus`: "Update the series without changing the episodes"), so a switch
 * sends `monitorEpisodes` after it.
 */
export const monitorSeason = (id: number, seasonNumber: number, monitored: boolean): CallRequest => ({
  service: "sonarr",
  method: "POST",
  path: "/api/v3/seasonpass",
  body: { series: [{ id, seasons: [{ seasonNumber, monitored }] }] }
})

/**
 * Sonarr monitors the series and these seasons of it, the others as they are. Their episodes with
 * them: Sonarr monitors a season's episodes when the season becomes monitored along with its series.
 */
export const monitorSeasonsOf = (id: number, seasons: ReadonlyArray<number>): CallRequest => ({
  service: "sonarr",
  method: "POST",
  path: "/api/v3/seasonpass",
  body: {
    series: [{ id, monitored: true, seasons: seasons.map((seasonNumber) => ({ seasonNumber, monitored: true })) }]
  }
})

/** Sonarr's own search for one season, grabbing what it finds: only its monitored episodes. */
export const searchSeason = (id: number, seasonNumber: number): CallRequest => ({
  service: "sonarr",
  method: "POST",
  path: "/api/v3/command",
  body: { name: "SeasonSearch", seriesId: id, seasonNumber }
})

/** Sonarr monitors only what airs from now on of the series (its `future`): none of what it has is downloaded again. */
export const monitorFutureOnly = (id: number): CallRequest => ({
  service: "sonarr",
  method: "POST",
  path: "/api/v3/seasonpass",
  body: { series: [{ id, monitored: true }], monitoringOptions: { monitor: "future" } }
})

/** Sonarr deletes these episode files, by its ids of them. */
export const deleteEpisodeFiles = (episodeFileIds: ReadonlyArray<number>): CallRequest => ({
  service: "sonarr",
  method: "DELETE",
  path: "/api/v3/episodefile/bulk",
  body: { episodeFileIds: [...episodeFileIds] }
})

/** Sonarr's own search for these episodes and no other: a season or series search would look for upgrades too. */
export const searchEpisodes = (episodeIds: ReadonlyArray<number>): CallRequest =>
  arrLibrary("sonarr").command({ name: "EpisodeSearch", episodeIds: [...episodeIds] })

/** Sonarr monitors these episodes or stops, by Sonarr's ids of them. */
export const monitorEpisodes = (episodeIds: ReadonlyArray<number>, monitored: boolean): CallRequest => ({
  service: "sonarr",
  method: "PUT",
  path: "/api/v3/episode/monitor",
  body: { episodeIds: [...episodeIds], monitored }
})

/** Sonarr monitors the series' next seasons as they are announced, or stops; the series and its seasons as they are. */
export const monitorNextSeasons = (id: number, monitored: boolean): CallRequest => ({
  service: "sonarr",
  method: "PUT",
  path: "/api/v3/series/editor",
  body: { seriesIds: [id], monitorNewItems: monitored ? "all" : "none" }
})

/** What Edit changes of a series: all a library service's. */
export type SeriesEdit = TitleEdit

/**
 * Sonarr changes the series' profile, root folder, tags or type. A new root folder moves its files
 * (`moveFiles`): without it Sonarr would look for them where they aren't.
 */
export const editSeries = (id: number, edit: SeriesEdit): CallRequest => ({
  service: "sonarr",
  method: "PUT",
  path: "/api/v3/series/editor",
  body: {
    seriesIds: [id],
    ...edit,
    ...(edit.rootFolderPath === undefined ? {} : { moveFiles: true }),
    // Without it the editor adds them to those the title has.
    ...(edit.tags === undefined ? {} : { applyTags: "replace" })
  }
})

/** Sonarr follows the series: it is monitored, and so are its next seasons as they are announced. */
export const followSeries = (id: number): CallRequest => ({
  service: "sonarr",
  method: "PUT",
  path: "/api/v3/series/editor",
  body: { seriesIds: [id], monitored: true, monitorNewItems: "all" }
})

/** Sonarr as a library service: the series. Their seasons and episodes are its own, read above. */
export const sonarrLibrary: LibraryServiceApi<"sonarr", SonarrSeries> = {
  ...arrLibrary("sonarr"),
  kind: "series",
  libraryId: LibraryId.series,
  titlesRead: sonarrSeriesRead,
  titleRead: sonarrOneSeriesRead,
  filesRead: episodeFilesRead,
  importsRead: seriesImportsRead,
  queuedTitle: (row) => row.seriesId ?? undefined,
  add: (body) => ({ service: "sonarr", method: "POST", path: "/api/v3/series", body }),
  delete: deleteSeries,
  edit: editSeries
}
