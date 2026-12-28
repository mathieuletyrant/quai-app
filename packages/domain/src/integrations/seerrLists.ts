import { say, type SearchResult, type TitleKind, type TitleState } from "@quai/api"
import { Schema } from "effect"
import type { Read } from "../home/HomeReads.ts"
import { requestedWhileWaiting, SeerrSearchResult } from "./seerr.ts"

/**
 * Seerr lists (GLOSSARY): the rows of titles of Seerr's own home page. `GET /api/v1/settings/discover`
 * lists every row (Seerr calls them sliders): its type, whether it is enabled, its order, and for
 * one its admin made a title and what it is made of (`data`: a keyword's number, a genre's, a
 * studio's, a search). Each row's titles are read where Seerr's page reads them.
 */

/** Seerr's row types (server/constants/discover.ts, DiscoverSliderType). */
export const SliderType = {
  recentlyAdded: 1,
  recentRequests: 2,
  plexWatchlist: 3,
  trending: 4,
  popularMovies: 5,
  movieGenres: 6,
  upcomingMovies: 7,
  studios: 8,
  popularSeries: 9,
  seriesGenres: 10,
  upcomingSeries: 11,
  networks: 12,
  movieKeyword: 13,
  movieGenre: 14,
  seriesKeyword: 15,
  seriesGenre: 16,
  search: 17,
  studio: 18,
  network: 19,
  movieStreaming: 20,
  seriesStreaming: 21
} as const

/** One row of `GET /api/v1/settings/discover`, only what Quai reads. */
export const SeerrSlider = Schema.Struct({
  id: Schema.Number,
  type: Schema.Number,
  order: Schema.optional(Schema.NullOr(Schema.Number)),
  enabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  data: Schema.optional(Schema.NullOr(Schema.String))
})
export type SeerrSlider = typeof SeerrSlider.Type

/** Every row of Seerr's home page, enabled or not. */
export const slidersRead: Read<ReadonlyArray<SeerrSlider>> = {
  service: "seerr",
  path: "/api/v1/settings/discover",
  schema: Schema.Array(SeerrSlider)
}

/** A page of a row's titles: as the recommendations', with how many pages TMDB has. */
export const SeerrListTitles = Schema.Struct({
  totalPages: Schema.optional(Schema.NullOr(Schema.Number)),
  results: Schema.Array(SeerrSearchResult)
})
export type SeerrListTitles = typeof SeerrListTitles.Type

/** A Seerr list before its titles are read: what names it, and where Seerr lists its titles. */
export interface ListedRow {
  readonly id: string
  readonly name: string
  /** The path of one of its pages, from 1. */
  readonly path: (page: number) => string
}

export const moviesPath = "/api/v1/discover/movies"
export const seriesPath = "/api/v1/discover/tv"

/** A path with its query: the row's own parameters, then the page. */
const paged = (path: string, parameters: Readonly<Record<string, string>> = {}) => (page: number) =>
  `${path}?${new URLSearchParams({ ...parameters, page: String(page) }).toString()}`

/** The five fixed rows: their id, and where their titles are, `today` (YYYY-MM-DD) dating what is to come. */
const fixedRows = (today: string): Readonly<Record<number, ListedRow>> => ({
  [SliderType.trending]: { id: "trending", name: say("seerrLists.trending"), path: paged("/api/v1/discover/trending") },
  [SliderType.popularMovies]: { id: "popularMovies", name: say("seerrLists.popularMovies"), path: paged(moviesPath) },
  [SliderType.upcomingMovies]: {
    id: "upcomingMovies",
    name: say("seerrLists.upcomingMovies"),
    path: paged(moviesPath, { primaryReleaseDateGte: today })
  },
  [SliderType.popularSeries]: { id: "popularSeries", name: say("seerrLists.popularSeries"), path: paged(seriesPath) },
  [SliderType.upcomingSeries]: {
    id: "upcomingSeries",
    name: say("seerrLists.upcomingSeries"),
    path: paged(seriesPath, { firstAirDateGte: today })
  }
})

/** What a custom row is made of names one thing: digits, or digits and commas for several keywords. */
const numbers = (data: string) => /^\d+(,\d+)*$/.test(data)

