import {
  type ActionType,
  type CreateRequest,
  type Credit,
  type FilmographyEntry,
  type HomeOffline,
  inLanguage,
  InvalidAction,
  type MediaRequest,
  type Person,
  RequestFailed,
  say,
  sayCount,
  type SearchResult,
  type SeasonChoice,
  type SeerrUser,
  type StreamingService,
  type TitleInfo,
  TitleKind,
  type TitleState
} from "@quai/api"
import { Context, Data, Effect, Layer, Option, Schema } from "effect"
import type { Activity } from "../flows/Engine.ts"
import { type FlowEvent, requestKey, type Subject } from "../flows/Events.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { epochSeconds, knownYear, ratingOf } from "./arr.ts"
import {
  type ActionHandler,
  anyEnabledFlow,
  type Integration,
  readAs,
  readJson,
  readSnapshot,
  runningWhere,
  type WatchContext,
  watchOf
} from "./Integration.ts"

/**
 * Seerr (Jellyseerr, Overseerr): the requests of the household. Quai follows only those that wait
 * for an admin (status pending): a request Seerr approved on its own (an auto-approve user) never
 * waits, so it starts nothing and is never listed.
 *
 * Quai Home sets Seerr's webhook up when its one webhook agent is free (or already Quai's), so a
 * request comes at once. Quai also polls the pending requests every minute while a request
 * flow is on: the only way in when the webhook is someone else's, and the safety net for a
 * notification missed while Quai Home was down.
 */

/** Seerr's request statuses (server/constants/media.ts, MediaRequestStatus). */
export const RequestStatus = { pending: 1, approved: 2, declined: 3, failed: 4, completed: 5 } as const

/**
 * The requests waiting for approval, oldest first, so a long wait is never cut off the page. 50 is
 * plenty for a household.
 */
export const pendingPath = "/api/v1/request?take=50&skip=0&filter=pending&sort=added&sortDirection=asc"
export const requestPath = (id: number) => `/api/v1/request/${id}`
export const decisionPath = (id: number, decision: "approve" | "decline") => `/api/v1/request/${id}/${decision}`
export const detailsPath = (kind: "movie" | "tv", tmdbId: number) => `/api/v1/${kind}/${tmdbId}`

/**
 * The poster's public URL: TMDB's, at the width the app shows, from the path Seerr gives. A whole
 * https address is kept as it is, as Radarr's and Sonarr's are: the demo home's posters aren't TMDB's.
 */
export const posterUrl = (posterPath: string | null | undefined) =>
  posterPath === undefined || posterPath === null
    ? undefined
    : /^\/[\w.-]+$/.test(posterPath)
    ? `https://image.tmdb.org/t/p/w342${posterPath}`
    : /^https:\/\/[^\s/]+\/\S+$/.test(posterPath)
    ? posterPath
    : undefined

const User = Schema.Struct({
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  username: Schema.optional(Schema.NullOr(Schema.String)),
  jellyfinUsername: Schema.optional(Schema.NullOr(Schema.String)),
  plexUsername: Schema.optional(Schema.NullOr(Schema.String)),
  email: Schema.optional(Schema.NullOr(Schema.String))
})

/** One `MediaRequest` of Seerr's API, only the fields Quai reads. */
export const SeerrRequest = Schema.Struct({
  id: Schema.Number,
  status: Schema.Number,
  type: Schema.optional(Schema.String),
  is4k: Schema.optional(Schema.Boolean),
  createdAt: Schema.optional(Schema.String),
  media: Schema.Struct({
    mediaType: Schema.optional(Schema.String),
    tmdbId: Schema.Number
  }),
  seasons: Schema.optional(Schema.Array(Schema.Struct({ seasonNumber: Schema.Number }))),
  requestedBy: Schema.optional(Schema.NullOr(User))
})
export type SeerrRequest = typeof SeerrRequest.Type

export const SeerrRequestPage = Schema.Struct({ results: Schema.Array(SeerrRequest) })

/** Public: answers without the key. */
export const versionRead: Read<string> = {
  service: "seerr",
  path: "/api/v1/status",
  schema: readAs(Schema.Struct({ version: Schema.String }), Schema.String, (status) => status.version),
  tolerated: true
}

/** `GET /request/count`: how many requests it holds in each state. */
export const RequestCount = Schema.Struct({
  pending: Schema.optional(Schema.Number),
  approved: Schema.optional(Schema.Number),
  available: Schema.optional(Schema.Number)
})
export const requestCountRead: Read<typeof RequestCount.Type> = {
  service: "seerr",
  path: "/api/v1/request/count",
  schema: RequestCount,
  tolerated: true
}

/** The requests waiting for approval: read when the app asks, and watched while a request flow is on. */
export const pendingRead: Read<typeof SeerrRequestPage.Type> = {
  service: "seerr",
  path: pendingPath,
  schema: SeerrRequestPage
}

/** Seerr's own entry for a title, absent until it was requested or found on the media server. */
const SeerrHeld = Schema.Struct({
  mediaInfo: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.optional(Schema.Number) })))
})

/** `GET /api/v1/movie/{id}` and `GET /api/v1/tv/{id}`: a movie has a title, a series a name. */
export const SeerrTitle = Schema.Struct({
  title: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  releaseDate: Schema.optional(Schema.NullOr(Schema.String)),
  firstAirDate: Schema.optional(Schema.NullOr(Schema.String)),
  posterPath: Schema.optional(Schema.NullOr(Schema.String))
})

/** What a request asks for, as the app shows it. */
export interface TitleDetails {
  readonly title: string
  readonly year?: number | undefined
  readonly posterUrl?: string | undefined
}

export const kindOf = (request: SeerrRequest): TitleKind =>
  (request.type ?? request.media.mediaType) === "tv" ? "series" : "movie"

/** How Seerr names a user: its display name, else a username or the email. */
const userName = (user: typeof User.Type | null | undefined) =>
  [user?.displayName, user?.username, user?.jellyfinUsername, user?.plexUsername, user?.email]
    .find((name): name is string => typeof name === "string" && name !== "")

