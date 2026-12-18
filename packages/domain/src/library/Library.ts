import {
  type AddTitle,
  type DeviceId,
  type Flow,
  type GrabRelease,
  HomeOffline,
  type Library as LibraryList,
  LibraryFailed,
  type LibraryItem,
  NothingToSearch,
  type Releases,
  type TitleAdded,
  type TitleDetail,
  type TitleTorrents
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { Fixes } from "../fixes/Fixes.ts"
import * as FixId from "../fixes/FixId.ts"
import { Activities } from "../flows/Activities.ts"
import type { Activity } from "../flows/Engine.ts"
import { movieKey, seriesKey } from "../flows/Events.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { isOwnedBy, runningFlow } from "../flows/Owned.ts"
import { HomeChanges } from "../home/HomeChanges.ts"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { readJson } from "../integrations/Integration.ts"
import { libraryMovie, movieFilesRead, radarrMoviesRead } from "../integrations/radarr.ts"
import { Seerr } from "../integrations/seerr.ts"
import {
  episodeFilesRead,
  episodeLabel,
  episodesRead,
  librarySeries,
  sonarrSeriesRead
} from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { grabRelease, searchReleases } from "../releases/InteractiveSearch.ts"
import { readMediaDisks } from "../storage/MediaDisks.ts"
import {
  Added,
  addedText,
  type AddPlan,
  addPlan,
  looked,
  Lookup,
  misasked,
  movieLookupPath,
  SeriesLookup,
  seriesLookupPath
} from "./AddTitle.ts"
import * as LibraryId from "./LibraryId.ts"
import { episodesToSearch, movieDetail, movieSearchable, seriesDetail } from "./TitleDetail.ts"
import { serviceName, type TitleError, TitleReads, wholeTitle } from "./TitleReads.ts"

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
  /** The title's torrents (GLOSSARY), read in every download client reached. Not found: as `title`. */
  readonly torrents: (libraryId: LibraryId.LibraryId) => Effect.Effect<TitleTorrents, TitleError>
  /**
   * Has Radarr or Sonarr search the indexers now for what a title, a season or an episode misses: a movie
   * without its file, or the series' monitored aired episodes without theirs. Never what is on disk.
   */
  readonly search: (libraryId: LibraryId.LibraryId) => Effect.Effect<void, TitleError | NothingToSearch>
  /**
   * An interactive search (GLOSSARY) for what a movie, a season or an episode misses: the releases
   * the indexers have. A whole series isn't found.
   */
  readonly releases: (libraryId: LibraryId.LibraryId) => Effect.Effect<Releases, TitleError | NothingToSearch>
  /** Grabs the release picked there, while what it is for still misses its file. */
  readonly grab: (
    libraryId: LibraryId.LibraryId,
    release: GrabRelease
  ) => Effect.Effect<void, TitleError | NothingToSearch>
  /**
   * Add: a title found in Seerr put in Radarr or Sonarr without downloading anything now, as Seerr
   * would add it (`AddTitle.ts`). Added for later, its Not monitored fix is let go at once. Not
   * found: no Seerr, no Radarr or Sonarr for its kind, or a title TMDB doesn't know.
   */
  readonly add: (
    device: { readonly name: string },
    title: AddTitle
  ) => Effect.Effect<TitleAdded, TitleError>
  /**
   * Monitor, from a title's page: a not monitored movie, or every season of a series with aired
   * episodes missing, monitored and searched for: the To fix list's Monitor, on its fix.
   */
  readonly monitor: (libraryId: LibraryId.LibraryId) => Effect.Effect<void, TitleError | NothingToSearch>
}>()("quai/Library") {
  static readonly layer = Layer.effect(
    Library,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const activities = yield* Activities
      const flowStore = yield* FlowStore
      const journal = yield* Journal
      const seerr = yield* Seerr
      const fixes = yield* Fixes
      const titles = yield* TitleReads
      const changes = yield* HomeChanges
      const { movieOf, required, seriesOf } = titles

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

      const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1000))

      const title = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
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

      const torrents = (libraryId: LibraryId.LibraryId) =>
        Effect.map(titles.seeded(libraryId), ({ torrents, unavailable }) => ({ torrents, unavailable }))

      /** What a movie, a series, a season or an episode misses, for the searches: refused when nothing. */
      const missedBy = (libraryId: LibraryId.LibraryId) =>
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
            return { kind: "movie" as const, service: "radarr" as const, movie }
          }
          const [series, episodes] = yield* Effect.all([seriesOf(parsed.id), required(episodesRead(parsed.id))], {
            concurrency: "unbounded"
          })
          const now = yield* nowSeconds
          const missing = episodesToSearch(series, episodes, parsed, now)
          if (missing.length === 0) {
            return yield* new NothingToSearch({ message: "No aired episode Sonarr monitors is missing" })
          }
          return {
            kind: "series" as const,
            service: "sonarr" as const,
            series,
            season: parsed.season,
            episodes,
            missing
          }
        })

      const searchCommand = (libraryId: LibraryId.LibraryId) =>
        Effect.map(missedBy(libraryId), (missed) => {
          if (missed.kind === "movie") {
            const { movie, service } = missed
            return {
              service,
              title: movie.title,
              text: `Searched for: ${movie.title}`,
              body: { name: "MoviesSearch", movieIds: [movie.id] }
            }
          }
          const { missing, series, service } = missed
          const count = missing.length === 1 ? "1 episode" : `${missing.length} episodes`
          return {
            service,
            title: series.title,
            text: `Searched for ${count}: ${series.title}`,
            // Only the episodes missing: a season or series search would look for upgrades too.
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

      const failed = (message: string) => new LibraryFailed({ message })

      /** What an interactive search for this id looks for. A whole series isn't found: the app asks season by season. */
      const wantedBy = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const missed = yield* missedBy(libraryId)
          if (missed.kind === "movie") {
            const { movie, service } = missed
            return { service, title: movie.title, wanted: { kind: "movie" as const, movieId: movie.id } }
          }
          const { episodes, missing, season, series, service } = missed
          if (season === undefined) return yield* new HttpApiError.NotFound()
          // The whole season's, when one episode alone is asked for: a release may bring several.
          const missingInSeason = episodesToSearch(series, episodes, { season }, yield* nowSeconds)
          return {
            service,
            title: episodeLabel(series.title, missing),
            wanted: {
              kind: "series" as const,
              seriesId: series.id,
              seasonNumber: season,
              episodeIds: missing.map((episode) => episode.id),
              missingIds: missingInSeason.map((episode) => episode.id)
            }
          }
        })

      const searcher = { reads, failed }

      const releases = (libraryId: LibraryId.LibraryId) =>
        Effect.flatMap(wantedBy(libraryId), ({ wanted }) => searchReleases(searcher, wanted))

      const grab = (libraryId: LibraryId.LibraryId, release: GrabRelease) =>
        Effect.flatMap(wantedBy(libraryId), ({ service, title, wanted }) =>
          journal.outcome(
            { level: "info", source: service, kind: "library.grab", text: `Grabbed a release: ${title}`, title },
            grabRelease(searcher, wanted, release)
          ))

      /** What Seerr answered: None is said in words, `missing` (a title or a server it hasn't) too. */
      const fromSeerr = <A, M extends string>(
        answer: Option.Option<A>,
        missing: M,
        refused: () => TitleError
      ): Effect.Effect<Exclude<A, M>, TitleError> =>
        Option.match(answer, {
          onNone: () => Effect.fail(failed("Seerr didn't answer")),
          onSome: (value) =>
            (value as unknown) === missing ? Effect.fail(refused()) : Effect.succeed(value as Exclude<A, M>)
        })

      /** A lookup's answer: Radarr or Sonarr silent said in words, an unknown title not found. */
      const fromLookup = (answer: Option.Option<Lookup | "unknown">, service: "Radarr" | "Sonarr") =>
        Option.match(answer, {
          onNone: () => Effect.fail(failed(`${service} didn't answer`)),
          onSome: (value) => value === "unknown" ? Effect.fail(new HttpApiError.NotFound()) : Effect.succeed(value)
        })

      /** Radarr's or Sonarr's lookup of the title: what it adds, whole. */
      const lookup = ({ kind, tmdbId }: AddTitle) =>
        Effect.gen(function*() {
          if (kind === "movie") {
            const movie = yield* reads.read<Lookup | "unknown">({
              service: "radarr",
              path: movieLookupPath(tmdbId),
              schema: Lookup,
              notFound: "unknown" as const
            })
            return yield* fromLookup(movie, "Radarr")
          }
          const tvdbId = yield* fromSeerr(yield* seerr.tvdbId(tmdbId), "unknown", () => new HttpApiError.NotFound())
          const series = yield* reads.read({ service: "sonarr", path: seriesLookupPath(tvdbId), schema: SeriesLookup })
          return yield* fromLookup(Option.map(series, (found) => found[0] ?? "unknown"), "Sonarr")
        })

      /** The title's library id. */
      const libraryIdOf = (request: AddTitle, id: number) =>
        request.kind === "movie" ? LibraryId.movie(id) : LibraryId.series(id)

      /** Runs what adding the title takes, in the journal; Radarr's or Sonarr's id of it. */
      const run = (
        plan: AddPlan,
        source: "radarr" | "sonarr",
        entry: { readonly title: string; readonly text: string }
      ) =>
        Effect.gen(function*() {
          const logged = <A, E>(effect: Effect.Effect<A, E>) =>
            journal.outcome({ level: "info", source, kind: "library.add", ...entry }, effect)
          switch (plan._tag) {
            case "Refused":
              return yield* failed(plan.message)
            case "Change":
              yield* logged(Effect.forEach(plan.calls, (call) => reads.write(call, failed), { discard: true }))
              return plan.id
            case "Post": {
              const added = readJson(Added, yield* logged(reads.write(plan.call, failed)))
              if (Option.isNone(added)) {
                return yield* failed(`${serviceName[source]} answered something Quai can't read`)
              }
              return added.value.id
            }
          }
        })

      const add = (device: { readonly name: string }, request: AddTitle) =>
        Effect.gen(function*() {
          const service = request.kind === "movie" ? "radarr" as const : "sonarr" as const
          const reached = yield* reads.services
          if (!reached.includes("seerr") || !reached.includes(service)) return yield* new HttpApiError.NotFound()
          const wrong = misasked(request)
          if (wrong !== undefined) return yield* failed(wrong)
          const defaults = yield* fromSeerr(
            yield* seerr.arrDefaults(service),
            "none",
            () => failed(`Seerr has no ${serviceName[service]} server to add it to`)
          )
          const found = yield* lookup(request)
          const { id: held, title = `TMDB ${request.tmdbId}` } = looked(found)
          const plan = addPlan(found, defaults, request)
          const id = yield* run(plan, service, {
            title,
            text: addedText(request, title, device.name, held !== undefined)
          })
          if (request.mode === "later") {
            // Not monitored on purpose: its fix is let go before the To fix list ever shows it.
            yield* fixes.letGoAhead(
              request.kind === "movie" ? FixId.notMonitoredMovie(id) : FixId.notMonitoredSeries(id)
            )
          }
          return { id: libraryIdOf(request, id) }
        })

      const monitor = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          const fixId = parsed.kind === "movie"
            ? FixId.notMonitoredMovie(parsed.id)
            : FixId.notMonitoredSeries(parsed.id)
          const entry = (yield* fixes.workedOut()).detected.find((detected) => detected.fix.id === fixId)
          if (entry === undefined) {
            // No Not monitored fix: the title is monitored, on disk, or misses nothing aired.
            if (parsed.kind === "movie") yield* movieOf(parsed.id)
            else yield* seriesOf(parsed.id)
            return yield* new NothingToSearch({ message: "Nothing to monitor: it's monitored, or misses nothing" })
          }
          const seasons = entry.target.kind === "series" && entry.target._tag === "NotMonitored"
            ? entry.target.seasons
            : []
          yield* fixes.monitor(fixId, seasons).pipe(
            Effect.catchTags({
              InvalidFix: (error) => Effect.fail(new NothingToSearch({ message: error.message })),
              FixFailed: (error) => Effect.fail(failed(error.message))
            })
          )
        })

      return {
        list,
        title,
        torrents,
        search,
        releases,
        grab: (libraryId, release) => changes.changing("releaseGrabbed", grab(libraryId, release)),
        add: (device, request) => changes.changing("titleAdded", add(device, request)),
        monitor
      }
    })
  ).pipe(Layer.provide(TitleReads.layer))
}
