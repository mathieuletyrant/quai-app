import type { AddTitle } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { ArrDefaults } from "../integrations/seerr.ts"

/**
 * Add (GLOSSARY): a title found in Seerr put straight into Radarr or Sonarr, with every option
 * they have: searched for now (a series' chosen seasons), for later (not monitored), or a series
 * for its next seasons. Seerr's requests can't do the last two, nor ask for a season TMDB doesn't
 * list yet. The title gets what an approved request would: Seerr's default profile, folder and
 * tags. Radarr's or Sonarr's own lookup is the rest of the body, as their sites send it.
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
  id: Schema.optional(Schema.NullOr(Schema.Number)),
  hasFile: Schema.optional(Schema.NullOr(Schema.Boolean)),
  seasons: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ seasonNumber: Schema.Number }))))
})
const decodeLooked = Schema.decodeUnknownSync(Looked)

/** What a lookup says: the title, its id when Radarr or Sonarr already holds it, a movie's file. */
export const looked = (lookup: Lookup): { readonly title?: string; readonly id?: number; readonly hasFile?: true } => {
  const { hasFile, id, title } = decodeLooked(lookup)
  return {
    ...(title === undefined || title === null || title === "" ? {} : { title }),
    ...(id === undefined || id === null || id <= 0 ? {} : { id }),
    ...(hasFile === true ? { hasFile } : {})
  }
}

const common = (lookup: Lookup, defaults: ArrDefaults) => ({
  ...lookup,
  qualityProfileId: defaults.qualityProfileId,
  rootFolderPath: defaults.rootFolderPath,
  tags: [...defaults.tags]
})

/** Radarr's body for a new movie: monitored and searched for now, or not monitored for later. */
export const movieBody = (lookup: Lookup, defaults: ArrDefaults, now: boolean) => ({
  ...common(lookup, defaults),
  ...(defaults.minimumAvailability === undefined ? {} : { minimumAvailability: defaults.minimumAvailability }),
  monitored: now,
  addOptions: { monitor: now ? "movieOnly" : "none", searchForMovie: now }
})

/** A series' seasons, the chosen ones monitored; the specials never. */
const seasonsChosen = (lookup: Lookup, chosen: ReadonlyArray<number>) =>
  (decodeLooked(lookup).seasons ?? []).map((season) => ({
    ...season,
    monitored: season.seasonNumber > 0 && chosen.includes(season.seasonNumber)
  }))

/** Whether every season but the specials is chosen: the whole series, its new seasons with it. */
const wholeSeries = (lookup: Lookup, chosen: ReadonlyArray<number>) => {
  const all = (decodeLooked(lookup).seasons ?? []).filter((season) => season.seasonNumber > 0)
  return all.length > 0 && all.every((season) => chosen.includes(season.seasonNumber))
}

/**
 * Sonarr's body for a new series. Now: its chosen seasons monitored and searched for, its new
 * seasons too when every season is chosen. Later: not monitored. Next seasons: monitored, only the
 * episodes yet to air (Sonarr's `future`) and each season Sonarr finds later; what aired stays.
 */
export const seriesBody = (lookup: Lookup, defaults: ArrDefaults, request: AddTitle) => {
  const base = {
    ...common(lookup, defaults),
    ...(defaults.languageProfileId === undefined ? {} : { languageProfileId: defaults.languageProfileId }),
    seasonFolder: defaults.seasonFolder ?? true
  }
  const noSearch = { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
  switch (request.mode) {
    case "now": {
      const chosen = request.seasons ?? []
      return {
        ...base,
        // No `monitor` option: Sonarr then keeps the seasons as they are sent.
        seasons: seasonsChosen(lookup, chosen),
        monitored: true,
        monitorNewItems: wholeSeries(lookup, chosen) ? "all" : "none",
        addOptions: { searchForMissingEpisodes: true, searchForCutoffUnmetEpisodes: false }
      }
    }
    case "later":
      return { ...base, monitored: false, monitorNewItems: "all", addOptions: { monitor: "none", ...noSearch } }
    case "nextSeasons":
      return { ...base, monitored: true, monitorNewItems: "all", addOptions: { monitor: "future", ...noSearch } }
  }
}

/** What adding a title takes: a new one posted, one Radarr or Sonarr holds changed, or refused. */
export type AddPlan =
  | { readonly _tag: "Post"; readonly call: CallRequest }
  | { readonly _tag: "Change"; readonly id: number; readonly calls: ReadonlyArray<CallRequest> }
  | { readonly _tag: "Refused"; readonly message: string }

/** What the app asked doesn't fit the title: a movie's seasons, a series now without one. */
export const misasked = (request: AddTitle): string | undefined => {
  const seasons = request.seasons ?? []
  if (request.kind === "movie") {
    if (request.mode === "nextSeasons" || seasons.length > 0) return "A movie has no seasons"
    return undefined
  }
  if (request.mode === "now" && seasons.length === 0) return "Choose at least one season"
  if (request.mode !== "now" && seasons.length > 0) return "Seasons are chosen only to search for them now"
  return undefined
}

/**
 * A movie Radarr holds: now, monitored and searched for unless its file is there; never added
 * again for later.
 */
const movieHeld = (id: number, hasFile: boolean, request: AddTitle): AddPlan => {
  if (request.mode !== "now") return { _tag: "Refused", message: "Radarr already has it" }
  if (hasFile) return { _tag: "Refused", message: "It's already on disk" }
  return {
    _tag: "Change",
    id,
    calls: [
      { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [id], monitored: true } },
      { service: "radarr", method: "POST", path: "/api/v3/command", body: { name: "MoviesSearch", movieIds: [id] } }
    ]
  }
}