/** Who asks, when Seerr names no one. */
const someone = say("seerr.someone")

export const requesterOf = (request: SeerrRequest) => userName(request.requestedBy) ?? someone

export const titleDetails = (body: typeof SeerrTitle.Type): TitleDetails | undefined => {
  const title = body.title ?? body.name
  if (title === undefined || title === "") return undefined
  const date = body.releaseDate ?? body.firstAirDate
  const year = knownYear(date === undefined || date === null ? undefined : Number(date.slice(0, 4)))
  return { title, year, posterUrl: posterUrl(body.posterPath) }
}

/** "Julie · Movie · 2024", "Julie · Series · S1–2 · 4K". */
export const requestDetail = (requester: string, kind: TitleKind, options: {
  readonly year?: number | undefined
  readonly seasons?: ReadonlyArray<number>
  readonly is4k?: boolean | undefined
} = {}) => {
  const seasons = [...(options.seasons ?? [])].sort((left, right) => left - right)
  const range = seasons.length === 0
    ? undefined
    : seasons.length === 1
    ? `S${seasons[0]}`
    : seasons.every((season, index) => index === 0 || season === seasons[index - 1]! + 1)
    ? `S${seasons[0]}–${seasons[seasons.length - 1]}`
    : sayCount("seerr.seasons", seasons.length)
  return [
    requester,
    kind === "movie" ? say("seerr.movie") : say("seerr.series"),
    options.year,
    range,
    options.is4k === true ? "4K" : undefined
  ]
    .filter((part) => part !== undefined).join(" · ")
}

export const toMediaRequest = (request: SeerrRequest, details: TitleDetails | undefined): MediaRequest => {
  const kind = kindOf(request)
  const requestedAt = epochSeconds(request.createdAt)
  return {
    id: request.id,
    kind,
    tmdbId: request.media.tmdbId,
    title: details?.title ?? `TMDB ${request.media.tmdbId}`,
    ...(details?.year === undefined ? {} : { year: details.year }),
    ...(details?.posterUrl === undefined ? {} : { posterUrl: details.posterUrl }),
    requester: requesterOf(request),
    ...(requestedAt === undefined ? {} : { requestedAt }),
    seasons: kind === "series"
      ? (request.seasons ?? []).map((season) => season.seasonNumber).sort((left, right) => left - right)
      : [],
    is4k: request.is4k === true
  }
}

/** Only what really waits: a request Seerr approved on its own is never pending. */
export const waiting = (requests: ReadonlyArray<SeerrRequest>) =>
  requests.filter((request) => request.status === RequestStatus.pending)

const subjectOf = (
  request: { readonly id: number; readonly title: string; readonly kind: TitleKind; readonly requester: string }
): Subject => ({
  kind: "request",
  key: requestKey(request.id),
  title: request.title,
  mediaType: request.kind,
  requester: request.requester
})

export const pendingEvent = (request: MediaRequest): FlowEvent => ({
  type: "request.pending",
  subject: subjectOf(request),
  values: { detail: requestDetail(request.requester, request.kind, request) }
})

// The webhook: what Quai Home's template (apps/home/src/SeerrWebhook.ts) makes Seerr post.

export const SeerrWebhook = Schema.Struct({
  notification_type: Schema.String,
  /** The title and its year: "Paddington in Peru (2024)". */
  subject: Schema.optional(Schema.String),
  media: Schema.optional(Schema.NullOr(Schema.Struct({
    media_type: Schema.optional(Schema.String),
    tmdbId: Schema.optional(Schema.String)
  }))),
  request: Schema.optional(Schema.NullOr(Schema.Struct({
    request_id: Schema.optional(Schema.String),
    requestedBy_username: Schema.optional(Schema.String)
  })))
})
export type SeerrWebhook = typeof SeerrWebhook.Type

/** "Paddington in Peru (2024)" → the title and its year. */
export const splitSubject = (subject: string): { readonly title: string; readonly year?: number | undefined } => {
  const match = /^(.*\S)\s+\((\d{4})\)$/.exec(subject.trim())
  return match === null ? { title: subject.trim() } : { title: match[1]!, year: knownYear(Number(match[2])) }
}

/**
 * Seerr's notifications in the catalog's terms. Only `MEDIA_PENDING` starts something; approved
 * and declined move or end it. `MEDIA_AUTO_APPROVED`, a test, an issue: nothing.
 */
export const seerrEvents = (payload: SeerrWebhook): ReadonlyArray<FlowEvent> => {
  const type = payload.notification_type
  if (type !== "MEDIA_PENDING" && type !== "MEDIA_APPROVED" && type !== "MEDIA_DECLINED") return []
  const id = Number(payload.request?.request_id ?? "")
  if (!Number.isInteger(id) || id <= 0 || payload.subject === undefined || payload.subject === "") return []
  const { title, year } = splitSubject(payload.subject)
  const kind = payload.media?.media_type === "tv" ? "series" as const : "movie" as const
  const requester = payload.request?.requestedBy_username || someone
  const subject = subjectOf({ id, title, kind, requester })
  switch (type) {
    case "MEDIA_PENDING":
      return [{ type: "request.pending", subject, values: { detail: requestDetail(requester, kind, { year }) } }]
    case "MEDIA_APPROVED":
      return [{ type: "request.approved", subject, values: { detail: requester } }]
    case "MEDIA_DECLINED":
      return [{ type: "request.declined", subject, values: { detail: say("seerr.declined") } }]
  }
}

export const decodeSeerrWebhook = Schema.decodeUnknownEffect(SeerrWebhook)

