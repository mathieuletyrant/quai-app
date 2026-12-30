import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { WorkedOutQuery } from "./Fixes.ts"
import { CollectionRef, SeasonChoice, TitleKind, TitleState } from "./Title.ts"

/**
 * A request made in Seerr that waits for an admin's approval. Requests Seerr approved on its own
 * (an auto-approve user) never wait, so they're never listed.
 */
export const MediaRequest = Schema.Struct({
  /** Seerr's request id. */
  id: Schema.Int,
  kind: TitleKind,
  /** TMDB's id of the title asked for: the *Search* says it is requested. */
  tmdbId: Schema.optionalKey(Schema.Int),
  title: Schema.String,
  year: Schema.optionalKey(Schema.Int),
  /** The poster's public URL (TMDB). */
  posterUrl: Schema.optionalKey(Schema.String),
  /** Who asked, as Seerr names them: "Julie". */
  requester: Schema.String,
  /** Epoch seconds. */
  requestedAt: Schema.optionalKey(Schema.Finite),
  /** A series: the seasons asked for; empty for a movie. */
  seasons: Schema.Array(Schema.Int),
  /** Asked in 4K. */
  is4k: Schema.Boolean
}).annotate({ identifier: "MediaRequest" })
export type MediaRequest = typeof MediaRequest.Type

/**
 * - `ok`: Seerr answered;
 * - `unavailable`: Quai Home reaches Seerr but it didn't answer the last time: the requests are
 *   those it listed last;
 * - `notConfigured`: Quai Home has no Seerr (`QUAI_SEERR_URL`, `QUAI_SEERR_API_KEY`).
 */
export const RequestsStatus = Schema.Literals(["ok", "unavailable", "notConfigured"]).annotate({
  identifier: "RequestsStatus"
})

export const MediaRequests = Schema.Struct({
  /** Oldest first: the one waiting longest comes first. */
  items: Schema.Array(MediaRequest),
  status: RequestsStatus,
  /** `unavailable`: since when Seerr hasn't answered, epoch seconds. Only when asked (`unavailable=since`). */
  unavailableSince: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "MediaRequests" })
export type MediaRequests = typeof MediaRequests.Type

