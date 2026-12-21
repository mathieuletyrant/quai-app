import type { AddTitle } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { epochSeconds, type QualityProfiles } from "../integrations/arr.ts"
import { monitorMovie } from "../integrations/radarr.ts"
import { monitorNewSeasons } from "../integrations/sonarr.ts"

/**
 * Add (GLOSSARY): a title the *Search* found put straight into Radarr or Sonarr, with every option
 * they have: searched for now (a series' chosen seasons), for later (not monitored), or a series
 * for its next seasons. Seerr has no part in it. The title gets the profile, folder and tags of the
 * title last added there, by anyone (read from the service, never kept by Quai), unless the profile
 * and folder were chosen. Radarr's or Sonarr's own lookup is the rest of the body, as their sites
 * send it.
 */

/** Radarr's lookup of one movie by TMDB id: a 404 when TMDB doesn't know it. */
export const movieLookupPath = (tmdbId: number) => `/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`

/**
 * Sonarr's lookup term for one series: its TVDB id, Sonarr's own, else its TMDB id (For you, a
 * person's page name a series only by it), which Sonarr finds through TheTVDB.
 */
export const seriesLookupTerm = (ids: Pick<AddTitle, "tvdbId" | "tmdbId">) =>
  ids.tvdbId !== undefined ? `tvdb:${ids.tvdbId}` : `tmdb:${ids.tmdbId}`

/** What a title is added with. */
export interface AddSettings {
  readonly qualityProfileId: number
  readonly rootFolderPath: string
  readonly tags: ReadonlyArray<number>
  readonly minimumAvailability?: string
  readonly seasonFolder?: boolean
  readonly languageProfileId?: number
}

/** How Radarr or Sonarr lists a title it holds: when and how it was added. */
export interface AddedTitle {
  readonly added?: string | undefined
  readonly qualityProfileId?: number | undefined
  readonly rootFolderPath?: string | undefined
  readonly tags?: ReadonlyArray<number> | undefined
  readonly minimumAvailability?: string | undefined
  readonly seasonFolder?: boolean | undefined
  readonly languageProfileId?: number | undefined
}

/** The title last added, by anyone: what the next one gets. */
export const lastAdded = <T extends AddedTitle>(titles: ReadonlyArray<T>): T | undefined =>
  titles.reduce<T | undefined>(
    (last, title) => (epochSeconds(title.added) ?? 0) > (epochSeconds(last?.added) ?? 0) ? title : last,
    undefined
  )

/** One root folder however it is written: Radarr lists `/movies/` for a folder it calls `/movies`. */
const sameFolder = (left: string, right: string | undefined) =>
  right !== undefined && left.replace(/\/+$/, "") === right.replace(/\/+$/, "")

/** What adding to Radarr or Sonarr offers, and what is chosen unless the iPhone chose otherwise. */
export interface Choices {
  readonly profiles: typeof QualityProfiles.Type
  readonly folders: ReadonlyArray<string>
  /** None while the service has no profile or no root folder: nothing can be added. */
  readonly settings?: AddSettings
}

/**
 * The profile, folder and tags of the title last added, its folder as Radarr or Sonarr lists it;
 * the first profile and folder while it holds none, or when the last one's are gone.
 */
export const choicesOf = (
  titles: ReadonlyArray<AddedTitle>,
  profiles: typeof QualityProfiles.Type,
  folders: ReadonlyArray<string>
): Choices => {
  const last = lastAdded(titles)
  const profile = profiles.find((listed) => listed.id === last?.qualityProfileId) ?? profiles[0]
  const folder = folders.find((listed) => sameFolder(listed, last?.rootFolderPath)) ?? folders[0]
  if (profile === undefined || folder === undefined) return { profiles, folders }
  const languageProfileId = last?.languageProfileId
  return {
    profiles,
    folders,
    settings: {
      qualityProfileId: profile.id,
      rootFolderPath: folder,
      tags: [...(last?.tags ?? [])],
      ...(last?.minimumAvailability === undefined ? {} : { minimumAvailability: last.minimumAvailability }),
      ...(last?.seasonFolder === undefined ? {} : { seasonFolder: last.seasonFolder }),
      ...(languageProfileId === undefined || languageProfileId <= 0 ? {} : { languageProfileId })
    }
  }
}