/** The id of a request subject (`request:12`). */
export const requestIdOf = (subjectKey: string): number | null => {
  const [kind, id] = subjectKey.split(":")
  const parsed = Number(id)
  return kind === "request" && Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

// Requesting, from the app: where a title stands in Seerr, the titles TMDB lists through it.

/** Seerr's media statuses (server/constants/media.ts, MediaStatus): a title's or a season's. */
export const MediaStatus = {
  unknown: 1,
  pending: 2,
  processing: 3,
  partiallyAvailable: 4,
  available: 5,
  blocklisted: 6,
  deleted: 7
} as const

/** Where a title or a season stands, in the app's words. Blocklisted or deleted: as if nobody asked. */
export const titleState = (status: number | undefined): TitleState => {
  switch (status) {
    case MediaStatus.pending:
    case MediaStatus.processing:
      return "requested"
    case MediaStatus.partiallyAvailable:
      return "partial"
    case MediaStatus.available:
      return "available"
    default:
      return "requestable"
  }
}

/** Seerr's users, enough for a household. */
export const usersPath = "/api/v1/user?take=100&skip=0&sort=displayname"

export const createPath = "/api/v1/request"

/** A title of a TMDB list read through Seerr (recommendations): a movie, a series, a person or a collection. */
export const SeerrSearchResult = Schema.Struct({
  id: Schema.Number,
  mediaType: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  releaseDate: Schema.optional(Schema.NullOr(Schema.String)),
  firstAirDate: Schema.optional(Schema.NullOr(Schema.String)),
  posterPath: Schema.optional(Schema.NullOr(Schema.String)),
  /** A wide picture with nothing written on it; null for many a title not out yet. */
  backdropPath: Schema.optional(Schema.NullOr(Schema.String)),
  overview: Schema.optional(Schema.NullOr(Schema.String)),
  voteAverage: Schema.optional(Schema.NullOr(Schema.Number)),
  voteCount: Schema.optional(Schema.NullOr(Schema.Number)),
  /** TMDB's genres, by their numbers: named by `/api/v1/genres/{movie|tv}`. */
  genreIds: Schema.optional(Schema.NullOr(Schema.Array(Schema.Number))),
  mediaInfo: Schema.optional(Schema.NullOr(Schema.Struct({
    status: Schema.optional(Schema.Number),
    tvdbId: Schema.optional(Schema.NullOr(Schema.Number))
  })))
})

/** A title Seerr names: always by its TMDB id. */
export type SeerrResult = SearchResult & { readonly tmdbId: number }

/** Movies and series only, in Seerr's order (the most relevant first). */
export const searchResults = (page: typeof SeerrRecommendations.Type): ReadonlyArray<SeerrResult> =>
  page.results.flatMap((result): ReadonlyArray<SeerrResult> => {
    if (result.mediaType !== "movie" && result.mediaType !== "tv") return []
    const title = (result.mediaType === "movie" ? result.title : result.name) ?? result.title ?? result.name
    if (title === undefined || title === null || title === "") return []
    const date = result.mediaType === "movie" ? result.releaseDate : result.firstAirDate
    const year = knownYear(date === undefined || date === null || date === "" ? undefined : Number(date.slice(0, 4)))
    const poster = posterUrl(result.posterPath)
    const overview = result.overview?.trim()
    const tvdbId = result.mediaType === "tv" ? result.mediaInfo?.tvdbId : undefined
    const rating = ratingOf(result.voteAverage, result.voteCount)
    return [{
      kind: result.mediaType === "movie" ? "movie" : "series",
      tmdbId: result.id,
      ...(tvdbId === undefined || tvdbId === null || tvdbId === 0 ? {} : { tvdbId }),
      title,
      ...(year === undefined ? {} : { year }),
      ...(poster === undefined ? {} : { posterUrl: poster }),
      ...(overview === undefined || overview === "" ? {} : { overview }),
      state: titleState(result.mediaInfo?.status),
      ...(rating === undefined ? {} : { rating })
    }]
  })

/** `GET /api/v1/tv/{id}`: its seasons, and those Seerr already knows of (there, or asked for). */
export const SeerrSeries = Schema.Struct({
  seasons: Schema.optional(Schema.Array(Schema.Struct({
    seasonNumber: Schema.Number,
    episodeCount: Schema.optional(Schema.NullOr(Schema.Number))
  }))),
  mediaInfo: Schema.optional(Schema.NullOr(Schema.Struct({
    seasons: Schema.optional(Schema.Array(Schema.Struct({ seasonNumber: Schema.Number, status: Schema.Number }))),
    requests: Schema.optional(Schema.Array(Schema.Struct({
      status: Schema.Number,
      seasons: Schema.optional(Schema.Array(Schema.Struct({ seasonNumber: Schema.Number })))
    })))
  })))
})

/**
 * Each season but the specials, and where it stands: the library's state first, else asked for
 * when a request waiting or approved names it.
 */
export const seasonChoices = (series: typeof SeerrSeries.Type): ReadonlyArray<SeasonChoice> => {
  const known = new Map(
    (series.mediaInfo?.seasons ?? []).map((season) => [season.seasonNumber, titleState(season.status)])
  )
  const asked = new Set(
    (series.mediaInfo?.requests ?? [])
      .filter((request) => request.status === RequestStatus.pending || request.status === RequestStatus.approved)
      .flatMap((request) => (request.seasons ?? []).map((season) => season.seasonNumber))
  )
  return (series.seasons ?? [])
    .filter((season) => season.seasonNumber > 0)
    .sort((left, right) => left.seasonNumber - right.seasonNumber)
    .map((season) => {
      const state = known.get(season.seasonNumber) ?? "requestable"
      const episodes = season.episodeCount ?? undefined
      return {
        number: season.seasonNumber,
        ...(episodes === undefined ? {} : { episodes }),
        state: state === "requestable" && asked.has(season.seasonNumber) ? "requested" : state
      }
    })
}

// Title info and a person's page.

/**
 * Title info and a person's page, from Seerr's TMDB pages: `GET /api/v1/movie/{id}`, `/tv/{id}`,
 * their `/recommendations`, `/person/{id}` and its `/combined_credits`. Seerr reads them from TMDB
 * as asked: they can fail while Seerr itself is fine.
 */

/** Seerr's path segment for a kind of title. */
const segment = (kind: TitleKind) => kind === "movie" ? "movie" : "tv"

export const titlePath = (kind: TitleKind, tmdbId: number) => `/api/v1/${segment(kind)}/${tmdbId}`
export const recommendationsPath = (kind: TitleKind, tmdbId: number) =>
  `/api/v1/${segment(kind)}/${tmdbId}/recommendations?page=1`
export const personPath = (id: number) => `/api/v1/person/${id}`
export const creditsPath = (id: number) => `/api/v1/person/${id}/combined_credits`

/** A TMDB image's public URL at a width TMDB serves (`w92`, `w185`). */
export const tmdbImage = (path: string | null | undefined, width: "w92" | "w185") =>
  path !== undefined && path !== null && /^\/[\w.-]+$/.test(path)
    ? `https://image.tmdb.org/t/p/${width}${path}`
    : undefined

const text = Schema.optional(Schema.NullOr(Schema.String))
const PersonRef = Schema.Struct({ id: Schema.Number, name: Schema.String, profilePath: text })
const Company = Schema.Struct({ name: Schema.String })
const Provider = Schema.Struct({
  name: Schema.String,
  logoPath: text,
  displayPriority: Schema.optional(Schema.NullOr(Schema.Number))
})

/** The fields of Seerr's movie or series page that title info reads. */
export const SeerrTitlePage = Schema.Struct({
  voteAverage: Schema.optional(Schema.NullOr(Schema.Number)),
  voteCount: Schema.optional(Schema.NullOr(Schema.Number)),
  tagline: text,
  credits: Schema.optional(Schema.NullOr(Schema.Struct({
    cast: Schema.optional(Schema.Array(Schema.Struct({
      ...PersonRef.fields,
      character: text,
      order: Schema.optional(Schema.NullOr(Schema.Number))
    }))),
    crew: Schema.optional(Schema.Array(Schema.Struct({ ...PersonRef.fields, job: text })))
  }))),
  createdBy: Schema.optional(Schema.Array(PersonRef)),
  networks: Schema.optional(Schema.Array(Company)),
  productionCompanies: Schema.optional(Schema.Array(Company)),
  watchProviders: Schema.optional(Schema.Array(Schema.Struct({
    iso_3166_1: Schema.String,
    flatrate: Schema.optional(Schema.Array(Provider))
  }))),
  /** The collection a movie is part of; null for one in none. */
  collection: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Number, name: Schema.String }))),
  /** TMDB's videos, as Seerr lists them: YouTube's give their video id as `key`. */
  relatedVideos: Schema.optional(Schema.Array(Schema.Struct({ site: text, key: text, type: text })))
})
export type SeerrTitlePage = typeof SeerrTitlePage.Type

