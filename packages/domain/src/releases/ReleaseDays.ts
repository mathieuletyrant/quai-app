import { inLanguage, say } from "@quai/api"
import { dayOf, dayRange, nextDay } from "../home/Day.ts"
import type { Read } from "../home/HomeReads.ts"
import { epochSeconds, posterOf, QueuePage, type QueueRecord } from "../integrations/arr.ts"
import {
  homeReleaseDays,
  RadarrCalendar,
  type RadarrCalendarMovie,
  radarrCalendarPath,
  radarrQueueRowsRead
} from "../integrations/radarr.ts"
import {
  episodeCode,
  SonarrCalendar,
  type SonarrCalendarEpisode,
  sonarrCalendarPath,
  sonarrQueueRowsRead
} from "../integrations/sonarr.ts"
import * as LibraryId from "../library/LibraryId.ts"

/**
 * Where a release of the day stands: `available` (its file is there), `downloading` (in the
 * queue, downloading), `grabbed` (in the queue, not downloading yet), `missing` (nothing yet:
 * not aired, or no release found).
 */
export type DayReleaseStatus = "missing" | "grabbed" | "downloading" | "available"

/** One title out on a day: an episode airing (Sonarr) or a movie's digital or physical release (Radarr). */
export interface DayRelease {
  /** `episode:<sonarr id>` or `movie:<radarr id>`. */
  readonly id: string
  readonly kind: "episode" | "movie"
  /** The library title it belongs to: `series:<sonarr id>` for an episode, `movie:<radarr id>`. */
  readonly libraryId: LibraryId.LibraryId
  /** The series' or the movie's title. */
  readonly title: string
  /** "S02E03" */
  readonly episode?: string
  readonly episodeTitle?: string
  /** Epoch seconds it airs at; a movie's release has a day, no time. */
  readonly airsAt?: number
  readonly posterUrl?: string
  readonly status: DayReleaseStatus
}

/** What Radarr and Sonarr said about the day; a list left out wasn't read (yet). */
export interface DayInputs {
  readonly episodes?: ReadonlyArray<SonarrCalendarEpisode> | undefined
  readonly movies?: ReadonlyArray<RadarrCalendarMovie> | undefined
  readonly sonarrQueue?: ReadonlyArray<QueueRecord> | undefined
  readonly radarrQueue?: ReadonlyArray<QueueRecord> | undefined
}

/** The reads of a day: Sonarr's and Radarr's calendars and queues. */
export interface DayReads {
  readonly episodes: Read<typeof SonarrCalendar.Type> & { readonly service: "sonarr" }
  readonly sonarrQueue: Read<typeof QueuePage.Type> & { readonly service: "sonarr" }
  readonly movies: Read<typeof RadarrCalendar.Type> & { readonly service: "radarr" }
  readonly radarrQueue: Read<typeof QueuePage.Type> & { readonly service: "radarr" }
}

/**
 * What is read of some days in the home's time zone (`days` from `firstDay`), defined once for
 * the notification of today's releases and Upcoming (its worked-out list).
 */
export const rangeReads = (firstDay: string, days: number, zone: string): DayReads => {
  const { start } = dayRange(firstDay, zone)
  const { end } = dayRange(lastDayOf(firstDay, days), zone)
  // Radarr's dates are days at midnight UTC: a day wider each side, then the home's days are kept.
  const wide = 24 * 3600_000
  return {
    episodes: { service: "sonarr", path: sonarrCalendarPath(start, end), schema: SonarrCalendar },
    sonarrQueue: sonarrQueueRowsRead,
    movies: { service: "radarr", path: radarrCalendarPath(start - wide, end + wide), schema: RadarrCalendar },
    radarrQueue: radarrQueueRowsRead
  }
}

/** What is read of a day. */
export const dayReads = (day: string, zone: string): DayReads => rangeReads(day, 1, zone)

/** The day `days - 1` after `firstDay`. */
const lastDayOf = (firstDay: string, days: number) => {
  let day = firstDay
  for (let index = 1; index < days; index++) day = nextDay(day)
  return day
}

