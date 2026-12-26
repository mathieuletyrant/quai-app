import {
  type HomeOffline,
  LibraryFailed,
  NothingToSearch,
  say,
  sayCount,
  type TitleSubtitles as Shown
} from "@quai/api"
import { Context, Effect, Layer } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads } from "../home/HomeReads.ts"
import { type ArrFile, fileLanguages } from "../integrations/arr.ts"
import {
  bazarrEpisodesRead,
  type BazarrFile,
  bazarrMovieRead,
  languageOf,
  searchSubtitlesCall,
  type SubtitlesTarget
} from "../integrations/bazarr.ts"
import { movieFilesRead } from "../integrations/radarr.ts"
import { episodeFilesRead, episodesRead, type SonarrEpisode } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import * as LibraryId from "./LibraryId.ts"
import { inEvery } from "./TitleDetail.ts"
import { type TitleError, TitleReads, wholeTitle } from "./TitleReads.ts"

/** Subtitles Bazarr says a file misses, in its own code: what it is asked to look for. */
interface Wanted {
  readonly code2: string
  readonly forced: boolean
  readonly hi: boolean
}

/** A file on disk, a movie's or an episode's, and its subtitles. */
export interface FileSubtitles {
  readonly target: SubtitlesTarget
  /** An episode's number in its season. */
  readonly episode?: number
  /** The languages it has subtitles in, inside it (Radarr's or Sonarr's word) or beside it (Bazarr's). */
  readonly languages: ReadonlyArray<string>
  /** Those of them it has subtitles for the hearing impaired in: Bazarr's word alone, Radarr and Sonarr don't say. */
  readonly hearingImpaired: ReadonlyArray<string>
  readonly missing: ReadonlyArray<Wanted>
}

/** What Search subtitles takes: a movie, or a season, and its files on disk. */
export interface SubtitlesOf {
  readonly id: LibraryId.LibraryId
  readonly files: ReadonlyArray<FileSubtitles>
}

/**
 * The languages a file has subtitles in. Forced ones don't count: they only cover what is said in
 * another language than the film's.
 */
const languagesOf = (file: ArrFile | undefined, beside: BazarrFile | undefined) => [
  ...new Set([
    ...fileLanguages(file?.mediaInfo?.subtitles),
    ...(beside?.subtitles ?? []).flatMap(({ code2, forced }) =>
      typeof code2 === "string" && forced !== true ? [languageOf(code2)] : []
    )
  ])
]

const missingOf = (beside: BazarrFile | undefined): ReadonlyArray<Wanted> =>
  (beside?.missing_subtitles ?? []).flatMap(({ code2, forced, hi }) =>
    typeof code2 === "string" ? [{ code2, forced: forced === true, hi: hi === true }] : []
  )

const hearingImpairedOf = (beside: BazarrFile | undefined) => [
  ...new Set(
    (beside?.subtitles ?? []).flatMap(({ code2, forced, hi }) =>
      typeof code2 === "string" && forced !== true && hi === true ? [languageOf(code2)] : []
    )
  )
]

/** What Bazarr says of a file's subtitles: those it has, those it misses. */
const subtitlesOf = (file: ArrFile | undefined, beside: BazarrFile | undefined) => ({
  languages: languagesOf(file, beside),
  hearingImpaired: hearingImpairedOf(beside),
  missing: missingOf(beside)
})

export const movieSubtitles = (
  radarrId: number,
  files: ReadonlyArray<ArrFile>,
  said: BazarrFile | undefined
): ReadonlyArray<SubtitlesOf> =>
  files[0] === undefined
    ? []
    : [{
      id: LibraryId.movie(radarrId),
      files: [{ target: { radarrId }, ...subtitlesOf(files[0], said) }]
    }]

/** The seasons with an episode on disk; an episode Sonarr has no file for misses nothing, whatever Bazarr still says. */
export const seriesSubtitles = (
  sonarrId: number,
  episodes: ReadonlyArray<SonarrEpisode>,
  files: ReadonlyArray<ArrFile>,
  said: ReadonlyMap<number, BazarrFile>
): ReadonlyArray<SubtitlesOf> => {
  const filesById = new Map(files.map((file) => [file.id, file]))
  const seasons = new Map<number, Array<FileSubtitles & { readonly episode: number }>>()
  for (const episode of episodes) {
    if (episode.hasFile !== true) continue
    const season = seasons.get(episode.seasonNumber) ?? []
    seasons.set(episode.seasonNumber, season)
    const beside = said.get(episode.id)
    season.push({
      target: { sonarrId, episodeId: episode.id },
      episode: episode.episodeNumber,
      ...subtitlesOf(filesById.get(episode.episodeFileId ?? 0), beside)
    })
  }
  return [...seasons].map(([number, season]) => ({
    id: LibraryId.season(sonarrId, number),
    files: season.sort((left, right) => left.episode - right.episode)
  }))
}