/**
 * A series Sonarr holds: now, its chosen seasons monitored and searched for (more seasons); its
 * next seasons, followed; never added again for later.
 */
const seriesHeld = (id: number, request: AddTitle): AddPlan => {
  if (request.mode === "later") return { _tag: "Refused", message: "Sonarr already has it" }
  if (request.mode === "nextSeasons") {
    return {
      _tag: "Change",
      id,
      calls: [{
        service: "sonarr",
        method: "PUT",
        path: "/api/v3/series/editor",
        body: { seriesIds: [id], monitored: true, monitorNewItems: "all" }
      }]
    }
  }
  const chosen = [...new Set(request.seasons ?? [])].sort((left, right) => left - right)
  return {
    _tag: "Change",
    id,
    calls: [
      // Sonarr monitors a season's episodes when the season becomes monitored.
      {
        service: "sonarr",
        method: "POST",
        path: "/api/v3/seasonpass",
        body: {
          series: [{ id, monitored: true, seasons: chosen.map((seasonNumber) => ({ seasonNumber, monitored: true })) }]
        }
      },
      ...chosen.map((seasonNumber): CallRequest => ({
        service: "sonarr",
        method: "POST",
        path: "/api/v3/command",
        body: { name: "SeasonSearch", seriesId: id, seasonNumber }
      }))
    ]
  }
}

/** What adding the title takes, from Radarr's or Sonarr's lookup of it and Seerr's defaults. */
export const addPlan = (lookup: Lookup, defaults: ArrDefaults, request: AddTitle): AddPlan => {
  const held = looked(lookup)
  if (request.kind === "movie") {
    if (held.id !== undefined) return movieHeld(held.id, held.hasFile === true, request)
    return {
      _tag: "Post",
      call: {
        service: "radarr",
        method: "POST",
        path: "/api/v3/movie",
        body: movieBody(lookup, defaults, request.mode === "now")
      }
    }
  }
  if (held.id !== undefined) return seriesHeld(held.id, request)
  return {
    _tag: "Post",
    call: { service: "sonarr", method: "POST", path: "/api/v3/series", body: seriesBody(lookup, defaults, request) }
  }
}

/** What Radarr or Sonarr answers once it added the title: its id. */
export const Added = Schema.Struct({ id: Schema.Number })

/** The journal's line: "Added Dune for later from iPhone de Julie". */
export const addedText = (request: AddTitle, title: string, from: string, held: boolean) => {
  const how = request.mode === "later"
    ? "for later"
    : request.mode === "nextSeasons"
    ? "for its next seasons"
    : request.kind === "series"
    ? `(${seasonsLabel(request.seasons ?? [])})`
    : ""
  return `${held ? "Monitored" : "Added"} ${title}${how === "" ? "" : ` ${how}`} from ${from}`
}

/** "season 2", "seasons 1–3", "seasons 1, 3". */
const seasonsLabel = (seasons: ReadonlyArray<number>) => {
  const sorted = [...new Set(seasons)].sort((left, right) => left - right)
  if (sorted.length === 1) return `season ${sorted[0]}`
  const run = sorted.every((season, index) => index === 0 || season === sorted[index - 1]! + 1)
  return run ? `seasons ${sorted[0]}–${sorted[sorted.length - 1]}` : `seasons ${sorted.join(", ")}`
}