/** The settings a title is added with: the profile and folder chosen, when Radarr or Sonarr lists them. */
export const chosenSettings = (
  choices: Choices,
  request: Pick<AddTitle, "qualityProfileId" | "rootFolderPath">,
  service: string
): AddSettings | string => {
  if (choices.settings === undefined) return `${service} has no quality profile or root folder`
  const { qualityProfileId, rootFolderPath } = request
  if (qualityProfileId !== undefined && !choices.profiles.some((profile) => profile.id === qualityProfileId)) {
    return `${service} no longer has that quality profile`
  }
  const folder = rootFolderPath === undefined
    ? undefined
    : choices.folders.find((listed) => sameFolder(listed, rootFolderPath))
  if (rootFolderPath !== undefined && folder === undefined) return `${service} no longer has that folder`
  return {
    ...choices.settings,
    ...(qualityProfileId === undefined ? {} : { qualityProfileId }),
    ...(folder === undefined ? {} : { rootFolderPath: folder })
  }
}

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

const common = (lookup: Lookup, settings: AddSettings) => ({
  ...lookup,
  qualityProfileId: settings.qualityProfileId,
  rootFolderPath: settings.rootFolderPath,
  tags: [...settings.tags]
})

/**
 * Radarr's body for a new movie: monitored and searched for now (not `searched`: its release is
 * picked from an interactive search), or not monitored for later.
 */
export const movieBody = (lookup: Lookup, settings: AddSettings, now: boolean, searched = now) => ({
  ...common(lookup, settings),
  ...(settings.minimumAvailability === undefined ? {} : { minimumAvailability: settings.minimumAvailability }),
  monitored: now,
  addOptions: { monitor: now ? "movieOnly" : "none", searchForMovie: now && searched }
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
 * Sonarr's body for a new series. Now: its chosen seasons monitored and searched for (not searched
 * for an interactive search), its new seasons too when every season is chosen. Later: not monitored. Next seasons: monitored, only the
 * episodes yet to air (Sonarr's `future`) and each season Sonarr finds later; what aired stays.
 */
export const seriesBody = (lookup: Lookup, settings: AddSettings, request: AddTitle) => {
  const base = {
    ...common(lookup, settings),
    ...(settings.languageProfileId === undefined ? {} : { languageProfileId: settings.languageProfileId }),
    seasonFolder: settings.seasonFolder ?? true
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
        addOptions: { searchForMissingEpisodes: !picked(request), searchForCutoffUnmetEpisodes: false }
      }
    }
    case "later":
      return { ...base, monitored: false, monitorNewItems: "all", addOptions: { monitor: "none", ...noSearch } }
    case "nextSeasons":
      return { ...base, monitored: true, monitorNewItems: "all", addOptions: { monitor: "future", ...noSearch } }
  }
}

/** Added for an interactive search (GLOSSARY: Add): monitored, nothing searched, its release picked in the app. */
const picked = (request: AddTitle) => request.interactiveSearch === true

/** What adding a title takes: a new one posted, one Radarr or Sonarr holds changed, or refused. */
export type AddPlan =
  | { readonly _tag: "Post"; readonly call: CallRequest }
  | { readonly _tag: "Change"; readonly id: number; readonly calls: ReadonlyArray<CallRequest> }
  | { readonly _tag: "Refused"; readonly message: string }

/**
 * What the app asked doesn't fit the title: a movie without its TMDB id or with seasons, a series
 * without an id, or now without a season.
 */
