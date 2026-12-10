import {
  HomeOffline,
  type SearchResult,
  type Suggestion,
  type Suggestions as SuggestionsList,
  type TitleKind
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeDocuments, HomeLink, offlineMessage, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { epochSeconds } from "../integrations/arr.ts"
import {
  playedRead,
  playedSeriesIds,
  seriesRead,
  usersRead,
  type Watched,
  watchedOf
} from "../integrations/jellyfin.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { genresNamed, Seerr } from "../integrations/seerr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"

/**
 * For you (GLOSSARY): ideas of titles to add, from TMDB's recommendations for what the home watched
 * last on Jellyfin and the last titles added to Radarr and Sonarr. Quai Home works them out every
 * hour, and after a title is added: each working out asks Seerr (TMDB) once per title it comes from.
 */
export const suggestionsWorkedOutEveryMs = 3600_000

/** How many of the titles watched last, and of the titles added last, the ideas come from. */
export const sourcesLimit = 15
/** How many ideas are kept: the app draws 20 of them each time it shows them. */
export const suggestionsLimit = 100
/** What a title watched that recommends an idea weighs, against one added: watching says more. */
export const watchedWeight = 2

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

/** An idea's id or an idea source's, as the app names them: `movie:438631`. */
export const isTitleKey = (id: string) => /^(movie|series):\d+$/.test(id)

/** The home documents of the idea sources set aside: `suggestions/set-aside/movie-550`, with its name. */
export const setAsidePrefix = "suggestions/set-aside/"
export const setAsideKey = (key: string) => `${setAsidePrefix}${key.replace(":", "-")}`

/** What a set-aside document holds: the title's name, to bring it back by, and when (epoch milliseconds). */
export const SetAsideDocument = Schema.Struct({ title: Schema.String, at: Schema.Finite })

/** The idea sources set aside, from their documents: the latest first; one that can't be read is skipped. */
export const setAsideOf = (
  documents: ReadonlyArray<{ readonly key: string; readonly value: unknown }>
): ReadonlyArray<IdeaSourceSetAside> =>
  documents.flatMap((document) =>
    Option.match(Schema.decodeUnknownOption(SetAsideDocument)(document.value), {
      onNone: () => [],
      onSome: ({ at, title }) => [{ id: document.key.slice(setAsidePrefix.length).replace("-", ":"), title, at }]
    })
  ).toSorted((left, right) => right.at - left.at)

/** An idea source the home set aside, and when. */
export interface IdeaSourceSetAside {
  readonly id: string
  readonly title: string
  readonly at: number
}

/** The ideas come from the latest titles added with a TMDB id (a series Sonarr knows by TVDB only can't). */
export const latestSources = (titles: ReadonlyArray<Source>): ReadonlyArray<Source> =>
  titles.filter((title) => title.tmdbId > 0).toSorted((left, right) => right.addedAt - left.addedAt).slice(
    0,
    sourcesLimit
  )

/** A title the ideas come from: watched on Jellyfin, or only added to the library. */
export interface IdeaSource {
  readonly kind: TitleKind
  readonly tmdbId: number
  readonly title: string
  readonly watched: boolean
}

/**
 * The titles the ideas come from: the ones watched last (by anyone of the home), then the ones
 * added last that aren't among them, none of those `setAside` (the next ones come instead). A title
 * watched is named as the library names it, when it has it (Jellyfin may name it in another language).
 */
export const sourcesOf = (
  watched: ReadonlyArray<Watched>,
  added: ReadonlyArray<Source>,
  setAside: ReadonlySet<string> = new Set()
): ReadonlyArray<IdeaSource> => {
  const named = new Map(added.map((title) => [keyOf(title), title.title]))
  const latest = new Map<string, Watched>()
  for (const title of watched) {
    const key = keyOf(title)
    if (setAside.has(key)) continue
    const known = latest.get(key)
    if (known === undefined || title.playedAt > known.playedAt) latest.set(key, title)
  }
  const fromWatched = [...latest.entries()]
    .sort(([, left], [, right]) => right.playedAt - left.playedAt)
    .slice(0, sourcesLimit)
    .map(([key, title]) => ({
      kind: title.kind,
      tmdbId: title.tmdbId,
      title: named.get(key) ?? title.title,
      watched: true
    }))
  const taken = new Set([...fromWatched.map(keyOf), ...setAside])
  const fromAdded = latestSources(added.filter((title) => !taken.has(keyOf(title))))
    .map((title) => ({ kind: title.kind, tmdbId: title.tmdbId, title: title.title, watched: false }))
  return [...fromWatched, ...fromAdded]
}

/** A source that recommends titles: its key (`id`) when it can be set aside, whether it was watched. */
interface Recommending {
  readonly id?: string
  readonly title: string
  readonly watched?: boolean
  readonly recommendations: ReadonlyArray<SearchResult>
}

/** An idea as it is pooled: the titles recommending it, by name and by key, and when it was first met. */
interface Pooled {
  readonly title: SearchResult
  readonly because: Array<string>
  readonly watched: Array<string>
  readonly sources: Array<{ id: string; title: string }>
  readonly order: number
}

/** Names `source` among the titles recommending `idea`, once: as watched or added, and by its key. */
const recommendedBy = (idea: Pooled, source: Recommending) => {
  const named = source.watched === true ? idea.watched : idea.because
  if (!named.includes(source.title)) named.push(source.title)
  if (source.id !== undefined && !idea.sources.some((known) => known.id === source.id)) {
    idea.sources.push({ id: source.id, title: source.title })
  }
}

/**
 * The ideas from each source's recommendations: each title once, with the sources recommending it
 * in their order (watched, the latest watched first; added, the latest added first), and their keys
 * (`id`, to set one aside). Only titles free to request, none of `leftOut` (the library's, the ones
 * watched, the hidden ones). The heaviest first (`watchedWeight` for each title watched, 1 for each
 * added), then the best rated, then the first met. `genresOf` names an idea's genres from its key.
 */
export const pool = (
  sources: ReadonlyArray<Recommending>,
  leftOut: ReadonlySet<string>,
  genresOf: (key: string) => ReadonlyArray<string> = () => []
): ReadonlyArray<Suggestion> => {
  const ideas = new Map<string, Pooled>()
  for (const source of sources) {
    for (const title of source.recommendations) {
      const key = keyOf(title)
      if (title.state !== "requestable" || leftOut.has(key)) continue
      const idea = ideas.get(key) ?? { title, because: [], watched: [], sources: [], order: ideas.size }
      recommendedBy(idea, source)
      ideas.set(key, idea)
    }
  }
  const weight = (idea: { because: Array<string>; watched: Array<string> }) =>
    watchedWeight * idea.watched.length + idea.because.length
  return [...ideas.values()]
    .sort((left, right) =>
      weight(right) - weight(left) ||
      (right.title.rating ?? 0) - (left.title.rating ?? 0) ||
      left.order - right.order
    )
    .slice(0, suggestionsLimit)
    .map(({ because, sources, title, watched }) => {
      const genres = genresOf(keyOf(title))
      return {
        title,
        because,
        ...(watched.length === 0 ? {} : { watched }),
        ...(sources.length === 0 ? {} : { sources }),
        ...(genres.length === 0 ? {} : { genres })
      }
    })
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
  /** No idea comes from this title (`movie:550`, one of the ideas' sources) any more, for the whole home. */
  readonly setAside: (id: string) => Effect.Effect<void, HomeOffline | HttpApiError.NotFound>
  /** Ideas come from a title set aside again; NotFound when it isn't set aside. */
  readonly bringBack: (id: string) => Effect.Effect<void, HomeOffline | HttpApiError.NotFound>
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

      /**
       * What the home watched on Jellyfin, every user of it: nothing when Jellyfin isn't reached or
       * doesn't answer (the ideas come from the titles added alone, then).
       */
      const watchedOnJellyfin = (services: ReadonlyArray<string>) =>
        Effect.gen(function*() {
          if (!services.includes("jellyfin")) return []
          const users = Option.getOrElse(yield* reads.read(usersRead), () => [])
          const perUser = yield* Effect.forEach(
            users.filter((user) => user.Policy?.IsDisabled !== true),
            (user) =>
              Effect.gen(function*() {
                const { values: { episodes, movies } } = yield* reads.all({
                  movies: playedRead(user.Id, "Movie"),
                  episodes: playedRead(user.Id, "Episode")
                })
                const played = Option.getOrElse(episodes, () => ({ Items: [] }))
                const ids = playedSeriesIds(played)
                const series = ids.length === 0 ? Option.none() : yield* reads.read(seriesRead(user.Id, ids))
                return watchedOf({
                  movies: Option.getOrElse(movies, () => ({ Items: [] })),
                  episodes: played,
                  series: Option.getOrElse(series, () => ({ Items: [] }))
                })
              }),
            { concurrency: 2 }
          )
          return perUser.flat()
        })

      const hiddenIds = Effect.map(
        Effect.mapError(documents.list(hiddenPrefix), toOffline),
        (hidden) => hidden.map((document) => hiddenIdOf(document.key))
      )
      const setAside = Effect.map(Effect.mapError(documents.list(setAsidePrefix), toOffline), setAsideOf)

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
            const watched: ReadonlyArray<Watched> = yield* watchedOnJellyfin(home.value.services)
            const aside = new Set((yield* setAside).map((source) => source.id))
            const recommended = yield* Effect.forEach(
              sourcesOf(watched, titles, aside),
              (source) =>
                Effect.map(seerr.recommendations(source.kind, source.tmdbId), (found) =>
                  Option.map(found, (recommendations) => ({
                    id: keyOf(source),
                    title: source.title,
                    watched: source.watched,
                    recommendations: recommendations.map((recommended) =>
                      recommended.title
                    ),
                    recommended: recommendations
                  }))),
              { concurrency: 4 }
            )
            const answers = recommended.flatMap((found) => Option.isSome(found) ? [found.value] : [])
            // Seerr gave nothing back for any title it was asked about: silent, the last ideas stay.
            if (answers.length === 0 && recommended.length > 0) return silent()
            const leftOut = new Set([
              ...titles.map((title) => title.key),
              ...watched.map(keyOf),
              ...(yield* hiddenIds)
            ])
            // Seerr not naming the genres leaves the ideas without theirs: they are ideas all the same.
            const names = yield* Effect.all({ movie: seerr.genres("movie"), series: seerr.genres("series") }, {
              concurrency: 2
            })
            const genres = new Map(
              answers.flatMap((answer) => answer.recommended).map((
                { genreIds, title }
              ) => [keyOf(title), genresNamed(genreIds, names[title.kind])])
            )
            const checkedAt = Math.floor((yield* Clock.currentTimeMillis) / 1000)
            return {
              list: {
                items: pool(answers, leftOut, (key) => genres.get(key) ?? []),
                status: "ok" as const,
                checkedAt
              }
            }
          })
      })

      return {
        list: (asked) =>
          Effect.gen(function*() {
            const { value } = yield* workedOut.latest(asked)
            // Read anew each time, not with the ideas: what was just set aside shows at once.
            const aside = (yield* setAside).map(({ id, title }) => ({ id, title }))
            return {
              ...value.list,
              ...(asked?.since === true && value.silentSince !== undefined
                ? { unavailableSince: Math.floor(value.silentSince / 1000) }
                : {}),
              ...(aside.length === 0 ? {} : { setAside: aside })
            }
          }),

        check: workedOut.workOut("check").pipe(
          Effect.asVoid,
          Effect.catch((error) => Effect.logDebug(`suggestions not worked out: ${error.message}`))
        ),

        hide: (id) =>
          workedOut.changing(Effect.gen(function*() {
            if (!isTitleKey(id)) return yield* Effect.fail(new HttpApiError.NotFound())
            const at = yield* Clock.currentTimeMillis
            yield* Effect.mapError(documents.put(hiddenKey(id), { at }), toOffline)
          })),

        // Named as the ideas name it: only a source of the ideas kept can be set aside.
        setAside: (id) =>
          Effect.gen(function*() {
            if (!isTitleKey(id)) return yield* Effect.fail(new HttpApiError.NotFound())
            const { value } = yield* workedOut.latest()
            const source = value.list.items.flatMap((idea) => idea.sources ?? []).find((known) => known.id === id)
            if (source === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
            const at = yield* Clock.currentTimeMillis
            yield* workedOut.changing(
              Effect.mapError(documents.put(setAsideKey(id), { title: source.title, at }), toOffline)
            )
          }),

        bringBack: (id) =>
          Effect.gen(function*() {
            if (!isTitleKey(id)) return yield* Effect.fail(new HttpApiError.NotFound())
            const known = yield* Effect.mapError(documents.get(setAsideKey(id)), toOffline)
            if (Option.isNone(known)) return yield* Effect.fail(new HttpApiError.NotFound())
            yield* workedOut.changing(Effect.mapError(documents.delete(setAsideKey(id)), toOffline))
          })
      }
    })
  )

  /** Worked out at once, then every hour. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Suggestions), (suggestions) =>
      suggestions.check.pipe(
        Effect.catchCause((cause) => Effect.logError("suggestions not worked out", cause)),
        Effect.repeat(Schedule.spaced(suggestionsWorkedOutEveryMs)),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(Suggestions.layerWithoutLoop))
}
