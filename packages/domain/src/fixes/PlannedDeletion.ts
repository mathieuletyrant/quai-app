import type { FixFailed, HomeOffline, PlannedDeletion, PlannedDeletionServiceName } from "@quai/api"
import type { Effect, Option } from "effect"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import { knownYear, posterOf } from "../integrations/arr.ts"
import type { RadarrMovie } from "../integrations/radarr.ts"
import type { SonarrSeries } from "../integrations/sonarr.ts"
import * as LibraryId from "../library/LibraryId.ts"
import type { DeletionTarget, Detected } from "./Detected.ts"
import * as FixId from "./FixId.ts"

/**
 * A planned deletion as the domain reads it, whichever service plans it: what goes, and when. The
 * service's module makes it from its own answer; the To fix list, Upcoming, space back and Gone read
 * nothing else of that service.
 */
export interface Planned extends PlannedDeletion {
  /** The service that plans it. */
  readonly service: PlannedDeletionServiceName
  /** The service's own id of it. */
  readonly id: number
  /** The media server's id of what goes, when the service acts on it by that id (Maintainerr). */
  readonly mediaServerId?: string | undefined
  /** The movie's or the series' title, as the service names it: "Chainsaw Man – Le Film : L'arc de Reze". */
  readonly title: string
  /** What its fix is titled when it says more than the title: "Severance S01". */
  readonly shownAs?: string | undefined
  readonly year?: number | undefined
  /** The title's TMDB id, a movie's or a series'. */
  readonly tmdbId?: number | undefined
  /** A movie is Radarr's; a series, with its seasons and episodes, is Sonarr's. */
  readonly media: "movie" | "series"
  /**
   * How much of the title goes: all of it (`whole`), one of a movie's versions on the media server
   * (`version`), one season (`season`, with `seasonNumber`), or less (`part`: an episode).
   */
  readonly scope: "whole" | "version" | "season" | "part"
  readonly seasonNumber?: number | undefined
  /** What the service says the files weigh. */
  readonly sizeBytes?: number | undefined
  /** Why it goes, in words a reader can weigh: "Watched 9 times · Not watched for 16 days". */
  readonly reason: string
  /** Since when it is planned, epoch seconds. */
  readonly since?: number | undefined
}

/**
 * A service that plans deletions: what Quai reads of it and asks of it for them, each answering in its
 * own API and in the same words. Adding one is writing this for it, and listing it in
 * `plannedDeletionServices.ts`.
 */
export interface PlannedDeletionService {
  readonly service: PlannedDeletionServiceName
  /** Every deletion it plans, soonest first; None when it didn't answer. */
  readonly planned: (
    reads: HomeReads["Service"]
  ) => Effect.Effect<Option.Option<ReadonlyArray<Planned>>, HomeOffline>
  /** Keep (GLOSSARY): it leaves what goes alone, for good. Its refusal, in words. */
  readonly keep: (
    reads: HomeReads["Service"],
    target: DeletionTarget
  ) => Effect.Effect<void, HomeOffline | FixFailed>
  /** A light read that says whether it answers, for a service the Services tile shows. */
  readonly answerRead?: Read<unknown>
  /** Its version, as it says it, for a service whose answer Quai knows. */
  readonly versionRead?: Read<string>
}

/** The planned deletion's fix id: what the To fix list, Upcoming's row and space back know it by. */
export const plannedFixId = (planned: Pick<Planned, "service" | "id">) => FixId.deletion(planned.service, planned.id)

/** What Radarr and Sonarr list, to find a planned deletion's title and poster (its service gives none). */
export interface PosterSources {
  readonly movies?: ReadonlyArray<RadarrMovie> | undefined
  readonly series?: ReadonlyArray<SonarrSeries> | undefined
}

/** "Marvel's Agents of S.H.I.E.L.D." and "Marvels Agents of SHIELD" are the same title. */
const normalized = (title: string) => title.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")

interface Listed {
  readonly id: number
  readonly title: string
  readonly year?: number | undefined
  readonly tmdbId?: number | undefined
  readonly images?: RadarrMovie["images"]
  /** What a movie's file weighs. */
  readonly sizeOnDisk?: number | undefined
}

/** A list of titles by TMDB id (the first with it) and by normalized title, in the list's order. */
interface Titles {
  readonly byTmdbId: ReadonlyMap<number, Listed>
  readonly byTitle: ReadonlyMap<string, ReadonlyArray<Listed>>
}

/** Each list's index, made once however many planned deletions look it up. */
const indexes = new WeakMap<ReadonlyArray<Listed>, Titles>()

