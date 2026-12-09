import {
  HomeOffline,
  type SearchResult,
  type Suggestion,
  type Suggestions as SuggestionsList,
  type TitleKind
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeDocuments, HomeLink, offlineMessage, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { epochSeconds } from "../integrations/arr.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { Seerr } from "../integrations/seerr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"

/**
 * For you (GLOSSARY): ideas of titles to add, from TMDB's recommendations for the last titles
 * added to Radarr and Sonarr. Quai Home works them out every 3 hours: the library changes slowly,
 * and each working out asks Seerr (TMDB) once per title.
 */
export const suggestionsWorkedOutEveryMs = 3 * 3600_000

/** How many of the latest titles added the ideas come from. */
export const sourcesLimit = 15
/** How many ideas are kept: the app shows them 20 at a time, and Other ideas the next 20. */
export const suggestionsLimit = 100

/** A title of the library an idea can come from. */
export interface Source {
  readonly kind: TitleKind
  readonly tmdbId: number
  readonly title: string
  /** Epoch seconds. */
  readonly addedAt: number
}

/** The key of a title, kind and TMDB id: `movie:438631`, what an idea's id is too. */
export const keyOf = (title: { readonly kind: TitleKind; readonly tmdbId: number }) => `${title.kind}:${title.tmdbId}`

/** The home documents of the ideas hidden: `suggestions/hidden/movie-438631`. */
export const hiddenPrefix = "suggestions/hidden/"
export const hiddenKey = (key: string) => `${hiddenPrefix}${key.replace(":", "-")}`
/** The idea a hidden document is about, from its key. */
export const hiddenIdOf = (key: string) => key.slice(hiddenPrefix.length).replace("-", ":")

/** The ideas come from the latest titles added with a TMDB id (a series Sonarr knows by TVDB only can't). */
export const latestSources = (titles: ReadonlyArray<Source>): ReadonlyArray<Source> =>
  titles.filter((title) => title.tmdbId > 0).toSorted((left, right) => right.addedAt - left.addedAt).slice(
    0,
    sourcesLimit
  )

/**
 * The ideas from each source's recommendations: each title once, with the sources recommending it
 * in their order (the latest added first). Only titles free to request, none of `leftOut` (the
 * library's, the hidden ones). Most recommended first, then the best rated, then the first met.
 */
export const pool = (
  sources: ReadonlyArray<{ readonly title: string; readonly recommendations: ReadonlyArray<SearchResult> }>,
  leftOut: ReadonlySet<string>
): ReadonlyArray<Suggestion> => {
  const ideas = new Map<string, { title: SearchResult; because: Array<string>; order: number }>()
  for (const source of sources) {
    for (const title of source.recommendations) {
      const key = keyOf(title)
      if (title.state !== "requestable" || leftOut.has(key)) continue
      const idea = ideas.get(key) ?? { title, because: [], order: ideas.size }
      if (!idea.because.includes(source.title)) idea.because.push(source.title)
      ideas.set(key, idea)
    }
  }
  return [...ideas.values()]
    .sort((left, right) =>
      right.because.length - left.because.length ||
      (right.title.rating ?? 0) - (left.title.rating ?? 0) ||
      left.order - right.order
    )
    .slice(0, suggestionsLimit)
    .map(({ because, title }) => ({ title, because }))
}

/** The ideas as last worked out, and since when (epoch milliseconds) Seerr is silent. */
export interface SuggestionsWorkedOut {
  readonly list: SuggestionsList
  readonly silentSince?: number
}

/**
 * For you for the app (`/api/suggestions`): the ideas, worked out by Quai Home on its own pace, and
 * an idea hidden for the whole home.
 */
export class Suggestions extends Context.Service<Suggestions, {
  /** `pull`: worked out again. `since`: since when Seerr is silent, when it is. */
  readonly list: (
    asked?: { readonly pull?: boolean; readonly since?: boolean }
  ) => Effect.Effect<SuggestionsList, HomeOffline>
  /** Works the ideas out, on Quai Home's own pace. Never fails: offline, next time. */
  readonly check: Effect.Effect<void>
  /** Hides an idea (`movie:438631`) for good, on every iPhone of the home. */
  readonly hide: (id: string) => Effect.Effect<void, HomeOffline | HttpApiError.NotFound>
}>()("quai/Suggestions") {
  /** Without its own loop: tests work the list out themselves. */
  static readonly layerWithoutLoop = Layer.effect(
    Suggestions,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const seerr = yield* Seerr
      const documents = yield* HomeDocuments

      /** The library's titles with a TMDB id: an idea from Radarr and Sonarr each, whichever answers. */
      const library = Effect.gen(function*() {
        const { unavailable, values: { movies, series } } = yield* reads.all({
          movies: radarrMoviesRead,
          series: sonarrSeriesRead
        })
        const titles: Array<Source & { readonly key: string }> = []
        for (const movie of Option.getOrElse(movies, () => [])) {
          titles.push({
            kind: "movie",
            tmdbId: movie.tmdbId,
            title: movie.title,
            addedAt: epochSeconds(movie.added) ?? 0,
            key: keyOf({ kind: "movie", tmdbId: movie.tmdbId })
          })
        }
        for (const show of Option.getOrElse(series, () => [])) {
          const tmdbId = show.tmdbId ?? 0
          titles.push({
            kind: "series",
            tmdbId,
            title: show.title,
            addedAt: epochSeconds(show.added) ?? 0,
            key: keyOf({ kind: "series", tmdbId })
          })
        }
        // Neither answered though one is reached: the library is unknown, not empty.
        return { titles, answered: Option.isSome(movies) || Option.isSome(series) || unavailable.length === 0 }
      })

      const hiddenIds = Effect.map(
        Effect.mapError(documents.list(hiddenPrefix), toOffline),
        (hidden) => hidden.map((document) => hiddenIdOf(document.key))
      )

      const workedOut = yield* workedOutList<SuggestionsWorkedOut, HomeOffline, never>({
        everyMs: suggestionsWorkedOutEveryMs,
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            const home = yield* link.home
            if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
            if (!home.value.services.includes("seerr")) return { list: { items: [], status: "notConfigured" as const } }
            if (why === "pull") yield* reads.forget("seerr")
            const silent = (): SuggestionsWorkedOut => ({
              list: { ...(before?.value.list ?? { items: [] }), status: "unavailable" },
              silentSince: before?.value.silentSince ?? startedAt
            })
            const { answered, titles } = yield* library
            if (!answered) return silent()
            const recommended = yield* Effect.forEach(
              latestSources(titles),
              (source) =>
                Effect.map(seerr.recommendations(source.kind, source.tmdbId), (found) =>
                  Option.map(found, (recommendations) => ({ title: source.title, recommendations }))),
              { concurrency: 4 }
            )
            const answers = recommended.flatMap((found) =>
              Option.isSome(found) ? [found.value] : []
            )
            // Seerr gave nothing back for any title it was asked about: silent, the last ideas stay.
            if (answers.length === 0 && recommended.length > 0) return silent()
            const leftOut = new Set([...titles.map((title) => title.key), ...(yield* hiddenIds)])
            const checkedAt = Math.floor((yield* Clock.currentTimeMillis) / 1000)
            return { list: { items: pool(answers, leftOut), status: "ok" as const, checkedAt } }
          })
      })

      return {
        list: (asked) =>
          Effect.map(workedOut.latest(asked), ({ value }) =>
            asked?.since === true && value.silentSince !== undefined
              ? { ...value.list, unavailableSince: Math.floor(value.silentSince / 1000) }
              : value.list),

        check: workedOut.workOut("check").pipe(
          Effect.asVoid,
          Effect.catch((error) => Effect.logDebug(`suggestions not worked out: ${error.message}`))
        ),

        hide: (id) =>
          workedOut.changing(Effect.gen(function*() {
            if (!/^(movie|series):\d+$/.test(id)) return yield* Effect.fail(new HttpApiError.NotFound())
            const at = yield* Clock.currentTimeMillis
            yield* Effect.mapError(documents.put(hiddenKey(id), { at }), toOffline)
          }))
      }
    })
  )

  /** Worked out at once, then every 3 hours. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Suggestions), (suggestions) =>
      suggestions.check.pipe(
        Effect.catchCause((cause) => Effect.logError("suggestions not worked out", cause)),
        Effect.repeat(Schedule.spaced(suggestionsWorkedOutEveryMs)),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(Suggestions.layerWithoutLoop))
}