/** Where each queued title stands, by the id the queue's rows carry for it: downloading as soon as one row is. */
const queuedStatuses = (
  queue: ReadonlyArray<QueueRecord> | undefined,
  idOf: (record: QueueRecord) => number | null | undefined
): ReadonlyMap<number, DayRelease["status"]> => {
  const statuses = new Map<number, DayRelease["status"]>()
  for (const record of queue ?? []) {
    const id = idOf(record)
    if (id === undefined || id === null) continue
    if (record.status === "downloading" || !statuses.has(id)) {
      statuses.set(id, record.status === "downloading" ? "downloading" : "grabbed")
    }
  }
  return statuses
}

/** A release and the home's day it's out on. */
export interface DatedRelease {
  readonly release: DayRelease
  readonly day: string
}

/**
 * The releases of some days (`days` from `firstDay`), in the home's time zone: monitored episodes
 * airing then, monitored movies whose digital or physical release falls on one of the days (the
 * first one). By air time, a movie (a day, no time) after the episodes of its day.
 */
export const rangeReleases = (
  firstDay: string,
  days: number,
  zone: string,
  inputs: DayInputs
): ReadonlyArray<DatedRelease> => {
  const { start } = dayRange(firstDay, zone)
  const { end } = dayRange(lastDayOf(firstDay, days), zone)
  const covered: Array<string> = [firstDay]
  for (let index = 1; index < days; index++) covered.push(nextDay(covered[index - 1]!))
  const coveredDays = new Set(covered)
  const queuedEpisodes = queuedStatuses(inputs.sonarrQueue, (record) => record.episodeId)
  const queuedMovies = queuedStatuses(inputs.radarrQueue, (record) => record.movieId)
  const episodes = (inputs.episodes ?? []).flatMap((episode): ReadonlyArray<DatedRelease> => {
    const airs = epochSeconds(episode.airDateUtc)
    if (episode.monitored === false || airs === undefined || airs * 1000 < start || airs * 1000 >= end) return []
    const status = episode.hasFile === true
      ? "available"
      : queuedEpisodes.get(episode.id) ?? "missing"
    const posterUrl = posterOf(episode.series?.images)
    return [{
      day: dayOf(airs * 1000, zone),
      release: {
        id: `episode:${episode.id}`,
        kind: "episode",
        libraryId: LibraryId.series(episode.seriesId),
        title: episode.series?.title ?? say({ en: "Unknown series", fr: "Série inconnue" }),
        episode: episodeCode(episode.seasonNumber, episode.episodeNumber),
        ...(episode.title === undefined || episode.title === "" || episode.title === "TBA"
          ? {}
          : { episodeTitle: episode.title }),
        airsAt: airs,
        ...(posterUrl === undefined ? {} : { posterUrl }),
        status
      }
    }]
  })
  const movies = (inputs.movies ?? []).flatMap((movie): ReadonlyArray<DatedRelease> => {
    const day = movie.monitored === false
      ? undefined
      : homeReleaseDays(movie).filter((releaseDay) => coveredDays.has(releaseDay)).sort()[0]
    if (day === undefined) return []
    const status = movie.hasFile === true
      ? "available"
      : queuedMovies.get(movie.id) ?? "missing"
    const posterUrl = posterOf(movie.images)
    return [{
      day,
      release: {
        id: `movie:${movie.id}`,
        kind: "movie",
        libraryId: LibraryId.movie(movie.id),
        title: movie.title,
        ...(posterUrl === undefined ? {} : { posterUrl }),
        status
      }
    }]
  })
  return [...episodes, ...movies].sort((left, right) =>
    left.day.localeCompare(right.day) ||
    (left.release.airsAt ?? Infinity) - (right.release.airsAt ?? Infinity) ||
    // "Unknown series" is ours: ordered by its English, as before.
    inLanguage(left.release.title, "en").localeCompare(inLanguage(right.release.title, "en")) ||
    (left.release.episode ?? "").localeCompare(right.release.episode ?? "")
  )
}

/**
 * The day's releases, in the home's time zone: monitored episodes airing that day, monitored
 * movies whose digital or physical release is that day. By air time, movies (a day, no time) last.
 */
export const dayReleases = (day: string, zone: string, inputs: DayInputs): ReadonlyArray<DayRelease> =>
  rangeReleases(day, 1, zone, inputs).map((dated) => dated.release)