/** Seerr refused or failed the approval: its answer, in its words. */
export class RequestFailed extends Schema.TaggedError<RequestFailed>()("RequestFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/**
 * - `ok`: Radarr or Sonarr answered (the one that didn't adds nothing);
 * - `unavailable`: neither answered;
 * - `notConfigured`: Quai Home has neither Radarr nor Sonarr;
 * - `outdated`: no longer sent (a Quai Home too old to search no longer links); kept for the apps that read it.
 */
export const SearchStatus = Schema.Literals(["ok", "unavailable", "notConfigured", "outdated"]).annotate({
  identifier: "SearchStatus"
})
export type SearchStatus = typeof SearchStatus.Type

/**
 * A movie or a series: one the *Search* found in Radarr or Sonarr, or one Seerr names (For you,
 * a recommendation, a person's page).
 */
export const SearchResult = Schema.Struct({
  kind: TitleKind,
  /**
   * TMDB's id: what a request names, and how a movie is added. A series Sonarr links to no TMDB
   * id has none: it can be added, not requested.
   */
  tmdbId: Schema.optionalKey(Schema.Int),
  /** A series' TVDB id: how Sonarr adds it. */
  tvdbId: Schema.optionalKey(Schema.Int),
  title: Schema.String,
  year: Schema.optionalKey(Schema.Int),
  /** The poster's public URL (TMDB, TheTVDB). */
  posterUrl: Schema.optionalKey(Schema.String),
  overview: Schema.optionalKey(Schema.String),
  state: TitleState,
  /** The average vote, out of 10; none while nobody voted. */
  rating: Schema.optionalKey(Schema.Finite),
  /** A movie's minutes, a series' episode's. */
  runtimeMinutes: Schema.optionalKey(Schema.Int),
  genres: Schema.optionalKey(Schema.Array(Schema.String)),
  /** A series' network: "HBO". */
  network: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "SearchResult" })
export type SearchResult = typeof SearchResult.Type

/** What the *Search* found: Radarr's movies and Sonarr's series in turn, each in its service's order. */
export const SearchResults = Schema.Struct({
  items: Schema.Array(SearchResult),
  status: SearchStatus
}).annotate({ identifier: "SearchResults" })
export type SearchResults = typeof SearchResults.Type

export const SeriesSeasons = Schema.Struct({
  seasons: Schema.Array(SeasonChoice)
}).annotate({ identifier: "SeriesSeasons" })
export type SeriesSeasons = typeof SeriesSeasons.Type

/**
 * A request made from the app. A series names its seasons (at least one); a movie none. The
 * requester is never in it: it's the Seerr user this iPhone chose (`DevicePreferences.seerrUserId`),
 * or Seerr's admin when it chose none (an app that adds titles instead never sends one then).
 */
export const CreateRequest = Schema.Struct({
  kind: TitleKind,
  tmdbId: Schema.Int.check(Schema.isGreaterThan(0)),
  seasons: Schema.optionalKey(Schema.Array(Schema.Int.check(Schema.isGreaterThan(0))))
}).annotate({ identifier: "CreateRequest" })
export type CreateRequest = typeof CreateRequest.Type

/** What Seerr made of the request: approved at once (an auto-approve user), or waiting for an admin. */
export const RequestCreated = Schema.Struct({
  status: Schema.Literals(["approved", "pending"])
}).annotate({ identifier: "RequestCreated" })
export type RequestCreated = typeof RequestCreated.Type

/** A Seerr user an iPhone can request as. */
export const SeerrUser = Schema.Struct({
  id: Schema.Int,
  /** As Seerr names them: "Julie". */
  name: Schema.String
}).annotate({ identifier: "SeerrUser" })
export type SeerrUser = typeof SeerrUser.Type

export const SeerrUsers = Schema.Struct({
  items: Schema.Array(SeerrUser),
  status: SearchStatus
}).annotate({ identifier: "SeerrUsers" })
export type SeerrUsers = typeof SeerrUsers.Type

/** Someone in a title's cast or crew, or a person's page, as TMDB names them. */
export const Credit = Schema.Struct({
  /** TMDB's person id: what a person's page names. */
  personId: Schema.Int,
  name: Schema.String,
  /** The character played, or the jobs ("Director, Screenplay"). */
  role: Schema.optionalKey(Schema.String),
  /** The photo's public URL (TMDB). */
  photoUrl: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "Credit" })
export type Credit = typeof Credit.Type

/** A streaming service a title is on, by subscription. */
export const StreamingService = Schema.Struct({
  name: Schema.String,
  /** Its logo's public URL (TMDB). */
  logoUrl: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "StreamingService" })
export type StreamingService = typeof StreamingService.Type

/** The movies of a collection (GLOSSARY: Collection), and where each stands in this home. */
export const MovieCollection = Schema.Struct({
  ...CollectionRef.fields,
  /** In the order they came out, those with no date yet last. */
  titles: Schema.Array(SearchResult)
}).annotate({ identifier: "MovieCollection" })
export type MovieCollection = typeof MovieCollection.Type

/** A collection the library has some movies of, not all: what the Collections tile shows of it. */
export const IncompleteCollection = Schema.Struct({
  ...CollectionRef.fields,
  /** How many of its movies the library has. */
  have: Schema.Int,
  /** How many it has in all, those not out yet too. */
  total: Schema.Int,
  /** The movie shown for it, one neither in the library nor requested: the last one out, else the next to come out. */
  missing: Schema.String,
  /** That movie came out in the last 30 days. */
  isNew: Schema.Boolean,
  /** That movie's wide picture, else the collection's; none when TMDB has neither. */
  backdropUrl: Schema.optionalKey(Schema.String),
  posterUrl: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "IncompleteCollection" })
export type IncompleteCollection = typeof IncompleteCollection.Type

/** The home's collections with a movie to add or to request, the one whose missing movie came out last first. */
export const IncompleteCollections = Schema.Struct({
  items: Schema.Array(IncompleteCollection),
  /** `unavailable`: Radarr or Seerr didn't answer, the items are the last ones known. */
  status: RequestsStatus
}).annotate({ identifier: "IncompleteCollections" })
export type IncompleteCollections = typeof IncompleteCollections.Type

/**
 * Title info: what Seerr (TMDB) says of a title, in the library or not. Its rating, cast and crew,
 * studios, where it streams in the iPhone's region, and what TMDB recommends next.
 */
export const TitleInfo = Schema.Struct({
  /** TMDB's average vote, out of 10; none while nobody voted. */
  rating: Schema.optionalKey(Schema.Finite),
  /** Kept for the apps up to 3.40, which show it. */
  tagline: Schema.optionalKey(Schema.String),
  /** Its trailer on YouTube (a teaser when it has no trailer); none when TMDB lists neither. */
  trailerUrl: Schema.optionalKey(Schema.String),
  /** In billing order, the first 20. */
  cast: Schema.Array(Credit),
  /** A movie's directors and writers; a series' creators. */
  crew: Schema.Array(Credit),
  /** A series' networks, then the production companies. */
  studios: Schema.Array(Schema.String),
  /** The collection a movie is part of; none for a series, or a movie in none. */
  collection: Schema.optionalKey(CollectionRef),
  /** On subscription in the region asked for, TMDB's order (JustWatch's data); empty without a region. */
  streaming: Schema.Array(StreamingService),
  /** TMDB's recommendations, with where each stands in Seerr, the first 20. */
  recommendations: Schema.Array(SearchResult)
}).annotate({ identifier: "TitleInfo" })
export type TitleInfo = typeof TitleInfo.Type

/** One title of a person's filmography, and their part in it. */
export const FilmographyEntry = Schema.Struct({
  title: SearchResult,
  /** The character played, or the jobs: "Paul Atreides", "Director, Writer". */
  role: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "FilmographyEntry" })
export type FilmographyEntry = typeof FilmographyEntry.Type

/** A person's page: who they are, and every movie and series they're in: the latest first, undated projects last. */
export const Person = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  photoUrl: Schema.optionalKey(Schema.String),
  /** What TMDB knows them for: "Acting", "Directing". */
  knownFor: Schema.optionalKey(Schema.String),
  /** YYYY-MM-DD. */
  born: Schema.optionalKey(Schema.String),
  /** YYYY-MM-DD. */
  died: Schema.optionalKey(Schema.String),
  birthplace: Schema.optionalKey(Schema.String),
  biography: Schema.optionalKey(Schema.String),
  /** The latest first, undated projects (often without a poster) last; the person's own appearances (Self) left out. */
  filmography: Schema.Array(FilmographyEntry)
}).annotate({ identifier: "Person" })
export type Person = typeof Person.Type

