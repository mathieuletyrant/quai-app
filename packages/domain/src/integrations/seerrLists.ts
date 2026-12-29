import { say, type SearchResult, type SeerrListSort, type TitleKind, type TitleState } from "@quai/api"
import { Schema } from "effect"
import type { Read } from "../home/HomeReads.ts"
import { requestedWhileWaiting, searchResults, type SeerrResult, SeerrSearchResult } from "./seerr.ts"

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

type Parameters = Readonly<Record<string, string>>

/** Where Seerr lists a row's titles. */
export interface Source {
  /** The path of one of its pages, from 1. */
  readonly path: (page: number) => string
  /**
   * The same titles, asked of TMDB's whole catalogue of a kind: Seerr sorts and filters them there.
   * None for Trending and a search, which it only lists: those are sorted and filtered here.
   */
  readonly catalogue?: { readonly kind: TitleKind; readonly parameters: Parameters }
}

/** A Seerr list before its titles are read: what names it, and where Seerr lists its titles. */
export interface ListedRow extends Source {
  readonly id: string
  readonly name: string
}

const cataloguePath = { movie: "/api/v1/discover/movies", series: "/api/v1/discover/tv" } as const

/** A path with its query: the row's own parameters, then the page. */
const paged = (path: string, parameters: Parameters = {}) => (page: number) =>
  `${path}?${new URLSearchParams({ ...parameters, page: String(page) }).toString()}`

/** The titles of a kind's catalogue that `parameters` keep. */
const discovered = (kind: TitleKind, parameters: Parameters = {}): Source => ({
  path: paged(cataloguePath[kind], parameters),
  catalogue: { kind, parameters }
})

/** The five fixed rows: their id, and where their titles are, `today` (YYYY-MM-DD) dating what is to come. */
const fixedRows = (today: string): Readonly<Record<number, ListedRow>> => ({
  [SliderType.trending]: { id: "trending", name: say("seerrLists.trending"), path: paged("/api/v1/discover/trending") },
  [SliderType.popularMovies]: { id: "popularMovies", name: say("seerrLists.popularMovies"), ...discovered("movie") },
  [SliderType.upcomingMovies]: {
    id: "upcomingMovies",
    name: say("seerrLists.upcomingMovies"),
    ...discovered("movie", { primaryReleaseDateGte: today })
  },
  [SliderType.popularSeries]: { id: "popularSeries", name: say("seerrLists.popularSeries"), ...discovered("series") },
  [SliderType.upcomingSeries]: {
    id: "upcomingSeries",
    name: say("seerrLists.upcomingSeries"),
    ...discovered("series", { firstAirDateGte: today })
  }
})

/** What a custom row is made of names one thing: digits, or digits and commas for several keywords. */
const numbers = (data: string) => /^\d+(,\d+)*$/.test(data)

/** A row of streaming services is made of "FR,8": the region, then the service's number. */
const streamedOn = (kind: TitleKind) => (data: string): Source | undefined => {
  const made = /^([A-Za-z]{2}),(\d+)$/.exec(data)
  return made === null ? undefined : discovered(kind, { watchRegion: made[1]!, watchProviders: made[2]! })
}

/** Whether a row of Seerr's home page is enabled there. */
export const enabledRow = (sliders: ReadonlyArray<SeerrSlider>, type: number) =>
  sliders.some((slider) => slider.type === type && slider.enabled !== false)

/** A row filtered by numbers TMDB gives (keywords, genres), under `parameter`. */
const filteredBy = (kind: TitleKind, parameter: string) => (data: string): Source | undefined =>
  numbers(data) ? discovered(kind, { [parameter]: data }) : undefined

/** A studio's movies, or a network's series: its number is in the path, so nothing but digits. */
export const madeBy = (by: "studio" | "network") => (data: string): Source | undefined => {
  const kind = by === "studio" ? "movie" : "series"
  return /^\d+$/.test(data)
    ? { path: paged(`${cataloguePath[kind]}/${by}/${data}`), catalogue: { kind, parameters: { [by]: data } } }
    : undefined
}

