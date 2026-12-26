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
    (last, title) => (epochSeconds(title.added) ?? 0) > (epochSeconds(last?.added) ?? 0) ? title : last,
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
  const last = lastAdded(titles)
  const profile = profiles.find((listed) => listed.id === last?.qualityProfileId) ?? profiles[0]
  const folder = folders.find((listed) => sameFolder(listed, last?.rootFolderPath)) ?? folders[0]
  const listed = { profiles, folders, ...(tags === undefined ? {} : { tags }) }
  if (profile === undefined || folder === undefined) return listed
  const languageProfileId = last?.languageProfileId
  return {
    ...listed,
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

/** A tag asked that the service doesn't list. */
export const unlistedTag = (asked: ReadonlyArray<number> | undefined, listed: typeof Tags.Type) =>
  (asked ?? []).some((id) => !listed.some((tag) => tag.id === id))

/** The tags by label, as a menu lists them. */
export const byLabel = (tags: typeof Tags.Type) =>
  [...tags].sort((left, right) => left.label.localeCompare(right.label, "en"))

/** Those of these tags the service still lists, each once. */
export const amongListed = (ids: ReadonlyArray<number>, listed: typeof Tags.Type) =>
  tagSet(ids).filter((id) => listed.some((tag) => tag.id === id))

/** The tags as Radarr or Sonarr keeps them: each once, by id. */
export const tagSet = (ids: ReadonlyArray<number>) => [...new Set(ids)].sort((left, right) => left - right)

/** The settings a title is added with: the profile, folder and tags chosen, when Radarr or Sonarr lists them. */
export const chosenSettings = (
  choices: Choices,
  request: Pick<AddTitle, "qualityProfileId" | "rootFolderPath" | "tags">,
  service: string
): AddSettings | string => {
  if (choices.settings === undefined) {
    return say({
      en: `${service} has no quality profile or root folder`,
      fr: `${service} n'a ni profil de qualité ni dossier racine`
    })
  }
  const { qualityProfileId, rootFolderPath, tags } = request
  // Not listed this time: said so, never taken for a tag that is gone.
  if (tags !== undefined && choices.tags === undefined) {
    return say({ en: `${service} didn't list its tags`, fr: `${service} n'a pas listé ses tags` })
  }
  if (unlistedTag(tags, choices.tags ?? [])) {
    return say({ en: `${service} no longer has that tag`, fr: `${service} n'a plus ce tag` })
  }
  if (qualityProfileId !== undefined && !choices.profiles.some((profile) => profile.id === qualityProfileId)) {
    return say({
      en: `${service} no longer has that quality profile`,
      fr: `${service} n'a plus ce profil de qualité`
    })
  }
  const folder = rootFolderPath === undefined
    ? undefined
    : choices.folders.find((listed) => sameFolder(listed, rootFolderPath))
  if (rootFolderPath !== undefined && folder === undefined) {
    return say({ en: `${service} no longer has that folder`, fr: `${service} n'a plus ce dossier` })
  }
  return {
    ...choices.settings,
    ...(qualityProfileId === undefined ? {} : { qualityProfileId }),
    ...(folder === undefined ? {} : { rootFolderPath: folder }),
    ...(tags === undefined ? {} : { tags: tagSet(tags) })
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
  const settled = asked(request)
  if (settled === undefined) {
    return { ...base, monitored: true, monitorNewItems: "all", addOptions: { monitor: "future", ...noSearch } }
  }
  if (!settled.monitor) {
    return { ...base, monitored: false, monitorNewItems: "all", addOptions: { monitor: "none", ...noSearch } }
  }
  const chosen = request.seasons ?? []
  return {
    ...base,
    // No `monitor` option: Sonarr then keeps the seasons as they are sent.
    seasons: seasonsChosen(lookup, chosen),
    monitored: true,
    monitorNewItems: wholeSeries(lookup, chosen) ? "all" : "none",
    addOptions: { searchForMissingEpisodes: settled.search === "now", searchForCutoffUnmetEpisodes: false }
  }
}

/** What adding a title takes: a new one posted, one Radarr or Sonarr holds changed, or refused. */
export type AddPlan =
  | { readonly _tag: "Post"; readonly call: CallRequest }
  | { readonly _tag: "Change"; readonly id: number; readonly calls: ReadonlyArray<CallRequest> }
  | { readonly _tag: "Refused"; readonly message: string }

/** What the two settings can't be: neither Radarr nor Sonarr searches what it doesn't monitor. */
const unsearchable = (request: AddTitle): string | undefined => {
  // An older app's, by its `mode`.
  if (request.interactiveSearch === true && request.mode !== "now") {
    return say({
      en: "An interactive search is for a title added now",
      fr: "Une recherche interactive est réservée à un titre ajouté maintenant"
    })
  }
  const settled = asked(request)
  if (settled === undefined || settled.monitor) return undefined
  const { search } = settled
  if (search === "now") {
    return say({
      en: "Search now is for a monitored title",
      fr: "Rechercher maintenant est réservé à un titre surveillé"
    })
  }
  if (search === "interactive" && request.kind === "series") {
    return say({
      en: "An interactive search of a series is for the seasons Sonarr monitors",
      fr: "La recherche interactive d'une série porte sur les saisons que Sonarr surveille"
    })
  }
  return undefined
}

/**
 * What the app asked doesn't fit the title: a movie without its TMDB id or with seasons, a series
 * without an id, seasons monitored or searched without one, or a search of what isn't monitored.
 */
export const misasked = (request: AddTitle): string | undefined => {
  const seasons = request.seasons ?? []
  const wrong = unsearchable(request)
  if (wrong !== undefined) return wrong
  const settled = asked(request)
  if (request.kind === "movie") {
    if (request.tmdbId === undefined) {
      return say({ en: "A movie is added by its TMDB id", fr: "Un film s'ajoute par son id TMDB" })
    }
    if (settled === undefined || seasons.length > 0) {
      return say({ en: "A movie has no seasons", fr: "Un film n'a pas de saisons" })
    }
    return undefined
  }
  if (request.tvdbId === undefined && request.tmdbId === undefined) {
    return say({ en: "A series is added by its TVDB id", fr: "Une série s'ajoute par son id TVDB" })
  }
  const chooses = settled !== undefined && !neither(settled)
  if (chooses && seasons.length === 0) {
    return say({ en: "Choose at least one season", fr: "Choisissez au moins une saison" })
  }
  if (!chooses && seasons.length > 0) {
    return say({
      en: "Seasons are chosen only to monitor or search for them",
      fr: "Les saisons ne se choisissent que pour les surveiller ou les rechercher"
    })
  }
  return undefined
}

/**
 * A movie Radarr holds: monitored and searched for as asked, unless its file is there; never added
 * again with nothing asked. Not monitored, its release to pick: nothing to change.
 */
const movieHeld = (id: number, hasFile: boolean, { monitor, search }: Asked): AddPlan => {
  if (neither({ monitor, search })) {
    return { _tag: "Refused", message: say({ en: "Radarr already has it", fr: "Radarr l'a déjà" }) }
  }
  if (hasFile) {
    return { _tag: "Refused", message: say({ en: "It's already on disk", fr: "Il est déjà sur le disque" }) }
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
const seriesHeld = (id: number, request: AddTitle): AddPlan => {
  const settled = asked(request)
  if (settled === undefined) return { _tag: "Change", id, calls: [followSeries(id)] }
  const { monitor, search } = settled
  if (!monitor) {
    return { _tag: "Refused", message: say({ en: "Sonarr already has it", fr: "Sonarr l'a déjà" }) }
  }
  const chosen = [...new Set(request.seasons ?? [])].sort((left, right) => left - right)
  return {
    _tag: "Change",
    id,
    calls: [
      monitorSeasonsOf(id, chosen),
      ...(search === "now" ? chosen : []).map((seasonNumber) => searchSeason(id, seasonNumber))
    ]
  }
}

/** What adding the title takes, from Radarr's or Sonarr's lookup of it and what it is added with. */
export const addPlan = (lookup: Lookup, settings: AddSettings, request: AddTitle): AddPlan => {
  const held = looked(lookup)
  if (request.kind === "movie") {
    const settled = asked(request)
    if (settled === undefined) {
      return { _tag: "Refused", message: say({ en: "A movie has no seasons", fr: "Un film n'a pas de saisons" }) }
    }
    if (held.id !== undefined) return movieHeld(held.id, held.hasFile === true, settled)
    return {
      _tag: "Post",
      call: libraryServices.movie.add(movieBody(lookup, settings, settled))
    }
  }
  if (held.id !== undefined) return seriesHeld(held.id, request)
  return {
    _tag: "Post",
    call: libraryServices.series.add(seriesBody(lookup, settings, request))
  }
}

/** What Radarr or Sonarr answers once it added the title: its id. */
export const Added = Schema.Struct({ id: Schema.Number })

/** What an add left out, for the journal: "not monitored", "its release to pick", "nothing searched". */
const leftOut = ({ monitor, search }: Asked) => [
  ...(monitor ? [] : [say({ en: "not monitored", fr: "non surveillé" })]),
  ...(search === "interactive"
    ? [say({ en: "its release to pick", fr: "sa release reste à choisir" })]
    : search === "none"
    ? [say({ en: "nothing searched", fr: "rien de recherché" })]
    : [])
]

/** The journal's line: "Added Dune from iPhone de Julie", then what was left out: "…, not monitored, its release to pick". */
export const addedText = (request: AddTitle, title: string, from: string, held: boolean) => {
  const settled = asked(request)
  const seasons = request.seasons ?? []
  const how = settled === undefined
    ? say({ en: " for its next seasons", fr: " pour ses prochaines saisons" })
    : seasons.length > 0
    ? ` (${seasonsLabel(seasons)})`
    : ""
  const rest = settled === undefined ? [] : leftOut(settled)
  const added = held
    ? say({ en: `Monitored ${title}${how} from ${from}`, fr: `Surveillé depuis ${from}\u00a0: ${title}${how}` })
    : say({ en: `Added ${title}${how} from ${from}`, fr: `Ajouté depuis ${from}\u00a0: ${title}${how}` })
  return [added, ...rest].join(", ")
}

/** "season 2", "seasons 1–3", "seasons 1, 3". */
const seasonsLabel = (seasons: ReadonlyArray<number>) => {
  const sorted = [...new Set(seasons)].sort((left, right) => left - right)
  if (sorted.length === 1) return say({ en: `season ${sorted[0]}`, fr: `saison ${sorted[0]}` })
  const run = sorted.every((season, index) => index === 0 || season === sorted[index - 1]! + 1)
  const numbers = run ? `${sorted[0]}–${sorted[sorted.length - 1]}` : sorted.join(", ")
  return say({ en: `seasons ${numbers}`, fr: `saisons ${numbers}` })
}