const titlesOf = (listedTitles: ReadonlyArray<Listed>): Titles => {
  const indexedTitles = indexes.get(listedTitles)
  if (indexedTitles !== undefined) return indexedTitles
  const byTmdbId = new Map<number, Listed>()
  for (const entry of listedTitles) {
    if (entry.tmdbId !== undefined && !byTmdbId.has(entry.tmdbId)) byTmdbId.set(entry.tmdbId, entry)
  }
  const titles = { byTmdbId, byTitle: Map.groupBy(listedTitles, (entry) => normalized(entry.title)) }
  indexes.set(listedTitles, titles)
  return titles
}

/** By TMDB id first; else by title, and year when both know it. None when it's ambiguous. */
const matching = (planned: Planned, listedTitles: ReadonlyArray<Listed>): Listed | undefined => {
  const titles = titlesOf(listedTitles)
  const tmdbId = planned.tmdbId ?? 0
  const byId = tmdbId <= 0 ? undefined : titles.byTmdbId.get(tmdbId)
  if (byId !== undefined) return byId
  const year = knownYear(planned.year)
  const sameTitle = titles.byTitle.get(normalized(planned.title)) ?? []
  const dated = year === undefined
    ? sameTitle
    : sameTitle.filter((entry) => knownYear(entry.year) === undefined || knownYear(entry.year) === year)
  return dated.length === 1 ? dated[0] : undefined
}

/** A movie version and the Radarr movie are the same files when their sizes are within this share. */
const sameSizeShare = 0.02

/** One version among those the media server has is Radarr's whole file only when it weighs the same. */
const isRadarrFile = (planned: Planned, movie: Listed) => {
  const size = planned.sizeBytes ?? 0
  const onDisk = movie.sizeOnDisk ?? 0
  return size > 0 && Math.abs(size - onDisk) <= onDisk * sameSizeShare
}

/** A planned deletion's title, as Radarr or Sonarr lists it. */
export interface PlannedTitle {
  /**
   * The whole title, `movie:<radarr id>` or `series:<sonarr id>`, even when only a season or an episode
   * goes: the page its Upcoming row opens.
   */
  readonly libraryId: LibraryId.LibraryId
  /**
   * What the planned deletion deletes whole, as Upcoming's space back keys it: `movie:<radarr id>`,
   * `series:<sonarr id>`, a season `series:<id>:s<n>`. Undefined when only part of it goes (an episode; a
   * movie version other than Radarr's whole file), or when the service moves it (its files go elsewhere).
   */
  readonly deletedWhole: LibraryId.LibraryId | undefined
  readonly posterUrl: string | undefined
}

const deletedWhole = (planned: Planned, listedTitle: Listed): LibraryId.LibraryId | undefined => {
  if (planned.operation === "move") return undefined
  if (planned.media === "movie") {
    const wholeMovie = planned.scope === "whole" || (planned.scope === "version" && isRadarrFile(planned, listedTitle))
    return wholeMovie ? LibraryId.movie(listedTitle.id) : undefined
  }
  if (planned.scope === "season" && planned.seasonNumber !== undefined) {
    return LibraryId.season(listedTitle.id, planned.seasonNumber)
  }
  return planned.scope === "whole" ? LibraryId.series(listedTitle.id) : undefined
}

/** The Radarr movie or Sonarr series the planned deletion is of; undefined when it isn't found. */
export const plannedTitle = (planned: Planned, sources: PosterSources): PlannedTitle | undefined => {
  const titles = planned.media === "movie" ? sources.movies : sources.series
  const listedTitle = titles === undefined ? undefined : matching(planned, titles)
  if (listedTitle === undefined) return undefined
  return {
    libraryId: planned.media === "movie" ? LibraryId.movie(listedTitle.id) : LibraryId.series(listedTitle.id),
    deletedWhole: deletedWhole(planned, listedTitle),
    posterUrl: posterOf(listedTitle.images)
  }
}

/** Planned deletions as fixes, in their order, with their posters and titles when found. */
export const plannedDeletionFixes = (
  planned: ReadonlyArray<Planned>,
  sources: PosterSources = {}
): ReadonlyArray<Detected> =>
  planned.map((entry): Detected => {
    const year = knownYear(entry.year)
    const title = plannedTitle(entry, sources)
    return {
      fix: {
        id: plannedFixId(entry),
        kind: "plannedDeletion",
        service: entry.service,
        title: entry.shownAs ?? entry.title,
        ...(year === undefined ? {} : { year }),
        ...(title?.posterUrl === undefined ? {} : { posterUrl: title.posterUrl }),
        reason: entry.reason,
        ...(entry.since === undefined ? {} : { since: entry.since }),
        actions: ["keep", "letGo"],
        deletion: { deletesAt: entry.deletesAt, exact: entry.exact, operation: entry.operation }
      },
      target: {
        kind: "deletion",
        service: entry.service,
        deletionId: entry.id,
        ...(entry.mediaServerId === undefined ? {} : { mediaServerId: entry.mediaServerId }),
        ...(title === undefined ? {} : { libraryId: title.libraryId })
      }
    }
  })