/** `/recommendations` and `/combined_credits` list titles the way the search does. */
export const SeerrRecommendations = Schema.Struct({ results: Schema.Array(SeerrSearchResult) })

/** `GET /api/v1/collection/{id}`: a collection's movies, each as the search lists it. */
export const collectionPath = (id: number) => `/api/v1/collection/${id}`
export const SeerrCollection = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  backdropPath: Schema.optional(Schema.NullOr(Schema.String)),
  parts: Schema.Array(SeerrSearchResult)
})

/** A movie of a collection, as Seerr lists it. */
export interface CollectionMovie {
  readonly title: SeerrResult
  /** YYYY-MM-DD; none while TMDB has no date for it. */
  readonly releaseDate?: string
  readonly backdropUrl?: string
}

/** A collection as Seerr says it, its movies in the order they came out. */
export interface SeerrMovieCollection {
  readonly name: string
  readonly backdropUrl?: string
  readonly movies: ReadonlyArray<CollectionMovie>
}

/**
 * A collection's movies in the order they came out. Seerr sorts them by date too, but puts those
 * with no date yet first: they go last.
 */
export const collectionMovies = (collection: typeof SeerrCollection.Type): ReadonlyArray<CollectionMovie> => {
  const movies = collection.parts.flatMap((part) =>
    searchResults({ results: [part] }).map((title): CollectionMovie => {
      const backdropUrl = posterUrl(part.backdropPath)
      return {
        title,
        ...(part.releaseDate ? { releaseDate: part.releaseDate } : {}),
        ...(backdropUrl === undefined ? {} : { backdropUrl })
      }
    })
  )
  return [
    ...movies.filter(({ releaseDate }) => releaseDate !== undefined),
    ...movies.filter(({ releaseDate }) => releaseDate === undefined)
  ]
}

/** `GET /api/v1/genres/movie` and `/tv`: TMDB's genres of a kind, each number with its name. */
export const genresPath = (kind: TitleKind) => `/api/v1/genres/${segment(kind)}`
export const SeerrGenres = Schema.Array(Schema.Struct({ id: Schema.Number, name: Schema.String }))

/** A kind's genres, read: tolerated, as a title or a list does without. */
export const genresRead = (kind: TitleKind) =>
  ({ service: "seerr", path: genresPath(kind), schema: SeerrGenres, tolerated: true }) as const

/** A kind's genres, each TMDB number to its name: movies and series don't share them all. */
export type GenreNames = ReadonlyMap<number, string>

/** A title TMDB recommends, with its genres' numbers. */
export interface Recommended {
  readonly title: SeerrResult
  readonly genreIds: ReadonlyArray<number>
}

/** The titles a `/recommendations` page lists, as the search's, each with its genres' numbers. */
export const recommended = (page: typeof SeerrRecommendations.Type): ReadonlyArray<Recommended> =>
  page.results.flatMap((result) =>
    searchResults({ results: [result] }).map((title) => ({ title, genreIds: result.genreIds ?? [] }))
  )

/** A title's genres in words, in TMDB's order, each once; a number without a name is left out. */
export const genresNamed = (genreIds: ReadonlyArray<number>, names: GenreNames): ReadonlyArray<string> => [
  ...new Set(genreIds.flatMap((id) => {
    const name = names.get(id)?.trim()
    return name === undefined || name === "" ? [] : [name]
  }))
]

const castLimit = 20
const recommendationsLimit = 20

/** The crew a title's page names: who directed and who wrote it, in that order. */
const crewJobs = ["Director", "Screenplay", "Writer", "Story", "Novel"]

