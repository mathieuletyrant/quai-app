import { type AddSearch, type AddTitle, say } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { epochSeconds, type QualityProfiles, type Tags } from "../integrations/arr.ts"
import { libraryServices } from "../integrations/libraryServices.ts"
import { monitorMovie, searchMovie } from "../integrations/radarr.ts"
import { followSeries, monitorSeasonsOf, searchSeason } from "../integrations/sonarr.ts"

/**
 * Add (GLOSSARY): a title the *Search* found put straight into Radarr or Sonarr, with the options
 * they have: monitored or not, searched for now, by an interactive search or not at all (a series'
 * chosen seasons), or a series for its next seasons. Seerr has no part in it. The title gets the profile, folder and tags of the
 * title last added there, by anyone (read from the service, never kept by Quai), unless the profile,
 * the folder or the tags were chosen. Radarr's or Sonarr's own lookup is the rest of the body, as their sites
 * send it.
 */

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
    (lastTitle, title) => (epochSeconds(title.added) ?? 0) > (epochSeconds(lastTitle?.added) ?? 0) ? title : lastTitle,
    undefined
  )

/** One root folder however it is written: Radarr lists `/movies/` for a folder it calls `/movies`. */
export const sameFolder = (left: string, right: string | undefined) =>
  right !== undefined && left.replace(/\/+$/, "") === right.replace(/\/+$/, "")

/** What adding to Radarr or Sonarr offers, and what is chosen unless the iPhone chose otherwise. */
export interface Choices {
  readonly profiles: typeof QualityProfiles.Type
  readonly folders: ReadonlyArray<string>
  /** Every tag of the service; absent when it didn't list them: none can be chosen then. */
  readonly tags?: typeof Tags.Type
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
  folders: ReadonlyArray<string>,
  tags?: typeof Tags.Type
): Choices => {
  const lastTitle = lastAdded(titles)
  const profile = profiles.find((listedProfile) => listedProfile.id === lastTitle?.qualityProfileId) ?? profiles[0]
  const folder = folders.find((listedFolder) => sameFolder(listedFolder, lastTitle?.rootFolderPath)) ?? folders[0]
  const listedChoices = { profiles, folders, ...(tags === undefined ? {} : { tags }) }
  if (profile === undefined || folder === undefined) return listedChoices
  const languageProfileId = lastTitle?.languageProfileId
  return {
    ...listedChoices,
    settings: {
      qualityProfileId: profile.id,
      rootFolderPath: folder,
      tags: [...(lastTitle?.tags ?? [])],
      ...(lastTitle?.minimumAvailability === undefined ? {} : { minimumAvailability: lastTitle.minimumAvailability }),
      ...(lastTitle?.seasonFolder === undefined ? {} : { seasonFolder: lastTitle.seasonFolder }),
      ...(languageProfileId === undefined || languageProfileId <= 0 ? {} : { languageProfileId })
    }
  }
}

/** A tag asked that the service doesn't list. */
export const unlistedTag = (askedTags: ReadonlyArray<number> | undefined, listedTags: typeof Tags.Type) =>
  (askedTags ?? []).some((id) => !listedTags.some((tag) => tag.id === id))

/** The tags by label, as a menu lists them. */
export const byLabel = (tags: typeof Tags.Type) =>
  [...tags].sort((left, right) => left.label.localeCompare(right.label, "en"))

/** Those of these tags the service still lists, each once. */
export const amongListed = (ids: ReadonlyArray<number>, listedTags: typeof Tags.Type) =>
  distinctInOrder(ids).filter((id) => listedTags.some((tag) => tag.id === id))

/** Numbers each once, the smallest first: tags by id, as Radarr or Sonarr keeps them, or seasons. */
export const distinctInOrder = (numbers: ReadonlyArray<number>) =>
  [...new Set(numbers)].sort((left, right) => left - right)

