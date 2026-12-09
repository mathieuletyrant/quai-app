import {
  type DeviceId,
  type Flow,
  HomeOffline,
  type Library as LibraryList,
  LibraryFailed,
  type LibraryItem,
  NothingToSearch,
  type TitleDetail
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { Activities } from "../flows/Activities.ts"
import type { Activity } from "../flows/Engine.ts"
import { movieKey, seriesKey } from "../flows/Events.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { isOwnedBy, runningFlow } from "../flows/Owned.ts"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { libraryMovie, movieFilesRead, radarrMoviesRead } from "../integrations/radarr.ts"
import { episodeFilesRead, episodesRead, librarySeries, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { readMediaDisks } from "../storage/MediaDisks.ts"
import * as LibraryId from "./LibraryId.ts"
import { episodesToSearch, movieDetail, movieSearchable, seriesDetail } from "./TitleDetail.ts"

type TitleError = HomeOffline | LibraryFailed | HttpApiError.NotFound

const serviceName = { radarr: "Radarr", sonarr: "Sonarr" } as const

/**
 * A torrent of this title is being downloaded: one of this iPhone's activities sits on the step a
 * grab enters (another iPhone's flows may follow it differently).
 */
export const downloadsOf = (running: ReadonlyArray<Activity>, flows: ReadonlyArray<Flow>, deviceId: DeviceId) => {
  const progress = new Map<string, number | undefined>()
  for (const activity of running) {
    if (!isOwnedBy(activity.flowId, deviceId)) continue
    const flow = runningFlow(flows, activity.flowId)
    if (flow?.steps[activity.stepIndex]?.on !== "media.grabbed") continue
    // Series activities are one per torrent (`series:tvdb:1:dl:<hash>`): the series is the prefix.
    const subject = activity.subjectKey.split(":dl:")[0]!
    const known = progress.get(subject)
    progress.set(subject, known ?? activity.values.progress)
  }
  return progress
}

const downloading = (item: LibraryItem, progress: number | undefined): LibraryItem => ({
  ...item,
  status: "downloading",
  ...(progress === undefined ? {} : { progress })
})

const newestFirst = (left: LibraryItem, right: LibraryItem) =>
  (right.addedAt ?? 0) - (left.addedAt ?? 0) || left.title.localeCompare(right.title)

/**
 * The home's movies and series, read through Quai Home when the app asks (nothing is kept): one
 * call to Radarr, one to Sonarr, and the media disks (the fullest is the Home's storage tile). A service that doesn't answer is listed as
 * unavailable, the others still show. What downloads now comes from the running activities.
 */
export class Library extends Context.Service<Library, {
  /** As one iPhone sees it: what downloads follows its flows. */
  readonly list: (deviceId: DeviceId) => Effect.Effect<LibraryList, HomeOffline>
  /** A title's page: a movie's file, a series' seasons. Not found: no such title in Radarr or Sonarr. */
  readonly title: (libraryId: LibraryId.LibraryId) => Effect.Effect<TitleDetail, TitleError>
  /**
   * Has Radarr or Sonarr search the indexers now for what a title, or one season, misses: a movie
   * without its file, or the series' monitored aired episodes without theirs. Never what is on disk.
   */
  readonly search: (libraryId: LibraryId.LibraryId) => Effect.Effect<void, TitleError | NothingToSearch>
}>()("quai/Library") {
  static readonly layer = Layer.effect(
    Library,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const activities = yield* Activities
      const flowStore = yield* FlowStore
      const journal = yield* Journal

      const list = (deviceId: DeviceId) =>
        Effect.gen(function*() {
          const home = yield* link.home
          if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
          const [{ values, unavailable }, media] = yield* Effect.all([
            reads.all({ movies: radarrMoviesRead, series: sonarrSeriesRead }),
            readMediaDisks(reads, home.value)
          ], { concurrency: "unbounded" })
          const { movies, series } = values

          const webUrls = yield* reads.webUrls
          const flows = yield* flowStore.all
          const running = [...(yield* activities.snapshot).activities.values()].filter((activity) =>
            activity.endedAt === null
          )
          const progress = downloadsOf(running, flows, deviceId)
          const withDownload = (key: string, item: LibraryItem) =>
            progress.has(key) ? downloading(item, progress.get(key)) : item

          const items = [
            ...Option.getOrElse(movies, () => []).map((movie) =>
              withDownload(movieKey(movie.tmdbId), libraryMovie(movie, webUrls.radarr))
            ),
            ...Option.getOrElse(series, () => []).map((show) =>
              withDownload(seriesKey(show.tvdbId), librarySeries(show, webUrls.sonarr))
            )
          ].sort(newestFirst)
          const fullest = media.disks[0]
          const disk = fullest === undefined
            ? undefined
            : { freeBytes: fullest.freeBytes, totalBytes: fullest.totalBytes }
          return { items, ...(disk === undefined ? {} : { disk }), unavailable }
        })

      /** A read that must answer: Radarr or Sonarr silent is said in words. */
      const required = <A>(read: Read<A> & { readonly service: "radarr" | "sonarr" }) =>
        Effect.flatMap(
          reads.read(read),
          Option.match({
            onNone: () => Effect.fail(new LibraryFailed({ message: `${serviceName[read.service]} didn't answer` })),
            onSome: Effect.succeed
          })
        )

      const found = <A>(value: A | undefined) =>
        value === undefined ? Effect.fail(new HttpApiError.NotFound()) : Effect.succeed(value)

      const movieOf = (id: number) =>
        Effect.flatMap(required(radarrMoviesRead), (movies) => found(movies.find((movie) => movie.id === id)))

      const seriesOf = (id: number) =>
        Effect.flatMap(required(sonarrSeriesRead), (series) => found(series.find((show) => show.id === id)))

      const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1000))

      const title = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined || parsed.season !== undefined) return yield* new HttpApiError.NotFound()
          if (parsed.kind === "movie") {
            const movie = yield* movieOf(parsed.id)
            const files = movie.hasFile === true ? yield* required(movieFilesRead(movie.id)) : []
            return movieDetail(movie, files)
          }
          const [series, episodes, files] = yield* Effect.all([
            seriesOf(parsed.id),
            required(episodesRead(parsed.id)),
            required(episodeFilesRead(parsed.id))
          ], { concurrency: "unbounded" })
          return seriesDetail(series, episodes, files, yield* nowSeconds)
        })

      const searchCommand = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined) return yield* new HttpApiError.NotFound()
          if (parsed.kind === "movie") {
            const movie = yield* movieOf(parsed.id)
            if (!movieSearchable(movie)) {
              return yield* new NothingToSearch({
                message: movie.hasFile === true ? "It's already on disk" : "Radarr isn't looking for it"
              })
            }
            return {
              service: "radarr" as const,
              title: movie.title,
              text: `Searched for: ${movie.title}`,
              body: { name: "MoviesSearch", movieIds: [movie.id] }
            }
          }
          const [series, episodes] = yield* Effect.all([seriesOf(parsed.id), required(episodesRead(parsed.id))], {
            concurrency: "unbounded"
          })
          // Only the episodes missing: a season or series search would look for upgrades too.
          const missing = episodesToSearch(series, episodes, parsed.season, yield* nowSeconds)
          if (missing.length === 0) {
            return yield* new NothingToSearch({ message: "No aired episode Sonarr monitors is missing" })
          }
          const count = missing.length === 1 ? "1 episode" : `${missing.length} episodes`
          return {
            service: "sonarr" as const,
            title: series.title,
            text: `Searched for ${count}: ${series.title}`,
            body: { name: "EpisodeSearch", episodeIds: missing.map((episode) => episode.id) }
          }
        })

      const search = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const { body, service, text, title } = yield* searchCommand(libraryId)
          yield* journal.outcome(
            { level: "info", source: service, kind: "library.search", text, title },
            reads.write(
              { service, method: "POST", path: "/api/v3/command", body },
              (message) => new LibraryFailed({ message })
            )
          )
        })

      return { list, title, search }
    })
  )
}