const credit = (person: typeof PersonRef.Type, role: string | undefined): Credit => {
  const photoUrl = tmdbImage(person.profilePath, "w185")
  return {
    personId: person.id,
    name: person.name,
    ...(role === undefined || role === "" ? {} : { role }),
    ...(photoUrl === undefined ? {} : { photoUrl })
  }
}

/** One credit per person, their jobs joined in the order `crewJobs` gives: "Director, Screenplay". */
const crewOf = (page: SeerrTitlePage): ReadonlyArray<Credit> => {
  if ((page.createdBy ?? []).length > 0) {
    return page.createdBy!.map((person) => credit(person, say("seerr.creator")))
  }
  const jobs = new Map<number, { person: typeof PersonRef.Type; jobs: Array<string> }>()
  const named = (page.credits?.crew ?? [])
    .filter((member) => crewJobs.includes(member.job ?? ""))
    .sort((left, right) => crewJobs.indexOf(left.job!) - crewJobs.indexOf(right.job!))
  for (const member of named) {
    const known = jobs.get(member.id) ?? { person: member, jobs: [] }
    if (!known.jobs.includes(member.job!)) known.jobs.push(member.job!)
    jobs.set(member.id, known)
  }
  return [...jobs.values()].map(({ jobs: done, person }) => credit(person, done.join(", ")))
}

/** The services a title streams on by subscription in `region`, TMDB's order. */
export const streamingIn = (page: SeerrTitlePage, region: string | undefined): ReadonlyArray<StreamingService> => {
  if (region === undefined) return []
  const providers = page.watchProviders?.find((entry) => entry.iso_3166_1 === region)?.flatrate ?? []
  return [...providers]
    .sort((left, right) => (left.displayPriority ?? 99) - (right.displayPriority ?? 99))
    .map((provider) => {
      const logoUrl = tmdbImage(provider.logoPath, "w92")
      return { name: provider.name, ...(logoUrl === undefined ? {} : { logoUrl }) }
    })
}

/** The video types a trailer button opens, the one preferred first. */
const trailerTypes = ["Trailer", "Teaser"]

/**
 * Its trailer, else its teaser, on YouTube, TMDB's order. The link is made from the key alone, a
 * YouTube video id, never Seerr's URL as it is: the iPhone opens it.
 */
export const trailerOf = (page: SeerrTitlePage): string | undefined => {
  const videos = (page.relatedVideos ?? []).filter((video) =>
    video.site === "YouTube" && /^[\w-]{6,20}$/.test(video.key ?? "")
  )
  for (const type of trailerTypes) {
    const found = videos.find((video) => video.type === type)
    if (found !== undefined) return `https://www.youtube.com/watch?v=${found.key}`
  }
  return undefined
}

/** A title's info from its page and its recommendations (empty when they couldn't be read). */
export const titleInfo = (
  page: SeerrTitlePage,
  recommendations: ReadonlyArray<SearchResult>,
  region: string | undefined
): TitleInfo => {
  const rating = ratingOf(page.voteAverage, page.voteCount)
  const tagline = page.tagline?.trim()
  const cast = [...(page.credits?.cast ?? [])]
    .sort((left, right) => (left.order ?? 999) - (right.order ?? 999))
    .slice(0, castLimit)
    .map((member) => credit(member, member.character?.trim()))
  const studios = [...new Set([...(page.networks ?? []), ...(page.productionCompanies ?? [])].map(({ name }) => name))]
  const trailerUrl = trailerOf(page)
  return {
    ...(rating === undefined ? {} : { rating }),
    ...(tagline === undefined || tagline === "" ? {} : { tagline }),
    ...(trailerUrl === undefined ? {} : { trailerUrl }),
    cast,
    crew: crewOf(page),
    studios,
    ...(page.collection === undefined || page.collection === null
      ? {}
      : { collection: { id: page.collection.id, name: page.collection.name } }),
    streaming: streamingIn(page, region),
    recommendations: recommendations.slice(0, recommendationsLimit)
  }
}

/** ISO 3166-1 alpha-2, upper case ("FR"); anything else is no region. */
export const regionOf = (raw: string | undefined) => {
  const region = raw?.trim().toUpperCase()
  return region !== undefined && /^[A-Z]{2}$/.test(region) ? region : undefined
}

/** `GET /api/v1/person/{id}`. */
export const SeerrPerson = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  profilePath: text,
  knownForDepartment: text,
  birthday: text,
  deathday: text,
  placeOfBirth: text,
  biography: text
})

const role = { character: text, job: text }

/** `GET /api/v1/person/{id}/combined_credits`: the titles, with the character or the job. */
export const SeerrCombinedCredits = Schema.Struct({
  cast: Schema.optional(Schema.Array(Schema.Struct({ ...SeerrSearchResult.fields, ...role }))),
  crew: Schema.optional(Schema.Array(Schema.Struct({ ...SeerrSearchResult.fields, ...role })))
})
export type SeerrCombinedCredits = typeof SeerrCombinedCredits.Type

/** Appearing as oneself (a talk show, an award night) isn't a part. */
const asOneself = (character: string) => /^(self|himself|herself|themselves)\b/i.test(character.trim())

const filmographyLimit = 100

/** The date that sorts a title: its release, or its first air date. */
const dateOf = (
  entry: { readonly releaseDate?: string | null | undefined; readonly firstAirDate?: string | null | undefined }
) => entry.releaseDate || entry.firstAirDate || ""

/**
 * Every title once, with every part: "Paul Atreides", or "Director, Writer". The latest first (one
 * dated to come leads); a project with no date yet, often without a poster, goes last.
 */