/**
 * An idea of a title to add: one TMDB recommends for what the home watched or added last, and which
 * of those titles do.
 */
/** A title For you's ideas come from (GLOSSARY: idea source): its key (`movie:550`) and its name. */
export const IdeaSource = Schema.Struct({
  id: Schema.String,
  title: Schema.String
}).annotate({ identifier: "IdeaSource" })
export type IdeaSource = typeof IdeaSource.Type

export const Suggestion = Schema.Struct({
  /** Free to request: what the library has, a media server played, Seerr was asked for, or the home hid is never one. */
  title: SearchResult,
  /** The titles added to the library that recommend it, the latest added first. */
  because: Schema.Array(Schema.String),
  /** The titles watched on a media server that recommend it, the latest watched first (they weigh more). */
  watched: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Every title that recommends it, watched then added, each one to set aside. None from a Quai Home before them. */
  sources: Schema.optionalKey(Schema.Array(IdeaSource)),
  /** Its genres, as TMDB names them ("Science Fiction"): For you is filtered by them. None when Seerr didn't name them. */
  genres: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "Suggestion" })
export type Suggestion = typeof Suggestion.Type

/**
 * For you: ideas of titles to add, from TMDB's recommendations for what the home watched last on
 * its media servers and the last titles added to Radarr and Sonarr, as Quai Home last worked them out (every
 * hour), the 100 best: the heaviest first (a title watched recommending it counts twice one added),
 * then the best rated. The app lists them all. `status` as the requests' (`unavailable`: Seerr
 * didn't answer, the ideas are the last ones).
 */
