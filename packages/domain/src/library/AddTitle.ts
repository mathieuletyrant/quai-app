import type { AddMode } from "@quai/api"
import { Schema } from "effect"
import type { ArrDefaults } from "../integrations/seerr.ts"

/**
 * Add (GLOSSARY): a title found in Seerr put straight into Radarr or Sonarr, without downloading
 * anything now. Seerr can't: a request downloads what it names, and a season TMDB doesn't list yet
 * can't be asked for. The title gets what an approved request would: Seerr's default profile,
 * folder and tags. Radarr's or Sonarr's own lookup is the rest of the body, as their sites send it.
 */

/** Radarr's lookup of one movie by TMDB id: a 404 when TMDB doesn't know it. */
export const movieLookupPath = (tmdbId: number) => `/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`

/** Sonarr's lookup by TVDB id: a list, of one series when it knows it. */
export const seriesLookupPath = (tvdbId: number) => `/api/v3/series/lookup?term=tvdb%3A${tvdbId}`

/** A lookup kept whole: Radarr and Sonarr take back every field they gave. */
export const Lookup = Schema.Record(Schema.String, Schema.Unknown)
export type Lookup = typeof Lookup.Type

export const SeriesLookup = Schema.Array(Lookup)

const Looked = Schema.Struct({
  title: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.Number))
})
const decodeLooked = Schema.decodeUnknownSync(Looked)

/** Its title, and its id when Radarr or Sonarr already holds it (the lookup says so). */
export const looked = (lookup: Lookup): { readonly title?: string; readonly id?: number } => {
  const { id, title } = decodeLooked(lookup)
  return {
    ...(title === undefined || title === null || title === "" ? {} : { title }),
    ...(id === undefined || id === null || id <= 0 ? {} : { id })
  }
}

const common = (lookup: Lookup, defaults: ArrDefaults) => ({
  ...lookup,
  qualityProfileId: defaults.qualityProfileId,
  rootFolderPath: defaults.rootFolderPath,
  tags: [...defaults.tags]
})

/** Radarr's body for a movie added for later: not monitored, nothing searched. */
export const movieBody = (lookup: Lookup, defaults: ArrDefaults) => ({
  ...common(lookup, defaults),
  ...(defaults.minimumAvailability === undefined ? {} : { minimumAvailability: defaults.minimumAvailability }),
  monitored: false,
  addOptions: { monitor: "none", searchForMovie: false }
})

/**
 * Sonarr's body for a series added for later (not monitored) or for its next seasons: monitored,
 * only the episodes yet to air (Sonarr's `future`), and each season Sonarr finds later. Nothing is
 * searched: what aired stays as it is.
 */
export const seriesBody = (lookup: Lookup, defaults: ArrDefaults, mode: AddMode) => ({
  ...common(lookup, defaults),
  ...(defaults.languageProfileId === undefined ? {} : { languageProfileId: defaults.languageProfileId }),
  seasonFolder: defaults.seasonFolder ?? true,
  monitored: mode === "nextSeasons",
  monitorNewItems: "all",
  addOptions: {
    monitor: mode === "nextSeasons" ? "future" : "none",
    searchForMissingEpisodes: false,
    searchForCutoffUnmetEpisodes: false
  }
})

/** What Radarr or Sonarr answers once it added the title: its id. */
export const Added = Schema.Struct({ id: Schema.Number })

/** The journal's line: "Added Dune for later from iPhone de Julie". */
export const addedText = (mode: AddMode, title: string, from: string) =>
  `Added ${title} ${mode === "later" ? "for later" : "for its next seasons"} from ${from}`
