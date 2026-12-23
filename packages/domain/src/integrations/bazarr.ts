import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"

/**
 * Bazarr: the subtitles beside the library's files. It follows Radarr and Sonarr and names a movie
 * and an episode by their ids there. What is missing is its own word, from its languages profiles.
 */
const service = "bazarr"

/** Its version: it needs the key, and says nothing secret Quai reads. */
export const BazarrStatus = Schema.Struct({ data: Schema.Struct({ bazarr_version: Schema.String }) })

export const bazarrStatusRead: Read<typeof BazarrStatus.Type> = {
  service,
  path: "/api/system/status",
  schema: BazarrStatus
}

/** `GET /badges`: how many episodes and movies miss a subtitle its profiles want. */
export const Badges = Schema.Struct({
  episodes: Schema.optional(Schema.Number),
  movies: Schema.optional(Schema.Number)
})
export const badgesRead: Read<typeof Badges.Type> = { service, path: "/api/badges", schema: Badges, tolerated: true }

/** Subtitles in one language, as Bazarr says them: those a file has, or those it misses. */
const BazarrLanguage = Schema.Struct({
  /** ISO 639-1, or a code of Bazarr's own (`ownCodes`). Null for a language it doesn't know. */
  code2: Schema.optional(Schema.NullOr(Schema.String)),
  /** Only what is said in another language than the film's. */
  forced: Schema.optional(Schema.NullOr(Schema.Boolean)),
  /** For the hearing impaired. */
  hi: Schema.optional(Schema.NullOr(Schema.Boolean))
})
export type BazarrLanguage = typeof BazarrLanguage.Type

const languages = {
  subtitles: Schema.optional(Schema.NullOr(Schema.Array(BazarrLanguage))),
  missing_subtitles: Schema.optional(Schema.NullOr(Schema.Array(BazarrLanguage)))
}

export const BazarrMovies = Schema.Struct({
  data: Schema.Array(Schema.Struct({ radarrId: Schema.Number, ...languages }))
})

export const BazarrEpisodes = Schema.Struct({
  data: Schema.Array(Schema.Struct({ sonarrEpisodeId: Schema.Number, ...languages }))
})

/** What Bazarr says of one file: a row of either answer. */
export type BazarrFile = Pick<(typeof BazarrMovies.Type)["data"][number], keyof typeof languages>

/** One movie, by its Radarr id; no row for one Bazarr hasn't taken from Radarr yet. */
export const bazarrMovieRead = (radarrId: number): Read<typeof BazarrMovies.Type> & { readonly service: "bazarr" } => ({
  service,
  path: `/api/movies?radarrid%5B%5D=${radarrId}`,
  schema: BazarrMovies
})

/** Every episode Bazarr knows of a series, by its Sonarr id. */
export const bazarrEpisodesRead = (
  sonarrId: number
): Read<typeof BazarrEpisodes.Type> & { readonly service: "bazarr" } => ({
  service,
  path: `/api/episodes?seriesid%5B%5D=${sonarrId}`,
  schema: BazarrEpisodes
})

/** The codes Bazarr makes up for what ISO 639-1 doesn't tell apart, as every iPhone knows them (BCP 47). */
const ownCodes: Readonly<Record<string, string>> = { pb: "pt-BR", zt: "zh-Hant", ea: "es-419" }

/** The language as the app names it. */
export const languageOf = (code2: string): string => ownCodes[code2] ?? code2

/** Whose subtitles are looked for: Radarr's id of the movie, or Sonarr's of the series and the episode. */
export type SubtitlesTarget =
  | { readonly radarrId: number }
  | { readonly sonarrId: number; readonly episodeId: number }

/**
 * Has Bazarr look for one file's missing subtitles in one language, and save what it finds beside the
 * file. It queues the search and answers at once: whether it found any is known only by reading again.
 * It reads the query, its flags as "True" and "False".
 */
export const searchSubtitlesCall = (
  target: SubtitlesTarget,
  wanted: { readonly code2: string; readonly forced: boolean; readonly hi: boolean }
): CallRequest => {
  const flag = (on: boolean) => on ? "True" : "False"
  const asked = `language=${encodeURIComponent(wanted.code2)}&forced=${flag(wanted.forced)}&hi=${flag(wanted.hi)}`
  return {
    service,
    method: "PATCH",
    path: "radarrId" in target
      ? `/api/movies/subtitles?radarrid=${target.radarrId}&${asked}`
      : `/api/episodes/subtitles?seriesid=${target.sonarrId}&episodeid=${target.episodeId}&${asked}`
  }
}
