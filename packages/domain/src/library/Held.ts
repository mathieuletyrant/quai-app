import type { HomeOffline, LibraryService, TitleKind } from "@quai/api"
import { Effect, Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"

/** Whether the library holds a title, by its kind and its TMDB id. */
export type InLibrary = (kind: TitleKind, tmdbId: number) => boolean

/**
 * What the library holds, by kind and TMDB id: how Quai says a title another service names
 * (Spotarr, Seerr) is in the library. A series Sonarr links to no TMDB id isn't found; nor is
 * anything while Radarr or Sonarr doesn't answer: it then reads as not in library, and
 * `unavailable` names the one that was silent. With a `kind`, only that kind's service is asked.
 */
export const heldInLibrary = (
  reads: HomeReads["Service"],
  kind?: TitleKind
): Effect.Effect<{ readonly held: InLibrary; readonly unavailable: ReadonlyArray<LibraryService> }, HomeOffline> =>
  Effect.map(
    reads.all({
      movies: kind === "series" ? null : radarrMoviesRead,
      series: kind === "movie" ? null : sonarrSeriesRead
    }),
    ({ values, unavailable }) => {
      const held = new Set<string>()
      for (const movie of Option.getOrElse(values.movies, () => [])) held.add(`movie:${movie.tmdbId}`)
      for (const series of Option.getOrElse(values.series, () => [])) {
        if (series.tmdbId !== undefined && series.tmdbId > 0) held.add(`series:${series.tmdbId}`)
      }
      return { held: (kind: TitleKind, tmdbId: number) => held.has(`${kind}:${tmdbId}`), unavailable }
    }
  )