/** The settings a title is added with: the profile, folder and tags chosen, when Radarr or Sonarr lists them. */
export const chosenSettings = (
  choices: Choices,
  request: Pick<AddTitle, "qualityProfileId" | "rootFolderPath" | "tags">,
  service: string
): AddSettings | string => {
  if (choices.settings === undefined) {
    return say("addTitle.noProfileOrFolder", { service })
  }
  const { qualityProfileId, rootFolderPath, tags } = request
  // Not listed this time: said so, never taken for a tag that is gone.
  if (tags !== undefined && choices.tags === undefined) {
    return say("addTitle.tagsNotListed", { service })
  }
  if (unlistedTag(tags, choices.tags ?? [])) {
    return say("addTitle.tagGone", { service })
  }
  if (qualityProfileId !== undefined && !choices.profiles.some((profile) => profile.id === qualityProfileId)) {
    return say("addTitle.profileGone", { service })
  }
  const folder = rootFolderPath === undefined
    ? undefined
    : choices.folders.find((listedFolder) => sameFolder(listedFolder, rootFolderPath))
  if (rootFolderPath !== undefined && folder === undefined) {
    return say("addTitle.folderGone", { service })
  }
  return {
    ...choices.settings,
    ...(qualityProfileId === undefined ? {} : { qualityProfileId }),
    ...(folder === undefined ? {} : { rootFolderPath: folder }),
    ...(tags === undefined ? {} : { tags: distinctInOrder(tags) })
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

/** The two settings of an add (GLOSSARY: Add): whether it is monitored, and what is searched at once. */
export interface Asked {
  readonly monitor: boolean
  readonly search: AddSearch
}

/**
 * What an add asks: its `monitor` and `search`; else an older app's `mode`, which says both (now:
 * monitored and searched for, its release picked with `interactiveSearch`; later: neither). None
 * for a series' next seasons, an add of its own that has neither setting.
 */
export const asked = (request: AddTitle): Asked | undefined => {
  if (request.mode === "nextSeasons") return undefined
  const now = request.mode !== "later"
  const search = request.interactiveSearch === true ? "interactive" : now ? "now" : "none"
  return { monitor: request.monitor ?? now, search: request.search ?? search }
}

/** Nothing asked of Radarr or Sonarr but to hold the title. */
const neither = ({ monitor, search }: Asked) => !monitor && search === "none"

/**
 * Radarr's body for a new movie: monitored or not, and searched for only by `now` (Radarr skips
 * that search for a movie it doesn't monitor: `misasked` refuses it).
 */
export const movieBody = (lookup: Lookup, settings: AddSettings, { monitor, search }: Asked) => ({
  ...common(lookup, settings),
  ...(settings.minimumAvailability === undefined ? {} : { minimumAvailability: settings.minimumAvailability }),
  monitored: monitor,
  addOptions: { monitor: monitor ? "movieOnly" : "none", searchForMovie: search === "now" }
})

/** Whether every season but the specials is chosen: the whole series, its new seasons with it. */
const wholeSeries = (lookup: Lookup, chosenSeasons: ReadonlyArray<number>) => {
  const allSeasons = (decodeLooked(lookup).seasons ?? []).filter((season) => season.seasonNumber > 0)
  return allSeasons.length > 0 && allSeasons.every((season) => chosenSeasons.includes(season.seasonNumber))
}

/**
 * Sonarr's body for a new series. Monitored: its chosen seasons, searched for by `now` only, its
 * new seasons too when every season is chosen. Not monitored: no season is. Next seasons:
 * monitored, only the episodes yet to air (Sonarr's `future`) and each season Sonarr finds later;
 * what aired stays.
 */
export const seriesBody = (lookup: Lookup, settings: AddSettings, request: AddTitle) => {
  const base = {
    ...common(lookup, settings),
    // Over the lookup's own, which Sonarr always gives as standard.
    ...(request.seriesType === undefined ? {} : { seriesType: request.seriesType }),
    ...(settings.languageProfileId === undefined ? {} : { languageProfileId: settings.languageProfileId }),
    seasonFolder: settings.seasonFolder ?? true
  }
  const noSearch = { searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false }
  const monitorAndSearch = asked(request)
  if (monitorAndSearch === undefined) {
    return { ...base, monitored: true, monitorNewItems: "all", addOptions: { monitor: "future", ...noSearch } }
  }
  if (!monitorAndSearch.monitor) {
    return { ...base, monitored: false, monitorNewItems: "all", addOptions: { monitor: "none", ...noSearch } }
  }
  const chosenSeasons = request.seasons ?? []
  return {
    ...base,
    // No `monitor` option: Sonarr then keeps the seasons as they are sent.
    seasons: (decodeLooked(lookup).seasons ?? []).map((season) => ({
      ...season,
      // The specials never.
      monitored: season.seasonNumber > 0 && chosenSeasons.includes(season.seasonNumber)
    })),
    monitored: true,
    monitorNewItems: wholeSeries(lookup, chosenSeasons) ? "all" : "none",
    addOptions: { searchForMissingEpisodes: monitorAndSearch.search === "now", searchForCutoffUnmetEpisodes: false }
  }
}

/** What adding a title takes: a new one posted, one Radarr or Sonarr holds changed, or refused. */
export type AddPlan =
  | { readonly _tag: "Post"; readonly call: CallRequest }
  | { readonly _tag: "Change"; readonly id: number; readonly calls: ReadonlyArray<CallRequest> }
  | { readonly _tag: "Refused"; readonly message: string }

/** What the two settings can't be: neither Radarr nor Sonarr searches what it doesn't monitor. */
const unsearchable = (request: AddTitle, monitorAndSearch: Asked | undefined): string | undefined => {
  // An older app's, by its `mode`.
  if (request.interactiveSearch === true && request.mode !== "now") {
    return say("addTitle.interactiveSearchNow")
  }
  if (monitorAndSearch === undefined || monitorAndSearch.monitor) return undefined
  const { search } = monitorAndSearch
  if (search === "now") {
    return say("addTitle.searchNowMonitored")
  }
  if (search === "interactive" && request.kind === "series") {
    return say("addTitle.interactiveSearchSeries")
  }
  return undefined
}

/**
 * What the app asked doesn't fit the title: a movie without its TMDB id or with seasons, a series
 * without an id, seasons monitored or searched without one, or a search of what isn't monitored.
 */
export const misasked = (request: AddTitle): string | undefined => {
  const seasons = request.seasons ?? []
  const monitorAndSearch = asked(request)
  const whyUnsearchable = unsearchable(request, monitorAndSearch)
  if (whyUnsearchable !== undefined) return whyUnsearchable
  if (request.kind === "movie") {
    if (request.tmdbId === undefined) {
      return say("addTitle.movieByTmdbId")
    }
    if (monitorAndSearch === undefined || seasons.length > 0) {
      return say("addTitle.movieNoSeasons")
    }
    return undefined
  }
  if (request.tvdbId === undefined && request.tmdbId === undefined) {
    return say("addTitle.seriesByTvdbId")
  }
  const chooses = monitorAndSearch !== undefined && !neither(monitorAndSearch)
  if (chooses && seasons.length === 0) {
    return say("addTitle.chooseSeason")
  }
  if (!chooses && seasons.length > 0) {
    return say("addTitle.seasonsToMonitorOrSearch")
  }
  return undefined
}

/**
 * A movie Radarr holds: monitored and searched for as asked, unless its file is there; never added
 * again with nothing asked. Not monitored, its release to pick: nothing to change.
 */
const movieHeld = (id: number, hasFile: boolean, { monitor, search }: Asked): AddPlan => {
  if (neither({ monitor, search })) {
    return { _tag: "Refused", message: say("addTitle.radarrHasIt") }
  }
  if (hasFile) {
    return { _tag: "Refused", message: say("addTitle.onDisk") }
  }
  return {
    _tag: "Change",
    id,
    calls: [
      ...(monitor ? [monitorMovie(id)] : []),
      ...(search === "now" ? [searchMovie(id)] : [])
    ]
  }
}

/**
 * A series Sonarr holds: its chosen seasons monitored (more seasons), searched for by `now` only;
 * its next seasons, followed; never added again with nothing asked.
 */
const seriesHeld = (id: number, request: AddTitle, monitorAndSearch: Asked | undefined): AddPlan => {
  if (monitorAndSearch === undefined) return { _tag: "Change", id, calls: [followSeries(id)] }
  const { monitor, search } = monitorAndSearch
  if (!monitor) {
    return { _tag: "Refused", message: say("addTitle.sonarrHasIt") }
  }
  const chosenSeasons = distinctInOrder(request.seasons ?? [])
  return {
    _tag: "Change",
    id,
    calls: [
      monitorSeasonsOf(id, chosenSeasons),
      ...(search === "now" ? chosenSeasons : []).map((seasonNumber) => searchSeason(id, seasonNumber))
    ]
  }
}

/** What adding the title takes, from Radarr's or Sonarr's lookup of it and what it is added with. */
export const addPlan = (lookup: Lookup, settings: AddSettings, request: AddTitle): AddPlan => {
  const lookedTitle = looked(lookup)
  const monitorAndSearch = asked(request)
  if (request.kind === "movie") {
    if (monitorAndSearch === undefined) {
      return { _tag: "Refused", message: say("addTitle.movieNoSeasons") }
    }
    if (lookedTitle.id !== undefined) return movieHeld(lookedTitle.id, lookedTitle.hasFile === true, monitorAndSearch)
    return {
      _tag: "Post",
      call: libraryServices.movie.add(movieBody(lookup, settings, monitorAndSearch))
    }
  }
  if (lookedTitle.id !== undefined) return seriesHeld(lookedTitle.id, request, monitorAndSearch)
  return {
    _tag: "Post",
    call: libraryServices.series.add(seriesBody(lookup, settings, request))
  }
}

/** What Radarr or Sonarr answers once it added the title: its id. */
export const Added = Schema.Struct({ id: Schema.Number })

/** The journal's line: "Added Dune from iPhone de Julie", then what was left out: "…, not monitored, its release to pick". */
export const addedText = (request: AddTitle, title: string, deviceName: string, alreadyHeld: boolean) => {
  const monitorAndSearch = asked(request)
  const seasons = request.seasons ?? []
  const how = monitorAndSearch === undefined
    ? say("addTitle.forNextSeasons")
    : seasons.length > 0
    ? ` (${seasonsLabel(seasons)})`
    : ""
  const addedWords = alreadyHeld
    ? say("addTitle.monitoredFrom", { title, how, from: deviceName })
    : say("addTitle.addedFrom", { title, how, from: deviceName })
  return [
    addedWords,
    ...(monitorAndSearch === undefined || monitorAndSearch.monitor ? [] : [say("addTitle.notMonitored")]),
    ...(monitorAndSearch?.search === "interactive" ? [say("addTitle.releaseToPick")] : []),
    ...(monitorAndSearch?.search === "none" ? [say("addTitle.nothingSearched")] : [])
  ].join(", ")
}

/** "season 2", "seasons 1–3", "seasons 1, 3". */
const seasonsLabel = (seasons: ReadonlyArray<number>) => {
  const sorted = distinctInOrder(seasons)
  if (sorted.length === 1) return say("addTitle.season", { number: sorted[0]! })
  const run = sorted.every((season, index) => index === 0 || season === sorted[index - 1]! + 1)
  const numbers = run ? `${sorted[0]}–${sorted[sorted.length - 1]}` : sorted.join(", ")
  return say("addTitle.seasons", { numbers })
}