/** A row of streaming services is made of "FR,8": the region, then the service's number. */
const streamedOn = (path: string) => (data: string): ListedRow["path"] | undefined => {
  const made = /^([A-Za-z]{2}),(\d+)$/.exec(data)
  return made === null ? undefined : paged(path, { watchRegion: made[1]!, watchProviders: made[2]! })
}

/** A row filtered by numbers TMDB gives (keywords, genres), under `parameter`. */
const filteredBy = (path: string, parameter: string) => (data: string) =>
  numbers(data) ? paged(path, { [parameter]: data }) : undefined

/** A row of one studio's or one network's titles: its number is in the path, so nothing but digits. */
export const madeBy = (path: string) => (data: string) => /^\d+$/.test(data) ? paged(`${path}/${data}`) : undefined

/** Where each type of row an admin makes lists its titles, from what the row is made of. */
const customPaths: Readonly<Record<number, (data: string) => ListedRow["path"] | undefined>> = {
  [SliderType.movieKeyword]: filteredBy(moviesPath, "keywords"),
  [SliderType.seriesKeyword]: filteredBy(seriesPath, "keywords"),
  [SliderType.movieGenre]: filteredBy(moviesPath, "genre"),
  [SliderType.seriesGenre]: filteredBy(seriesPath, "genre"),
  [SliderType.studio]: madeBy(`${moviesPath}/studio`),
  [SliderType.network]: madeBy(`${seriesPath}/network`),
  [SliderType.search]: (data) => paged("/api/v1/search", { query: data }),
  [SliderType.movieStreaming]: streamedOn(moviesPath),
  [SliderType.seriesStreaming]: streamedOn(seriesPath)
}

/**
 * Where a row its admin made lists its titles, from its type and what it is made of; none for a
 * type that lists no title, one Quai doesn't know, or one whose `data` isn't what its type takes.
 */
const customPath = (type: number, data: string): ListedRow["path"] | undefined => customPaths[type]?.(data)

/** The id of a row its admin made: Seerr's number for it. */
export const customId = (sliderId: number) => `custom-${sliderId}`

/**
 * The Seerr lists of a home, from Seerr's rows: those enabled that list titles, in Seerr's order.
 * Left out: the genres, the studios and the networks (`seerrLogos.ts` has those two), what Quai has
 * of its own (recently added, recent requests), one user's watchlist, and a custom row with no title
 * or nothing it is made of.
 */
export const listedRows = (sliders: ReadonlyArray<SeerrSlider>, today: string): ReadonlyArray<ListedRow> => {
  const fixed = fixedRows(today)
  return sliders
    .filter((slider) => slider.enabled !== false)
    .toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.id - right.id)
    .flatMap((slider): ReadonlyArray<ListedRow> => {
      const known = fixed[slider.type]
      if (known !== undefined) return [known]
      const name = slider.title?.trim() ?? ""
      const data = slider.data?.trim() ?? ""
      if (name === "" || data === "") return []
      const path = customPath(slider.type, data)
      return path === undefined ? [] : [{ id: customId(slider.id), name, path }]
    })
    // A fixed row listed twice (Seerr never does) is one list.
    .filter((row, index, rows) => rows.findIndex((other) => other.id === row.id) === index)
}

/** How many titles a Seerr list shows at most, and how many a page holds (TMDB's). */
export const listLimit = 100
export const pageSize = 20
/** The last page read of a list. */
export const lastPage = listLimit / pageSize

/** Whether a page has one after it: TMDB has more, and the list isn't at its limit. */
export const hasMore = (titles: SeerrListTitles, page: number) => page < lastPage && page < (titles.totalPages ?? 1)

/**
 * Where a title Seerr lists stands, for the app: in the library by Quai's own library (Radarr and
 * Sonarr), whatever Seerr says; requested when it waits for approval or Seerr says it is on its
 * way; else as Seerr says (a title only its media server has is there too).
 */
export const placed = <Title extends SearchResult & { readonly tmdbId: number }>(
  title: Title,
  held: (kind: TitleKind, tmdbId: number) => boolean,
  asked: ReadonlySet<string>
): Title => {
  if (!held(title.kind, title.tmdbId)) return requestedWhileWaiting(title, asked)
  const state: TitleState = title.state === "partial" ? "partial" : "available"
  return state === title.state ? title : { ...title, state }
}
