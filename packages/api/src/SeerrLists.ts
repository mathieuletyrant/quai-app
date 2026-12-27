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

/**
 * The Seerr lists of a home: the rows enabled in Seerr, in Seerr's order, as Quai Home last read
 * them (each kept an hour). `status` as the requests' (`unavailable`: Seerr didn't answer, the
 * lists are the last ones read; one never read is left out).
 */
export const SeerrLists = Schema.Struct({
  items: Schema.Array(SeerrList),
  status: RequestsStatus
}).annotate({ identifier: "SeerrLists" })
export type SeerrLists = typeof SeerrLists.Type

/** The titles of a Seerr list after its first ones, a page (20) at a time. */
export const SeerrListPage = Schema.Struct({
  titles: Schema.Array(SearchResult),
  /** Whether a page follows this one: 100 titles at most are listed. */
  more: Schema.Boolean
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
    HttpApiEndpoint.get("page", "/seerr-lists/:id", {
      params: { id: Schema.String },
      /** From 2 (the first page comes with the lists) to 5. */
      query: { page: Schema.String },
      success: SeerrListPage,
      error: HttpApiError.NotFound
    }).annotate(OpenApi.Identifier, "getSeerrListPage")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