export const filmography = (credits: SeerrCombinedCredits): ReadonlyArray<FilmographyEntry> => {
  const parts = [
    ...(credits.cast ?? []).filter((entry) => !asOneself(entry.character ?? "")).map((entry) => ({
      entry,
      part: entry.character?.trim()
    })),
    ...(credits.crew ?? []).map((entry) => ({ entry, part: entry.job?.trim() }))
  ]
  const titles = new Map<string, { entry: (typeof parts)[number]["entry"]; parts: Array<string> }>()
  for (const { entry, part } of parts) {
    const key = `${entry.mediaType}:${entry.id}`
    const known = titles.get(key) ?? { entry, parts: [] }
    if (part !== undefined && part !== "" && !known.parts.includes(part)) known.parts.push(part)
    titles.set(key, known)
  }
  const sorted = [...titles.values()].sort((left, right) => {
    const [before, after] = [dateOf(left.entry), dateOf(right.entry)]
    if (before === after) return 0
    if (before === "") return 1
    if (after === "") return -1
    return after.localeCompare(before)
  })
  return sorted.flatMap(({ entry, parts: played }) =>
    searchResults({ results: [entry] }).map((title) => ({
      title,
      ...(played.length === 0 ? {} : { role: played.join(", ") })
    }))
  ).slice(0, filmographyLimit)
}

/** A string worth showing: trimmed, none when empty. */
const shown = (value: string | null | undefined) => {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === "" ? undefined : trimmed
}

/** A person's page, from their details and their credits (empty when those couldn't be read). */
export const personPage = (person: typeof SeerrPerson.Type, credits: SeerrCombinedCredits | undefined): Person => {
  const fields = {
    photoUrl: tmdbImage(person.profilePath, "w185"),
    knownFor: shown(person.knownForDepartment),
    born: shown(person.birthday),
    died: shown(person.deathday),
    birthplace: shown(person.placeOfBirth),
    biography: shown(person.biography)
  }
  return {
    id: person.id,
    name: person.name,
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    filmography: credits === undefined ? [] : filmography(credits)
  }
}

/** `GET /api/v1/user`: Seerr names a user by `displayName`, which it fills in itself. */
export const SeerrUserPage = Schema.Struct({
  results: Schema.Array(Schema.Struct({ id: Schema.Number, ...User.fields }))
})

export const seerrUsers = (page: typeof SeerrUserPage.Type): ReadonlyArray<SeerrUser> =>
  page.results.map((user) => ({
    id: user.id,
    name: userName(user) ?? say("seerr.user", { id: user.id })
  }))

/** Seerr's body for a new request: a movie, or a series' seasons; for a user, or as its admin. */
export const createBody = (request: CreateRequest, userId: number | undefined) => ({
  mediaType: request.kind === "movie" ? "movie" : "tv",
  mediaId: request.tmdbId,
  ...(request.kind === "series"
    ? { seasons: [...new Set(request.seasons ?? [])].sort((left, right) => left - right) }
    : {}),
  ...(userId === undefined ? {} : { userId })
})

/** What `POST /api/v1/request` answers: the new request, approved at once or waiting. */
export const CreatedRequest = Schema.Struct({ status: Schema.Number })

const didNotAnswer = say("seerr.didNotAnswer")

/** A decision on a request that no longer waits: approved, declined or deleted meanwhile. */
export class NotPending extends Data.TaggedError("NotPending")<{ readonly id: number }> {}

/** A title's key among the requests waiting for approval: its kind and its TMDB id. */
export const waitingKey = (kind: TitleKind, tmdbId: number) => `${kind}:${tmdbId}`

/**
 * A title free to request stands as requested while a request for it waits for approval in Seerr
 * (`waiting`, by `waitingKey`): Radarr, Sonarr and a list of Seerr's don't say so themselves.
 */
export const requestedWhileWaiting = <Title extends SearchResult>(title: Title, waiting: ReadonlySet<string>): Title =>
  title.state === "requestable" && title.tmdbId !== undefined && waiting.has(waitingKey(title.kind, title.tmdbId))
    ? { ...title, state: "requested" }
    : title

/**
 * Seerr's requests as Quai uses them, read through Quai Home: those waiting, one as it is now, and
 * the decision on one. The titles requests ask for are read from Seerr once and kept in memory (a
 * request names only its TMDB id); nothing is written anywhere, a restarted Cloud reads them again.
 */
