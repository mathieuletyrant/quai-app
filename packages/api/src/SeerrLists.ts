import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { RequestsStatus, SearchResult } from "./Requests.ts"

/**
 * A Seerr list (GLOSSARY): one of Seerr's rows of titles, a fixed one (`trending`, `popularMovies`,
 * `upcomingMovies`, `popularSeries`, `upcomingSeries`) or one its admin made (`custom-12`, Seerr's
 * number for it), with its first titles.
 */
export const SeerrList = Schema.Struct({
  /** What a Home tile and an iPhone's preferences name it by. */
  id: Schema.String,
  /** A fixed list's in the app's language, a custom one's as its admin wrote it. */
  name: Schema.String,
  /** Its first titles (20 at most), in Seerr's order, each where it stands in the library and in Seerr. */
  titles: Schema.Array(SearchResult),
  /** Whether it has titles after these (`GET /api/seerr-lists/:id?page=2`). */
  more: Schema.Boolean
}).annotate({ identifier: "SeerrList" })
export type SeerrList = typeof SeerrList.Type

/** A studio or a network (GLOSSARY) of Seerr's own home page: its logo, which opens its titles. */
export const SeerrLogo = Schema.Struct({
  /** What its titles are asked by (`GET /api/seerr-lists/studio-41077?page=1`): `studio-` or `network-`, then TMDB's number. */
  id: Schema.String,
  name: Schema.String,
  /**
   * TMDB's transparent PNG as it is, in the logo's own colors, at `/t/p/w500/`: the app swaps that width
   * for TMDB's duotone filter, to draw the logo in one ink.
   */
  logoUrl: Schema.String
}).annotate({ identifier: "SeerrLogo" })
export type SeerrLogo = typeof SeerrLogo.Type

/** One of TMDB's genres, named as Seerr names it. */
export const SeerrGenre = Schema.Struct({
  /** TMDB's number: movies and series share some of them, not all. */
  id: Schema.Int,
  name: Schema.String
}).annotate({ identifier: "SeerrGenre" })
export type SeerrGenre = typeof SeerrGenre.Type

/**
 * The genres of each kind, in Seerr's order; none while Seerr doesn't name them. A list's titles are filtered by
 * them, and one opens its titles (`GET /api/seerr-lists/movieGenre-28?page=1`): `movieGenre-` or `seriesGenre-`,
 * then its number.
 */
export const SeerrGenres = Schema.Struct({
  movie: Schema.Array(SeerrGenre),
  series: Schema.Array(SeerrGenre)
}).annotate({ identifier: "SeerrGenres" })
export type SeerrGenres = typeof SeerrGenres.Type

/** The order a list's titles are asked in, when it isn't Seerr's: the best rated first, by release date, or A to Z. */
export const SeerrListSort = Schema.Literals(["rating", "releaseDate", "title"]).annotate({
  identifier: "SeerrListSort"
})
export type SeerrListSort = typeof SeerrListSort.Type

/**
 * The Seerr lists of a home: the rows enabled in Seerr, in Seerr's order, as Quai Home last read
 * them (each kept an hour). `status` as the requests' (`unavailable`: Seerr didn't answer, the
 * lists are the last ones read; one never read is left out).
 */
export const SeerrLists = Schema.Struct({
  items: Schema.Array(SeerrList),
  /**
   * The studios, in Seerr's order: none while their row is disabled in Seerr; no key
   * from a Quai Home before 3.56. Temporary (docs/temporary-code.md): optional for it.
   */
  studios: Schema.optionalKey(Schema.Array(SeerrLogo)),
  /** The networks, the same way. */
  networks: Schema.optionalKey(Schema.Array(SeerrLogo)),
  status: RequestsStatus
}).annotate({ identifier: "SeerrLists" })
export type SeerrLists = typeof SeerrLists.Type

/** The titles of a Seerr list after its first ones, or a genre's, a studio's or a network's, a page (20) at a time. */
export const SeerrListPage = Schema.Struct({
  titles: Schema.Array(SearchResult),
  /** Whether a page follows this one: 100 titles at most are listed. */
  more: Schema.Boolean,
  /**
   * Seerr didn't answer: there may be titles where none is listed. Said only of a page sorted or
   * filtered, and of a genre's, where there may be none: an app from before those refuses a field it doesn't know.
   */
  unavailable: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "SeerrListPage" })
export type SeerrListPage = typeof SeerrListPage.Type

/** The Seerr lists, for the Home's tiles, the Search tab and a list's own screen. */
export class SeerrListsGroup extends HttpApiGroup.make("seerrLists")
  .add(
    // `read=now`: Seerr read anew, as on a pull.
    HttpApiEndpoint.get("list", "/seerr-lists", {
      query: { read: Schema.optionalKey(Schema.Literal("now")) },
      success: SeerrLists
    }).annotate(OpenApi.Identifier, "listSeerrLists"),
    HttpApiEndpoint.get("genres", "/seerr-genres", { success: SeerrGenres })
      .annotate(OpenApi.Identifier, "listSeerrGenres"),
    // The genres of Seerr's own home page, for the Search tab: a kind has none while its genres are disabled there.
    HttpApiEndpoint.get("shownGenres", "/seerr-genres/shown", { success: SeerrGenres })
      .annotate(OpenApi.Identifier, "listShownSeerrGenres"),
    HttpApiEndpoint.get("page", "/seerr-lists/:id", {
      params: { id: Schema.String },
      query: {
        /** From 2 (the first page comes with the lists), or from 1 for a genre, a studio, a network or a list sorted or filtered, to 5. */
        page: Schema.String,
        /** No key: in Seerr's order. */
        sort: Schema.optionalKey(SeerrListSort),
        /** One of `/api/seerr-genres`, by its number: only its titles. */
        genre: Schema.optionalKey(Schema.FiniteFromString),
        /** Out of 10: only the titles rated so or better. */
        rating: Schema.optionalKey(Schema.FiniteFromString)
      },
      success: SeerrListPage,
      error: HttpApiError.NotFound
    }).annotate(OpenApi.Identifier, "getSeerrListPage")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