/** Seerr's type for each kind's genres, which list no title: each genre opens its own. */
const genreRows = { movie: SliderType.movieGenres, series: SliderType.seriesGenres } as const

/** Whether Seerr's home page has a kind's genres. */
export const showsGenres = (sliders: ReadonlyArray<SeerrSlider>, kind: TitleKind) =>
  enabledRow(sliders, genreRows[kind])

/** Where the titles of a genre shown are, by its id (`movieGenre-28`); none for any other id. */
export const genreTitles = (sliders: ReadonlyArray<SeerrSlider>, id: string): Source | undefined => {
  const made = /^(movie|series)Genre-(\d+)$/.exec(id)
  if (made === null) return undefined
  const kind = made[1] as TitleKind
  return showsGenres(sliders, kind) ? discovered(kind, { genre: made[2]! }) : undefined
}

/** Where each type of row an admin makes lists its titles, from what the row is made of. */
const customSources: Readonly<Record<number, (data: string) => Source | undefined>> = {
  [SliderType.movieKeyword]: filteredBy("movie", "keywords"),
  [SliderType.seriesKeyword]: filteredBy("series", "keywords"),
  [SliderType.movieGenre]: filteredBy("movie", "genre"),
  [SliderType.seriesGenre]: filteredBy("series", "genre"),
  [SliderType.studio]: madeBy("studio"),
  [SliderType.network]: madeBy("network"),
  [SliderType.search]: (data) => ({ path: paged("/api/v1/search", { query: data }) }),
  [SliderType.movieStreaming]: streamedOn("movie"),
  [SliderType.seriesStreaming]: streamedOn("series")
}

/**
 * Where a row its admin made lists its titles, from its type and what it is made of; none for a
 * type that lists no title, one Quai doesn't know, or one whose `data` isn't what its type takes.
 */
const customSource = (type: number, data: string): Source | undefined => customSources[type]?.(data)

/** The id of a row its admin made: Seerr's number for it. */
export const customId = (sliderId: number) => `custom-${sliderId}`

/**
 * The Seerr lists of a home, from Seerr's rows: those enabled that list titles, in Seerr's order.
 * Left out: the genres (`genreTitles`), the studios and the networks (`seerrLogos.ts`), what Quai has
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
      const source = customSource(slider.type, data)
      return source === undefined ? [] : [{ id: customId(slider.id), name, ...source }]
    })
    // A fixed row listed twice (Seerr never does) is one list.
    .filter((row, index, rows) => rows.findIndex((other) => other.id === row.id) === index)
}

/** How many titles a Seerr list shows at most, and how many a page holds (TMDB's). */
export const listLimit = 100
export const pageSize = 20
/** The last page read of a list. */
export const lastPage = listLimit / pageSize

/** How many pages a list has, as any of them says: TMDB's, up to the list's limit. */
export const pageCount = (titles: SeerrListTitles) => Math.min(lastPage, titles.totalPages ?? 1)

/** The votes a title's rating counts from: else one that two people gave 10 is the best of all. */
const ratedVotes = 100

/** A title a page lists, with what it is sorted and filtered by. */
export interface ListedTitle {
  readonly title: SeerrResult
  readonly genreIds: ReadonlyArray<number>
  /** Out of 10; none while too few voted for it to say something. */
  readonly rating: number | undefined
  /** YYYY-MM-DD; none while TMDB has no date for it. */
  readonly releaseDate: string | undefined
}

/** The titles of a page, in Seerr's order. */
export const listedTitles = (page: SeerrListTitles): ReadonlyArray<ListedTitle> =>
  page.results.flatMap((result) =>
    searchResults({ results: [result] }).map((title) => ({
      title,
      genreIds: result.genreIds ?? [],
      rating: (result.voteCount ?? 0) >= ratedVotes ? title.rating : undefined,
      releaseDate: (title.kind === "movie" ? result.releaseDate : result.firstAirDate) || undefined
    }))
  )

/** How an iPhone asks a list's titles: in another order than Seerr's, or some of them only. */
export interface Narrowing {
  readonly sort?: SeerrListSort | undefined
  readonly genre?: number | undefined
  /** Out of 10. */
  readonly rating?: number | undefined
}