export class Seerr extends Context.Service<Seerr, {
  readonly details: (request: SeerrRequest) => Effect.Effect<TitleDetails | undefined, HomeOffline>
  /** The pending requests with their titles, or None when Seerr didn't answer. */
  readonly pending: Effect.Effect<Option.Option<ReadonlyArray<MediaRequest>>, HomeOffline>
  /** A request as it is now; None when Seerr didn't answer, `"gone"` when it was deleted. */
  readonly current: (id: number) => Effect.Effect<Option.Option<SeerrRequest | "gone">, HomeOffline>
  /**
   * Approves or declines a request that still waits; one decided or deleted meanwhile is
   * `NotPending`. Seerr not answering, or refusing, is a `RequestFailed` in its words. The caller
   * has the Hub read the requests again, so the Live Activity follows.
   */
  readonly decide: (
    id: number,
    decision: "approve" | "decline"
  ) => Effect.Effect<void, HomeOffline | NotPending | RequestFailed>
  /** A series' seasons and where each stands; None when Seerr didn't answer or doesn't know it. */
  readonly seasons: (tmdbId: number) => Effect.Effect<Option.Option<ReadonlyArray<SeasonChoice>>, HomeOffline>
  /** Seerr's users; None when it didn't answer. */
  readonly users: Effect.Effect<Option.Option<ReadonlyArray<SeerrUser>>, HomeOffline>
  /**
   * A title's info, with where it streams in `region`; None when Seerr didn't answer, `"unknown"`
   * when TMDB doesn't know it. Its recommendations are left out when they couldn't be read.
   */
  readonly info: (
    kind: TitleKind,
    tmdbId: number,
    region: string | undefined
  ) => Effect.Effect<Option.Option<TitleInfo | "unknown">, HomeOffline>
  /**
   * TMDB's recommendations for a title, with where each stands in Seerr: none for a title TMDB
   * doesn't know, None when Seerr didn't answer.
   */
  readonly recommendations: (
    kind: TitleKind,
    tmdbId: number
  ) => Effect.Effect<Option.Option<ReadonlyArray<Recommended>>, HomeOffline>
  /** TMDB's genres of a kind, by number: none when Seerr didn't give them (the titles go unnamed). */
  readonly genres: (kind: TitleKind) => Effect.Effect<GenreNames, HomeOffline>
  /** A person's page; None when Seerr didn't answer, `"unknown"` when TMDB doesn't know them. */
  readonly person: (id: number) => Effect.Effect<Option.Option<Person | "unknown">, HomeOffline>
  /** A collection's movies, as Seerr places them; None when Seerr didn't answer, `"unknown"` when TMDB doesn't know it. */
  readonly collection: (
    id: number
  ) => Effect.Effect<
    Option.Option<SeerrMovieCollection | "unknown">,
    HomeOffline
  >
  /**
   * Requests a movie or a series' seasons, as `userId` or as Seerr's admin. Seerr refusing (already
   * requested, a quota, a user it doesn't know) is a `RequestFailed` in its words.
   */
  readonly create: (
    request: CreateRequest,
    userId: number | undefined
  ) => Effect.Effect<"approved" | "pending", HomeOffline | RequestFailed>
  /** The id Seerr holds a title under; undefined when it holds nothing of it. `RequestFailed` when it didn't answer. */
  readonly heldAs: (kind: TitleKind, tmdbId: number) => Effect.Effect<number | undefined, HomeOffline | RequestFailed>
  /** Drops what it holds under that id, everyone's requests too, so the title can be requested again. */
  readonly drop: (heldId: number) => Effect.Effect<void, HomeOffline | RequestFailed>
}>()("quai/Seerr") {
  static readonly layer = Layer.effect(
    Seerr,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const cache = new Map<string, TitleDetails>()
      const details = (request: SeerrRequest) =>
        Effect.gen(function*() {
          const kind = kindOf(request) === "series" ? "tv" as const : "movie" as const
          const key = `${kind}:${request.media.tmdbId}`
          const known = cache.get(key)
          if (known !== undefined) return known
          const body = yield* reads.read({
            service: "seerr",
            path: detailsPath(kind, request.media.tmdbId),
            schema: SeerrTitle
          })
          const found = Option.flatMap(body, (title) => Option.fromNullishOr(titleDetails(title)))
          if (Option.isNone(found)) return undefined
          if (cache.size >= 500) cache.clear()
          cache.set(key, found.value)
          return found.value
        })
      const withTitles = (requests: ReadonlyArray<SeerrRequest>) =>
        Effect.forEach(
          waiting(requests),
          (request) => Effect.map(details(request), (found) => toMediaRequest(request, found)),
          { concurrency: 4 }
        )
      /**
       * A TMDB page through Seerr, `"unknown"` for a 404. Seerr reads it from TMDB as asked: its
       * failing says nothing of Seerr's health.
       */
      const tmdbPage = <A>(path: string, schema: Schema.Codec<A, unknown>) =>
        reads.read<A | "unknown">({ service: "seerr", path, schema, notFound: "unknown", tolerated: true })
      /** A part of a page that may be left out: undefined when Seerr didn't give it. */
      const optionalPage = <A>(path: string, schema: Schema.Codec<A, unknown>) =>
        Effect.map(reads.read({ service: "seerr", path, schema, tolerated: true }), Option.getOrUndefined)
      const current = (id: number) =>
        reads.read<SeerrRequest | "gone">({
          service: "seerr",
          path: requestPath(id),
          schema: SeerrRequest,
          notFound: "gone"
        })
      return {
        details,
        pending: Effect.flatMap(
          reads.read(pendingRead),
          Option.match({
            onNone: () => Effect.succeed(Option.none()),
            onSome: (page) => Effect.map(withTitles(page.results), Option.some)
          })
        ),
        current,
        decide: (id, decision) =>
          Effect.gen(function*() {
            const now = yield* current(id)
            if (Option.isNone(now)) return yield* Effect.fail(new RequestFailed({ message: didNotAnswer }))
            if (now.value === "gone" || now.value.status !== RequestStatus.pending) {
              return yield* Effect.fail(new NotPending({ id }))
            }
            yield* reads.write({ service: "seerr", method: "POST", path: decisionPath(id, decision) }, (message) =>
              new RequestFailed({ message }))
          }),
        seasons: (tmdbId) =>
          Effect.map(
            reads.read({ service: "seerr", path: detailsPath("tv", tmdbId), schema: SeerrSeries }),
            Option.map(seasonChoices)
          ),
        users: Effect.map(
          reads.read({ service: "seerr", path: usersPath, schema: SeerrUserPage }),
          Option.map(seerrUsers)
        ),
        info: (kind, tmdbId, region) =>
          Effect.map(
            Effect.all([
              tmdbPage(titlePath(kind, tmdbId), SeerrTitlePage),
              optionalPage(recommendationsPath(kind, tmdbId), SeerrRecommendations)
            ], { concurrency: 2 }),
            ([page, recommended]) =>
              Option.map(page, (found) =>
                found === "unknown"
                  ? found
                  : titleInfo(found, recommended === undefined ? [] : searchResults(recommended), region))
          ),
        recommendations: (kind, tmdbId) =>
          Effect.map(
            reads.read({
              service: "seerr",
              path: recommendationsPath(kind, tmdbId),
              schema: SeerrRecommendations,
              notFound: { results: [] },
              tolerated: true
            }),
            Option.map(recommended)
          ),
        genres: (kind) =>
          Effect.map(
            reads.read(genresRead(kind)),
            (found): GenreNames => new Map(Option.getOrElse(found, () => []).map((genre) => [genre.id, genre.name]))
          ),
        person: (id) =>
          Effect.map(
            Effect.all([tmdbPage(personPath(id), SeerrPerson), optionalPage(creditsPath(id), SeerrCombinedCredits)], {
              concurrency: 2
            }),
            ([page, credits]) => Option.map(page, (found) => found === "unknown" ? found : personPage(found, credits))
          ),
        collection: (id) =>
          Effect.map(
            tmdbPage(collectionPath(id), SeerrCollection),
            Option.map((found) => {
              if (found === "unknown") return found
              const backdropUrl = posterUrl(found.backdropPath)
              return {
                name: found.name,
                ...(backdropUrl === undefined ? {} : { backdropUrl }),
                movies: collectionMovies(found)
              }
            })
          ),
        create: (request, userId) =>
          Effect.gen(function*() {
            const body = yield* reads.write(
              { service: "seerr", method: "POST", path: createPath, body: createBody(request, userId) },
              (message) => new RequestFailed({ message })
            )
            // Seerr made it: an answer it can't read is still a request, waiting as far as Quai knows.
            const created = readJson(CreatedRequest, body)
            return Option.isSome(created) && created.value.status === RequestStatus.approved
              ? "approved" as const
              : "pending" as const
          }),
        heldAs: (kind, tmdbId) =>
          Effect.gen(function*() {
            const page = yield* tmdbPage(titlePath(kind, tmdbId), SeerrHeld)
            if (Option.isNone(page)) return yield* new RequestFailed({ message: didNotAnswer })
            return page.value === "unknown" ? undefined : page.value.mediaInfo?.id
          }),
        drop: (heldId) =>
          Effect.asVoid(reads.write(
            { service: "seerr", method: "DELETE", path: `/api/v1/media/${heldId}` },
            (message) => new RequestFailed({ message })
          ))
      }
    })
  )
}