export const Suggestions = Schema.Struct({
  items: Schema.Array(Suggestion),
  status: RequestsStatus,
  /** When Quai Home worked them out, epoch seconds. */
  checkedAt: Schema.optionalKey(Schema.Finite),
  /** `unavailable`: since when Seerr hasn't answered, epoch seconds. Only when asked (`unavailable=since`). */
  unavailableSince: Schema.optionalKey(Schema.Finite),
  /** The idea sources set aside by the home, the latest first: to bring back. None from a Quai Home before them. */
  setAside: Schema.optionalKey(Schema.Array(IdeaSource))
}).annotate({ identifier: "Suggestions" })
export type Suggestions = typeof Suggestions.Type

const id = { id: Schema.String }

/**
 * Seerr for the app: the requests waiting for approval (the Home's requests count and the Requests screen), a
 * worked-out list, requesting a title and its seasons, a title's info, a person's page and a collection, and For you. The
 * *Search* is here too, though it asks Radarr and Sonarr: Seerr only says what was requested.
 */
export class RequestsGroup extends HttpApiGroup.make("requests")
  .add(
    HttpApiEndpoint.get("list", "/requests", { query: WorkedOutQuery, success: MediaRequests }).annotate(
      OpenApi.Identifier,
      "listRequests"
    ),
    HttpApiEndpoint.post("approve", "/requests/:id/approve", {
      params: id,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "approveRequest"),
    HttpApiEndpoint.post("decline", "/requests/:id/decline", {
      params: id,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "declineRequest"),
    HttpApiEndpoint.post("create", "/requests", {
      payload: CreateRequest,
      success: RequestCreated,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "createRequest"),
    HttpApiEndpoint.get("users", "/requests/users", { success: SeerrUsers }).annotate(
      OpenApi.Identifier,
      "listSeerrUsers"
    ),
    HttpApiEndpoint.get("search", "/search", { query: { query: Schema.String }, success: SearchResults })
      .annotate(OpenApi.Identifier, "searchTitles"),
    HttpApiEndpoint.get("seasons", "/search/series/:tmdbId", {
      params: { tmdbId: Schema.String },
      success: SeriesSeasons,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "listSeasons"),
    HttpApiEndpoint.get("titleInfo", "/titles/:kind/:tmdbId", {
      params: { kind: TitleKind, tmdbId: Schema.String },
      /** The iPhone's region (ISO 3166-1, "FR"), for where the title streams. */
      query: { region: Schema.optionalKey(Schema.String) },
      success: TitleInfo,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getTitleInfo"),
    HttpApiEndpoint.get("person", "/people/:id", {
      params: id,
      success: Person,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getPerson"),
    // `read=now`: Radarr's library and the requests read anew, as on a pull.
    HttpApiEndpoint.get("collections", "/collections", {
      query: { read: Schema.optionalKey(Schema.Literal("now")) },
      success: IncompleteCollections
    })
      .annotate(OpenApi.Identifier, "listIncompleteCollections"),
    HttpApiEndpoint.get("collection", "/collections/:id", {
      params: id,
      success: MovieCollection,
      error: [RequestFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getCollection"),
    HttpApiEndpoint.get("suggestions", "/suggestions", { query: WorkedOutQuery, success: Suggestions })
      .annotate(OpenApi.Identifier, "listSuggestions"),
    // For the whole home: an idea hidden on one iPhone is gone on the others too.
    HttpApiEndpoint.post("hideSuggestion", "/suggestions/:id/hide", {
      params: id,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "hideSuggestion"),
    // For the whole home: no idea comes from this title any more, until it is brought back.
    HttpApiEndpoint.post("setAsideIdeaSource", "/suggestions/sources/:id/set-aside", {
      params: id,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "setAsideIdeaSource"),
    HttpApiEndpoint.post("bringBackIdeaSource", "/suggestions/sources/:id/bring-back", {
      params: id,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "bringBackIdeaSource")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
