import {
  type CreateRequest,
  type DeviceId,
  type HomeOffline,
  type MediaRequest,
  type MediaRequests,
  type MovieCollection,
  type Person,
  type RequestCreated,
  RequestFailed,
  say,
  type SearchResult,
  type SearchResults,
  type SeerrUsers,
  type SeriesSeasons,
  type TitleInfo,
  type TitleKind
} from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { requestKey } from "../flows/Events.ts"
import { Devices } from "../home/Devices.ts"
import { HomeLink, linkedHome } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { inTurn } from "../integrations/arr.ts"
import { Hub } from "../integrations/Hub.ts"
import { foundMovie, movieSearchRead } from "../integrations/radarr.ts"
import { regionOf, requestedWhileWaiting, Seerr, waitingKey } from "../integrations/seerr.ts"
import { placed } from "../integrations/seerrLists.ts"
import { foundSeries, seriesSearchRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { heldInLibrary } from "../library/Held.ts"

type RequestError = HomeOffline | HttpApiError.NotFound | RequestFailed

/** A search longer than this is not a title. */
const maxQueryLength = 200

/**
 * How long the requests waiting serve once worked out: 2 minutes, then the next reader has Seerr
 * read again, once (each title's details are kept once read). Nothing is notified from this list,
 * so nothing is read while nobody looks: a new request's Live Activity starts from Seerr's webhook,
 * and a decision works the list out again.
 */
export const requestsKeptMs = 2 * 60_000

/** The requests waiting as last worked out, and since when (epoch milliseconds) Seerr is silent. */
export interface RequestsWorkedOut {
  readonly list: MediaRequests
  readonly silentSince?: number
}

/**
 * The next working out from what Seerr answered (`None`: it didn't). Silent, Seerr keeps the
 * requests it listed last, with since when it is silent; without a Seerr, nothing waits.
 */
export const nextRequests = (
  before: RequestsWorkedOut | undefined,
  answered: Option.Option<ReadonlyArray<MediaRequest>> | "notConfigured",
  startedAt: number
): RequestsWorkedOut => {
  if (answered === "notConfigured") return { list: { items: [], status: "notConfigured" } }
  if (Option.isNone(answered)) {
    return {
      list: { items: before?.list.items ?? [], status: "unavailable" },
      silentSince: before?.silentSince ?? startedAt
    }
  }
  return {
    list: {
      items: [...answered.value].sort((left, right) => (left.requestedAt ?? 0) - (right.requestedAt ?? 0)),
      status: "ok"
    }
  }
}

/**
 * Seerr for the app: the requests waiting for approval (`/api/requests`), a worked-out list,
 * requesting a title, a title's info, a person's page and a collection (`/api/titles`, `/api/people`,
 * `/api/collections`), `Seerr`'s in the routes' terms; and the *Search* (`/api/search`), Radarr's and Sonarr's, that says which
 * titles wait for approval. A decision
 * ends its Live Activity, and a new request may start one: the Hub has Quai Home read the pending
 * requests again at once.
 */
export class Requests extends Context.Service<Requests, {
  /** `pull`: worked out again, Seerr read anew. `since`: since when Seerr is silent, when it is. */
  readonly list: (
    asked?: { readonly pull?: boolean; readonly since?: boolean }
  ) => Effect.Effect<MediaRequests, HomeOffline>
  readonly decide: (id: string, decision: "approve" | "decline") => Effect.Effect<void, RequestError>
  /**
   * The *Search*: Radarr's movies and Sonarr's series in turn; one waiting for approval in Seerr
   * is requested. Each service that doesn't answer adds nothing.
   */
  readonly search: (query: string) => Effect.Effect<SearchResults, HomeOffline>
  /**
   * Places titles Seerr lists: the library's and the requests waiting, as they are now. Of one `kind`, only its
   * library service is asked.
   */
  readonly placing: (
    kind?: TitleKind
  ) => Effect.Effect<
    <Title extends SearchResult & { readonly tmdbId: number }>(title: Title) => Title,
    HomeOffline
  >
  readonly seasons: (tmdbId: string) => Effect.Effect<SeriesSeasons, RequestError>
  readonly users: Effect.Effect<SeerrUsers, HomeOffline>
  /** A title's info, with where it streams in `region` (the iPhone's). */
  readonly info: (kind: TitleKind, tmdbId: string, region?: string) => Effect.Effect<TitleInfo, RequestError>
  /** A person's page and filmography. */
  readonly person: (id: string) => Effect.Effect<Person, RequestError>
  /** A collection's movies, each with where it stands: by the library first, as the Seerr lists'. */
  readonly collection: (id: string) => Effect.Effect<MovieCollection, RequestError>
  /** Requests a title as the Seerr user this iPhone chose, or as Seerr's admin. */
  readonly create: (
    device: { readonly id: DeviceId; readonly name: string },
    request: CreateRequest
  ) => Effect.Effect<RequestCreated, RequestError>
}>()("quai/Requests") {
  static readonly layer = Layer.effect(
    Requests,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const seerr = yield* Seerr
      const hub = yield* Hub
      const journal = yield* Journal
      const devices = yield* Devices

      const reaches = Effect.map(reads.services, (services) => services.includes("seerr"))
      /** Whether the search, the users and new requests can go: `ok`, or why not. */
      const searchable = Effect.gen(function*() {
        const home = yield* linkedHome(link)
        if (!home.services.includes("seerr")) return "notConfigured" as const
        return "ok" as const
      })
      const notSearchable = () => new HttpApiError.NotFound()
      const silent = () => new RequestFailed({ message: say("requests.seerrDidntAnswer") })

      /** A TMDB id from the route: a positive integer, else NotFound; so is a home without Seerr. */
      const tmdbIdOf = (raw: string) =>
        Effect.gen(function*() {
          const parsed = Number(raw)
          if (!/^\d+$/.test(raw) || parsed <= 0) return yield* Effect.fail(new HttpApiError.NotFound())
          if ((yield* searchable) !== "ok") return yield* Effect.fail(notSearchable())
          return parsed
        })

      /** What Seerr answered for a TMDB page: None is a RequestFailed, unknown to TMDB a NotFound. */
      const answered = <A>(page: Option.Option<A | "unknown">): Effect.Effect<A, RequestError> => {
        if (Option.isNone(page)) return Effect.fail(silent())
        if (page.value === "unknown") return Effect.fail(new HttpApiError.NotFound())
        return Effect.succeed(page.value as A)
      }

      /** What the last list said of each request, to name it in the journal. */
      const listed = new Map<number, MediaRequest>()
      const named = (id: number, decision: "approve" | "decline") => {
        const request = listed.get(id)
        const approved = decision === "approve"
        if (request === undefined) {
          return {
            text: approved
              ? say("requests.approvedById", { id })
              : say("requests.declinedById", { id })
          }
        }
        const { requester, title } = request
        return {
          text: approved
            ? say("requests.approved", { requester, title })
            : say("requests.declined", { requester, title }),
          title
        }
      }
      /** What the last search or collection listed, to name a request in the journal. */
      const found = new Map<string, string>()
      const remember = (titles: ReadonlyArray<SearchResult>) => {
        if (found.size >= 500) found.clear()
        for (const title of titles) {
          if (title.tmdbId !== undefined) found.set(waitingKey(title.kind, title.tmdbId), title.title)
        }
      }

      /** The requests waiting, worked out (GLOSSARY: worked-out list). */
      const waiting = yield* workedOutList<RequestsWorkedOut, HomeOffline, never>({
        name: "requests",
        everyMs: requestsKeptMs,
        // A request decided, from a Live Activity too.
        changed: reads.writtenSoFar(["seerr"]),
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            if (!(yield* reaches)) return nextRequests(before?.value, "notConfigured", startedAt)
            const next = nextRequests(before?.value, yield* seerr.pending, startedAt)
            if (next.list.status === "ok") {
              listed.clear()
              for (const item of next.list.items) listed.set(item.id, item)
            }
            return next
          })
      })

      /** The titles waiting for approval in Seerr, by kind and TMDB id: none without Seerr. */
      const requested = Effect.gen(function*() {
        if (!(yield* reaches)) return new Set<string>()
        const { value } = yield* waiting.latest()
        return new Set(
          value.list.items.flatMap((request) =>
            request.tmdbId === undefined ? [] : [waitingKey(request.kind, request.tmdbId)]
          )
        )
      })

      const placing = (kind?: TitleKind) =>
        Effect.map(
          Effect.all([heldInLibrary(reads, kind), requested], { concurrency: "unbounded" }),
          ([{ held }, asked]) => <Title extends SearchResult & { readonly tmdbId: number }>(title: Title): Title =>
            placed(title, held, asked)
        )

      const users = Effect.gen(function*(): Effect.fn.Return<SeerrUsers, HomeOffline> {
        const status = yield* searchable
        if (status !== "ok") return { items: [], status }
        return Option.match(yield* seerr.users, {
          onNone: () => ({ items: [], status: "unavailable" as const }),
          onSome: (items) => ({ items, status: "ok" as const })
        })
      })

      return {
        list: (asked) =>
          Effect.map(waiting.latest(asked), ({ value }) =>
            asked?.since === true && value.silentSince !== undefined
              ? { ...value.list, unavailableSince: Math.floor(value.silentSince / 1000) }
              : value.list),

        decide: (raw, decision) =>
          waiting.changing(Effect.gen(function*() {
            const id = Number(raw)
            if (!(yield* reaches) || !/^\d+$/.test(raw) || id <= 0) {
              return yield* Effect.fail(new HttpApiError.NotFound())
            }
            // Only a request that still waits: one approved or declined meanwhile is a 404.
            yield* journal.outcome(
              {
                level: "info",
                source: "seerr",
                kind: `request.${decision}`,
                subject: requestKey(id),
                ...named(id, decision)
              },
              seerr.decide(id, decision).pipe(
                Effect.catchTag("NotPending", () => Effect.fail(new HttpApiError.NotFound()))
              )
            )
            yield* hub.refresh("seerr")
          })),

        placing,
        search: (raw) =>
          Effect.gen(function*() {
            const services = yield* reads.services
            const query = raw.trim().slice(0, maxQueryLength)
            if (!services.includes("radarr") && !services.includes("sonarr")) {
              return { items: [], status: "notConfigured" as const }
            }
            if (query === "") return { items: [], status: "ok" as const }
            const [{ values }, asked] = yield* Effect.all([
              reads.all({ movies: movieSearchRead(query), series: seriesSearchRead(query) }),
              requested
            ], { concurrency: "unbounded" })
            if (Option.isNone(values.movies) && Option.isNone(values.series)) {
              return { items: [], status: "unavailable" as const }
            }
            const items = inTurn(
              Option.getOrElse(values.movies, () => []).map(foundMovie),
              Option.getOrElse(values.series, () => []).map(foundSeries)
            ).map((item) => requestedWhileWaiting(item, asked))
            remember(items)
            return { items, status: "ok" as const }
          }),

        seasons: (raw) =>
          Effect.gen(function*() {
            const tmdbId = Number(raw)
            if (!/^\d+$/.test(raw) || tmdbId <= 0) return yield* Effect.fail(new HttpApiError.NotFound())
            const status = yield* searchable
            if (status !== "ok") return yield* Effect.fail(notSearchable())
            const seasons = yield* seerr.seasons(tmdbId)
            if (Option.isNone(seasons)) return yield* Effect.fail(silent())
            return { seasons: seasons.value }
          }),

        users,

        info: (kind, raw, region) =>
          Effect.flatMap(
            tmdbIdOf(raw),
            (tmdbId) => Effect.flatMap(seerr.info(kind, tmdbId, regionOf(region)), answered)
          ),

        person: (raw) => Effect.flatMap(tmdbIdOf(raw), (id) => Effect.flatMap(seerr.person(id), answered)),

        collection: (raw) =>
          Effect.gen(function*() {
            const id = yield* tmdbIdOf(raw)
            const [read, place] = yield* Effect.all([
              Effect.flatMap(seerr.collection(id), answered),
              placing("movie")
            ], { concurrency: "unbounded" })
            const titles = read.movies.map(({ title }) => place(title))
            remember(titles)
            return { id, name: read.name, titles }
          }),

        create: (device, request) =>
          waiting.changing(Effect.gen(function*() {
            const status = yield* searchable
            if (status !== "ok") return yield* Effect.fail(notSearchable())
            if (request.kind === "series" && (request.seasons ?? []).length === 0) {
              return yield* Effect.fail(
                new RequestFailed({
                  message: say("requests.chooseSeason")
                })
              )
            }
            if (request.kind === "movie" && request.seasons !== undefined && request.seasons.length > 0) {
              return yield* Effect.fail(
                new RequestFailed({
                  message: say("requests.movieNoSeasons")
                })
              )
            }
            const userId = (yield* devices.preferences(device.id)).seerrUserId
            const title = found.get(waitingKey(request.kind, request.tmdbId)) ?? `TMDB ${request.tmdbId}`
            const asked = userId === undefined
              ? undefined
              : Option.getOrUndefined(Option.flatMap(yield* seerr.users, (all) =>
                Option.fromNullishOr(
                  all.find((user) => user.id === userId)?.name
                )))
            const created = yield* journal.outcome(
              {
                level: "info",
                source: "seerr",
                kind: "request.created",
                title,
                text: asked === undefined
                  ? say("requests.requestedFrom", { title, device: device.name })
                  : say("requests.requestedForFrom", { title, asked, device: device.name }),
                headline: title,
                subline: say("requests.requested"),
                ...(asked === undefined
                  ? {}
                  : { metadata: [{ label: say("requests.for"), value: asked }] })
              },
              seerr.create(request, userId)
            )
            yield* hub.refresh("seerr")
            return { status: created }
          }))
      }
    })
  )
}