export const isNarrowed = (narrowing: Narrowing) => Object.values(narrowing).some((value) => value !== undefined)

/** The votes a title needs to be listed by release date: else what nobody saw fills the list. */
const releasedVotes = "10"

const dateParameter = { movie: "primaryReleaseDate", series: "firstAirDate" } as const
const dateOrder = { movie: "primary_release_date", series: "first_air_date" } as const

/** What Seerr is asked for the titles rated so or better, or the best rated first. */
const ratingParameters = ({ rating, sort }: Narrowing): Parameters => ({
  ...(rating === undefined ? {} : { voteAverageGte: String(rating) }),
  ...(sort === "rating" ? { sortBy: "vote_average.desc" } : {}),
  ...(rating === undefined && sort !== "rating" ? {} : { voteCountGte: String(ratedVotes) })
})

/**
 * A row's titles in an order, or some of them: where Seerr lists them so, and what is left to do here on
 * the titles it lists (`rest`). Seerr does it all on TMDB's whole catalogue, but for Trending and a
 * search, and for two orders, put on the titles it lists: what is to come by date (alone, it starts with
 * what nobody waits for), and A to Z (the whole catalogue's is no list anyone reads).
 */
export const narrowed = (row: Source, narrowing: Narrowing, today: string): {
  readonly path: Source["path"]
  readonly rest: Narrowing
} => {
  if (row.catalogue === undefined || !isNarrowed(narrowing)) return { path: row.path, rest: narrowing }
  const { kind, parameters } = row.catalogue
  const toCome = `${dateParameter[kind]}Gte` in parameters
  const byDate = narrowing.sort === "releaseDate"
  // A genre's own list keeps its genre: TMDB lists the titles that have both.
  const genres = [parameters.genre, narrowing.genre].filter((genre) => genre !== undefined).join(",")
  const path = paged(cataloguePath[kind], {
    ...(byDate && !toCome
      ? {
        [`${dateParameter[kind]}Lte`]: today,
        sortBy: `${dateOrder[kind]}.desc`,
        voteCountGte: releasedVotes
      }
      : {}),
    ...parameters,
    ...(genres === "" ? {} : { genre: genres }),
    ...ratingParameters(narrowing)
  })
  return { path, rest: (byDate && toCome) || narrowing.sort === "title" ? { sort: narrowing.sort } : {} }
}

/** The latest first when it is out, the soonest first when it is to come; a title without a date last. */
const byReleaseDate = (today: string) => (left: ListedTitle, right: ListedTitle) => {
  const [first, second] = [left.releaseDate, right.releaseDate]
  if (first === undefined || second === undefined) {
    return Number(first === undefined) - Number(second === undefined)
  }
  return first > today && second > today ? first.localeCompare(second) : second.localeCompare(first)
}

/** The leading articles a title sorts without, as the app's `SortTitle` has them: "The Bear" is at B. */
const article = /^(?:the |an? |les? |la |l['’]|une? )(?=.)/i

const byTitle = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

const orders = (today: string): Readonly<Record<SeerrListSort, (left: ListedTitle, right: ListedTitle) => number>> => ({
  rating: (left, right) => (right.rating ?? 0) - (left.rating ?? 0),
  releaseDate: byReleaseDate(today),
  title: (left, right) => byTitle.compare(left.title.title.replace(article, ""), right.title.title.replace(article, ""))
})

/** The titles a list has once narrowed, among those Seerr listed; two that tie stay in Seerr's order. */
export const narrowedTitles = (
  titles: ReadonlyArray<ListedTitle>,
  { genre, rating, sort }: Narrowing,
  today: string
): ReadonlyArray<ListedTitle> => {
  const kept = titles.filter(({ genreIds, rating: rated, title }, index) =>
    (genre === undefined || genreIds.includes(genre)) &&
    (rating === undefined || (rated ?? 0) >= rating) &&
    // TMDB may list a title on two pages.
    titles.findIndex((other) => other.title.kind === title.kind && other.title.tmdbId === title.tmdbId) === index
  )
  return sort === undefined ? kept : kept.toSorted(orders(today)[sort])
}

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