export const pendingWatchId = "seerr:pending"

/** Running activities of request flows: they follow a request still waiting. */
const followed = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(context, (_, flow) => flow.subject === "request")

/**
 * Whether some request flow on, whose filter takes this request, has no running activity for it
 * yet. Request flows don't expire (`flowProblem`), so a request still pending keeps its activity
 * and is never started twice.
 */
const unfollowed = (context: WatchContext, request: SeerrRequest) => {
  const key = requestKey(request.id)
  const kind = kindOf(request)
  return context.flows.some((flow) =>
    flow.enabled && flow.subject === "request" &&
    ((flow.filter.mediaType ?? "any") === "any" || flow.filter.mediaType === kind) &&
    !context.running.some((activity) => activity.flowId === flow.id && activity.subjectKey === key)
  )
}

/** What became of a request that left the pending list: approved, declined, or deleted. */
export const outcome = (activity: Activity, request: SeerrRequest | "gone"): ReadonlyArray<FlowEvent> => {
  if (request === "gone") {
    // Deleted: what it was is gone too, so every request flow, whatever its filter, ends it.
    return TitleKind.literals.map((mediaType) => ({
      type: "request.declined" as const,
      subject: { kind: "request" as const, key: activity.subjectKey, title: activity.title, mediaType, requester: "" },
      values: { detail: say("seerr.removed") }
    }))
  }
  if (request.status === RequestStatus.pending) return []
  const requester = requesterOf(request)
  const subject: Subject = {
    kind: "request",
    key: activity.subjectKey,
    title: activity.title,
    mediaType: kindOf(request),
    requester
  }
  return request.status === RequestStatus.declined
    ? [{ type: "request.declined", subject, values: { detail: say("seerr.declined") } }]
    : [{ type: "request.approved", subject, values: { detail: requester } }]
}

/** "Seerr: HTTP 500": why Seerr or Quai Home refused a button, after its name. */
const seerrSaid = (why: string) => say("seerr.saidBy", { why })

export const seerr = Effect.gen(function*() {
  const requests = yield* Seerr

  // The same decision as the Requests screen's: only on a request that still waits.
  const decide = (decision: "approve" | "decline"): ActionHandler => (activity) => {
    const id = requestIdOf(activity.subjectKey)
    if (id === null) {
      return Effect.fail(new InvalidAction({ message: say("seerr.notARequest") }))
    }
    return requests.decide(id, decision).pipe(
      Effect.catchTags({
        NotPending: () =>
          Effect.fail(
            new InvalidAction({
              message: say("seerr.alreadyDecided")
            })
          ),
        RequestFailed: (error) => Effect.fail(new InvalidAction({ message: seerrSaid(error.message) })),
        HomeOffline: (error) => Effect.fail(new InvalidAction({ message: seerrSaid(error.message) }))
      })
    )
  }

  const actions: Partial<Record<ActionType, ActionHandler>> = {
    "request.approve": decide("approve"),
    "request.decline": decide("decline")
  }

  const integration: Integration = {
    service: "seerr",
    webhook: { read: (body) => Effect.map(decodeSeerrWebhook(body), seerrEvents) },
    watcher: {
      watches: (context) => anyEnabledFlow(context, "request") ? [watchOf(pendingWatchId, pendingRead, 60)] : [],
      read: (snapshot, context) =>
        Effect.gen(function*() {
          const page = yield* readSnapshot(pendingRead, snapshot)
          if (Option.isNone(page)) return []
          const pending = waiting(page.value.results)
          const started = yield* Effect.forEach(
            pending.filter((request) => unfollowed(context, request)),
            (request) =>
              Effect.map(requests.details(request), (details) => pendingEvent(toMediaRequest(request, details))),
            { concurrency: 4 }
          )
          // Approved or declined elsewhere (Seerr's own page) and the notification missed: ask.
          const ids = new Set(pending.map((request) => requestKey(request.id)))
          const left = [...new Map(
            followed(context).filter((activity) => !ids.has(activity.subjectKey)).map((
              activity
            ) => [activity.subjectKey, activity])
          ).values()]
          const ended = yield* Effect.forEach(left, (activity) => {
            const id = requestIdOf(activity.subjectKey)
            return id === null
              ? Effect.succeed([])
              : Effect.map(
                requests.current(id),
                Option.match({ onNone: () => [], onSome: (found) => outcome(activity, found) })
              )
          }, { concurrency: 4 })
          return [...started, ...ended.flat()]
        }).pipe(Effect.catchTag("HomeOffline", (error) =>
          Effect.as(Effect.logDebug(`seerr: ${inLanguage(error.message, "en")}`), [])))
    },
    actions
  }
  return integration
})