export const misasked = (request: AddTitle): string | undefined => {
  const seasons = request.seasons ?? []
  if (picked(request) && request.mode !== "now") return "An interactive search is for a title added now"
  if (request.kind === "movie") {
    if (request.tmdbId === undefined) return "A movie is added by its TMDB id"
    if (request.mode === "nextSeasons" || seasons.length > 0) return "A movie has no seasons"
    return undefined
  }
  if (request.tvdbId === undefined && request.tmdbId === undefined) return "A series is added by its TVDB id"
  if (request.mode === "now" && seasons.length === 0) return "Choose at least one season"
  if (request.mode !== "now" && seasons.length > 0) return "Seasons are chosen only to search for them now"
  return undefined
}

/**
 * A movie Radarr holds: now, monitored and searched for (not searched for an interactive search)
 * unless its file is there; never added again for later.
 */
const movieHeld = (id: number, hasFile: boolean, request: AddTitle): AddPlan => {
  if (request.mode !== "now") return { _tag: "Refused", message: "Radarr already has it" }
  if (hasFile) return { _tag: "Refused", message: "It's already on disk" }
  return {
    _tag: "Change",
    id,
    calls: [
      monitorMovie(id),
      ...(picked(request) ? [] : [{
        service: "radarr" as const,
        method: "POST" as const,
        path: "/api/v3/command",
        body: { name: "MoviesSearch", movieIds: [id] }
      }])
    ]
  }
}

/**
 * A series Sonarr holds: now, its chosen seasons monitored and searched for (more seasons; not
 * searched for an interactive search); its next seasons, followed; never added again for later.
 */
const seriesHeld = (id: number, request: AddTitle): AddPlan => {
  if (request.mode === "later") return { _tag: "Refused", message: "Sonarr already has it" }
  if (request.mode === "nextSeasons") {
    return {
      _tag: "Change",
      id,
      calls: [monitorNewSeasons(id)]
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
      ...(picked(request) ? [] : chosen).map((seasonNumber): CallRequest => ({
        service: "sonarr",
        method: "POST",
        path: "/api/v3/command",
        body: { name: "SeasonSearch", seriesId: id, seasonNumber }
      }))
    ]
  }
}

/** What adding the title takes, from Radarr's or Sonarr's lookup of it and what it is added with. */
export const addPlan = (lookup: Lookup, settings: AddSettings, request: AddTitle): AddPlan => {
  const held = looked(lookup)
  if (request.kind === "movie") {
    if (held.id !== undefined) return movieHeld(held.id, held.hasFile === true, request)
    return {
      _tag: "Post",
      call: {
        service: "radarr",
        method: "POST",
        path: "/api/v3/movie",
        body: movieBody(lookup, settings, request.mode === "now", !picked(request))
      }
    }
  }
  if (held.id !== undefined) return seriesHeld(held.id, request)
  return {
    _tag: "Post",
    call: { service: "sonarr", method: "POST", path: "/api/v3/series", body: seriesBody(lookup, settings, request) }
  }
}

/** What Radarr or Sonarr answers once it added the title: its id. */
export const Added = Schema.Struct({ id: Schema.Number })

/** The journal's line: "Added Dune for later from iPhone de Julie"; "…, its release to pick" for an interactive search. */
export const addedText = (request: AddTitle, title: string, from: string, held: boolean) => {
  const how = request.mode === "later"
    ? "for later"
    : request.mode === "nextSeasons"
    ? "for its next seasons"
    : request.kind === "series"
    ? `(${seasonsLabel(request.seasons ?? [])})`
    : ""
  const pick = picked(request) ? ", its release to pick" : ""
  return `${held ? "Monitored" : "Added"} ${title}${how === "" ? "" : ` ${how}`} from ${from}${pick}`
}

/** "season 2", "seasons 1–3", "seasons 1, 3". */
const seasonsLabel = (seasons: ReadonlyArray<number>) => {
  const sorted = [...new Set(seasons)].sort((left, right) => left - right)
  if (sorted.length === 1) return `season ${sorted[0]}`
  const run = sorted.every((season, index) => index === 0 || season === sorted[index - 1]! + 1)
  return run ? `seasons ${sorted[0]}–${sorted[sorted.length - 1]}` : `seasons ${sorted.join(", ")}`
}