/** A movie's or a season's subtitles as the app shows them: each language missing once, with its episodes. */
export const shown = ({ files, id }: SubtitlesOf): Shown["items"][number] => {
  const missing = new Map<string, { readonly wanted: Wanted; readonly episodes: Array<number> }>()
  for (const file of files) {
    for (const wanted of file.missing) {
      const key = `${wanted.code2}:${wanted.forced}:${wanted.hi}`
      const known = missing.get(key) ?? { wanted, episodes: [] }
      missing.set(key, known)
      if (file.episode !== undefined) known.episodes.push(file.episode)
    }
  }
  return {
    id,
    languages: inEvery(files.map((file) => file.languages)),
    hearingImpaired: inEvery(files.map((file) => file.hearingImpaired)),
    episodes: files.flatMap(({ episode, hearingImpaired, languages }) =>
      episode === undefined ? [] : [{ episode, languages, hearingImpaired }]
    ),
    missing: [...missing.values()].map(({ episodes, wanted }) => ({
      language: languageOf(wanted.code2),
      forced: wanted.forced,
      hearingImpaired: wanted.hi,
      episodes
    }))
  }
}

/** How many searches Bazarr is asked to queue at once: a whole season in several languages is dozens. */
const searchesAtOnce = 4

/** A title's subtitles (GLOSSARY), in a home with Bazarr; not found without it. */
export class TitleSubtitles extends Context.Service<TitleSubtitles, {
  readonly read: (libraryId: LibraryId.LibraryId) => Effect.Effect<Shown, TitleError>
  /**
   * Search subtitles: has Bazarr look for what a movie, or one season, misses. A whole series isn't
   * found: the app asks season by season.
   */
  readonly search: (libraryId: LibraryId.LibraryId) => Effect.Effect<void, TitleError | NothingToSearch>
}>()("quai/TitleSubtitles") {
  static readonly layer = Layer.effect(
    TitleSubtitles,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const journal = yield* Journal
      const { movieOf, required, seriesOf } = yield* TitleReads

      const ofMovie = (id: number) =>
        Effect.gen(function*() {
          const movie = yield* movieOf(id)
          if (movie.hasFile !== true) return { title: movie.title, parts: [] }
          const [files, said] = yield* Effect.all([required(movieFilesRead(id)), required(bazarrMovieRead(id))], {
            concurrency: "unbounded"
          })
          const beside = said.data.find((row) => row.radarrId === id)
          return { title: movie.title, parts: movieSubtitles(id, files, beside) }
        })

      const ofSeries = (id: number) =>
        Effect.gen(function*() {
          const [series, episodes, files, said] = yield* Effect.all([
            seriesOf(id),
            required(episodesRead(id)),
            required(episodeFilesRead(id)),
            required(bazarrEpisodesRead(id))
          ], { concurrency: "unbounded" })
          const beside = new Map(said.data.map((row) => [row.sonarrEpisodeId, row]))
          return { title: series.title, parts: seriesSubtitles(id, episodes, files, beside) }
        })

      const ofTitle = (
        libraryId: LibraryId.LibraryId
      ): Effect.Effect<{ readonly title: string; readonly parts: ReadonlyArray<SubtitlesOf> }, TitleError> =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          if (!(yield* reads.services).includes("bazarr")) return yield* new HttpApiError.NotFound()
          return yield* (parsed.kind === "movie" ? ofMovie(parsed.id) : ofSeries(parsed.id))
        })

      const read = (libraryId: LibraryId.LibraryId) =>
        Effect.map(ofTitle(libraryId), ({ parts }) => ({ items: parts.map(shown) }))

      const search = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined || (parsed.kind === "series" && parsed.season === undefined)) {
            return yield* new HttpApiError.NotFound()
          }
          const { parts, title } = yield* ofTitle(LibraryId.titleOf(libraryId))
          const missing = (parts.find((part) => part.id === libraryId)?.files ?? []).filter((file) =>
            file.missing.length > 0
          )
          if (missing.length === 0) {
            return yield* new NothingToSearch({
              message: say("titleSubtitles.noneMissing")
            })
          }
          const text = parsed.kind === "movie"
            ? say("titleSubtitles.searched", { title })
            : sayCount("titleSubtitles.searchedEpisodes", missing.length, { title })
          yield* journal.outcome(
            { level: "info", source: "bazarr", kind: "library.searchSubtitles", text, title },
            Effect.forEach(
              missing.flatMap((file) => file.missing.map((wanted) => searchSubtitlesCall(file.target, wanted))),
              (call): Effect.Effect<string, HomeOffline | LibraryFailed> =>
                reads.write(call, (message) => new LibraryFailed({ message })),
              { concurrency: searchesAtOnce, discard: true }
            )
          )
        })

      return { read, search }
    })
  ).pipe(Layer.provide(TitleReads.layer))
}
