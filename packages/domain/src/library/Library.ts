import {
  type AddChoices,
  type AddTitle,
  type DeviceId,
  type Downloaded,
  type EditTitle,
  type Flow,
  type GrabRelease,
  type HomeOffline,
  type Library as LibraryList,
  LibraryFailed,
  type LibraryItem,
  NothingToSearch,
  type Releases,
  say,
  sayCount,
  type TitleAdded,
  type TitleDetail,
  type TitleTorrents
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Result, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { createHash } from "node:crypto"
import { Fixes } from "../fixes/Fixes.ts"
import * as FixId from "../fixes/FixId.ts"
import { monitorSeasons } from "../fixes/series.ts"
import { Activities } from "../flows/Activities.ts"
import type { Activity } from "../flows/Engine.ts"
import { movieKey, seriesKey, titleKeyOf } from "../flows/Events.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { isOwnedBy, runningFlow } from "../flows/Owned.ts"
import { HomeLink, linkedHome } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { deletedFilesRead, libraryImportsRead, lookupRead } from "../integrations/arr.ts"
import { readJson } from "../integrations/Integration.ts"
import type { LibraryServiceApi } from "../integrations/libraryService.ts"
import { libraryServiceOf, libraryServices } from "../integrations/libraryServices.ts"
import {
  libraryMovie,
  monitorMovie,
  movieFilesRead,
  movieLookupPath,
  type RadarrMovie,
  radarrMoviesRead,
  searchMovie
} from "../integrations/radarr.ts"
import {
  episodeFilesRead,
  episodeLabel,
  episodesRead,
  FoundSeries,
  librarySeries,
  monitorEpisodes,
  monitorNextSeasons,
  monitorSeason,
  monitorSeries,
  searchEpisodes,
  seasonsToAdd,
  sonarrSeriesRead
} from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { grabRelease, searchReleases } from "../releases/InteractiveSearch.ts"
import { readMediaDisks } from "../storage/MediaDisks.ts"
import { AddedToPick } from "./AddedToPick.ts"
import {
  Added,
  addedText,
  type AddPlan,
  addPlan,
  amongListed,
  asked,
  byLabel,
  choicesOf,
  chosenSettings,
  looked,
  Lookup,
  misasked,
  SeriesLookup,
  seriesLookupTerm
} from "./AddTitle.ts"
import { downloadedSince, downloadedTitles, lastArrivedFirst } from "./Downloaded.ts"
import { editChoices, type Edited, editedText, editPlan, type Offered, seriesTypeOf } from "./EditTitle.ts"
import * as LibraryId from "./LibraryId.ts"
import {
  episodesOfItsFile,
  episodesToSearch,
  movieDetail,
  movieSearchable,
  movieWanted,
  seasonName,
  seriesDetail
} from "./TitleDetail.ts"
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
    const subject = titleKeyOf(activity.subjectKey)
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

/** What names a library's answer: the same answer, the same version. */
export const versionOf = (library: Omit<LibraryList, "version">) =>
  createHash("sha256").update(JSON.stringify(library)).digest("hex").slice(0, 16)

/** A title as the app names it to add it: a movie by its TMDB id, a series by its TVDB or TMDB id. */
type TitleIds = Pick<AddTitle, "kind" | "tmdbId" | "tvdbId">

/**
 * The home's movies and series, read through Quai Home when the app asks (nothing is kept): one
 * call to Radarr, one to Sonarr, and the media disks (the fullest is the Home's storage tile). A service that doesn't answer is listed as
 * unavailable, the others still show. What downloads now comes from the running activities.
 */
export class Library extends Context.Service<Library, {
  /** As one iPhone sees it: what downloads follows its flows. */
  readonly list: (deviceId: DeviceId) => Effect.Effect<LibraryList, HomeOffline>
  /** Downloaded (GLOSSARY, the tile): the titles whose files arrived lately, last first. */
  readonly downloaded: Effect.Effect<Downloaded, HomeOffline>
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
   * An interactive search (GLOSSARY) for what a movie, a season or an episode misses, or with `replacing` to
   * replace the file a movie or an episode has: the releases the indexers have. A whole series isn't found.
   */
  readonly releases: (
    libraryId: LibraryId.LibraryId,
    options: { readonly replacing: boolean }
  ) => Effect.Effect<Releases, TitleError | NothingToSearch>
  /** Grabs the release picked there, while what it is for still misses its file, or to replace it when asked. */
  readonly grab: (
    libraryId: LibraryId.LibraryId,
    release: GrabRelease
  ) => Effect.Effect<void, TitleError | NothingToSearch>
  /**
   * What adding a title offers: Radarr's or Sonarr's profiles and folders, those it would be added
   * with, a series' seasons. Not found: no Radarr or Sonarr for its kind, or a title it doesn't know.
   */
  readonly choices: (title: TitleIds) => Effect.Effect<AddChoices, TitleError>
  /**
   * Add: a title the *Search* found put in Radarr or Sonarr (`AddTitle.ts`). Added not monitored,
   * its Not monitored fix is let go at once. Not found: as `choices`.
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
  /**
   * The Title page's Monitor switch: Radarr monitors the movie or stops, Sonarr the series (its
   * seasons as they are). Nothing is searched. Turned off, its Not monitored fix is let go at once.
   */
  readonly setMonitored: (libraryId: LibraryId.LibraryId, monitored: boolean) => Effect.Effect<void, TitleError>
  /** A series' Next seasons switch: Sonarr monitors its seasons to come or stops. Nothing else changes. */
  readonly setNextSeasons: (libraryId: LibraryId.LibraryId, monitored: boolean) => Effect.Effect<void, TitleError>
  /**
   * Edit: a movie's or a series' quality profile, root folder (its files moved there), tags or series
   * type, changed in Radarr or Sonarr. Only what differs is written; nothing is searched. A season isn't found.
   */
  readonly edit: (libraryId: LibraryId.LibraryId, asked: EditTitle) => Effect.Effect<void, TitleError>
}>()("quai/Library") {
  static readonly layer = Layer.effect(
    Library,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const activities = yield* Activities
      const flowStore = yield* FlowStore
      const journal = yield* Journal
      const fixes = yield* Fixes
      const titles = yield* TitleReads
      const toPick = yield* AddedToPick
      const { movieOf, required, seriesOf } = titles

      const list = (deviceId: DeviceId) =>
        Effect.gen(function*() {
          const home = yield* linkedHome(link)
          const [{ values, unavailable }, media] = yield* Effect.all([
            reads.all({ movies: radarrMoviesRead, series: sonarrSeriesRead }),
            readMediaDisks(reads, home)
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
          const library = { items, ...(disk === undefined ? {} : { disk }), unavailable }
          return { ...library, version: versionOf(library) }
        })

      const downloaded = Effect.gen(function*() {
        const since = downloadedSince(yield* Clock.currentTimeMillis)
        const { unavailable, values } = yield* reads.all({
          movies: libraryImportsRead("radarr", since),
          series: libraryImportsRead("sonarr", since),
          moviesDeleted: deletedFilesRead("radarr", since),
          seriesDeleted: deletedFilesRead("sonarr", since)
        })
        // What a file replaced isn't known: that service's titles are missing, rather than wrong.
        const of = (
          service: "radarr" | "sonarr",
          imports: typeof values.movies,
          deleted: typeof values.moviesDeleted
        ) =>
          unavailable.includes(service)
            ? []
            : downloadedTitles(Option.getOrElse(imports, () => []), Option.getOrElse(deleted, () => []))
        const items = [
          ...of("radarr", values.movies, values.moviesDeleted),
          ...of("sonarr", values.series, values.seriesDeleted)
        ].sort(lastArrivedFirst)
        return { items, unavailable }
      })

      const nowSeconds = Effect.map(Clock.currentTimeMillis, (ms) => Math.floor(ms / 1000))

      /**
       * Radarr's or Sonarr's quality profiles, root folders and tags; none when it didn't list its
       * profiles or folders. Tags it didn't list are left out: the rest still shows.
       */
      const offeredBy = (library: LibraryServiceApi) =>
        Effect.map(
          Effect.all([
            reads.read(library.qualityProfilesRead),
            reads.read(library.rootFoldersRead),
            reads.read(library.tagsRead)
          ], { concurrency: "unbounded" }),
          ([profiles, folders, tags]): Option.Option<Offered> =>
            Option.isNone(profiles) || Option.isNone(folders)
              ? Option.none()
              : Option.some({
                profiles: profiles.value,
                folders: folders.value.map((folder) => folder.path),
                ...(Option.isSome(tags) ? { tags: tags.value } : {})
              })
        )

      /** What Edit offers for a title; nothing when its service listed no profiles or folders: its page shows the rest. */
      const editOf = (title: Edited, offered: Option.Option<Offered>) =>
        Option.match(offered, {
          onNone: () => ({}),
          onSome: (listed) => ({ edit: editChoices(title, listed) })
        })

      const title = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          if (parsed.kind === "movie") {
            const [movie, offered] = yield* Effect.all([movieOf(parsed.id), offeredBy(libraryServices.movie)], {
              concurrency: "unbounded"
            })
            const files = movie.hasFile === true ? yield* required(movieFilesRead(movie.id)) : []
            return { ...movieDetail(movie, files), ...editOf(movie, offered) }
          }
          const [series, episodes, files, offered] = yield* Effect.all([
            seriesOf(parsed.id),
            required(episodesRead(parsed.id)),
            required(episodeFilesRead(parsed.id)),
            offeredBy(libraryServices.series)
          ], { concurrency: "unbounded" })
          return { ...seriesDetail(series, episodes, files, yield* nowSeconds), ...editOf(series, offered) }
        })

      const torrents = (libraryId: LibraryId.LibraryId) =>
        Effect.map(titles.seeded(libraryId), ({ torrents, unavailable }) => ({ torrents, unavailable }))

      /**
       * What a movie, a series, a season or an episode misses, for the searches: refused when nothing.
       * `looksFor`: the movies the search may look for (Search now: monitored ones only).
       */
      const missedBy = (libraryId: LibraryId.LibraryId, looksFor: (movie: RadarrMovie) => boolean) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined) return yield* new HttpApiError.NotFound()
          if (parsed.kind === "movie") {
            const movie = yield* movieOf(parsed.id)
            if (!looksFor(movie)) {
              return yield* new NothingToSearch({
                message: movie.hasFile === true
                  ? say("library.onDisk")
                  : say("library.radarrNotLooking")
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
            return yield* new NothingToSearch({
              message: say("library.noEpisodeMissing")
            })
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
        Effect.map(missedBy(libraryId, movieSearchable), (missed) => {
          if (missed.kind === "movie") {
            const { movie, service } = missed
            return {
              service,
              title: movie.title,
              text: say("library.searched", { title: movie.title }),
              call: searchMovie(movie.id)
            }
          }
          const { missing, series, service } = missed
          return {
            service,
            title: series.title,
            text: sayCount("library.searchedEpisodes", missing.length, { title: series.title }),
            // Only the episodes missing.
            call: searchEpisodes(missing.map((episode) => episode.id))
          }
        })

      const search = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const { call, service, text, title } = yield* searchCommand(libraryId)
          yield* journal.outcome(
            { level: "info", source: service, kind: "library.search", text, title },
            reads.write(call, (message) => new LibraryFailed({ message }))
          )
        })

      const failed = (message: string) => new LibraryFailed({ message })

      /**
       * The file a movie or an episode has, for an interactive search to replace, monitored or not; none
       * without one, nor for a season: each of its files is replaced on its own.
       */
      const replacedBy = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed?.kind === "movie") {
            const movie = yield* movieOf(parsed.id)
            return movie.hasFile !== true ? undefined : {
              service: "radarr" as const,
              title: movie.title,
              wanted: { kind: "movie" as const, movieId: movie.id }
            }
          }
          if (parsed?.season === undefined || parsed.episode === undefined) return undefined
          const [series, episodes] = yield* Effect.all([seriesOf(parsed.id), required(episodesRead(parsed.id))], {
            concurrency: "unbounded"
          })
          const episode = episodes.find((one) =>
            one.seasonNumber === parsed.season && one.episodeNumber === parsed.episode
          )
          if (episode?.hasFile !== true) return undefined
          const missing = episodesToSearch(series, episodes, { season: parsed.season }, yield* nowSeconds)
          return {
            service: "sonarr" as const,
            title: episodeLabel(series.title, [episode]),
            wanted: {
              kind: "series" as const,
              seriesId: series.id,
              seasonNumber: parsed.season,
              episodeIds: [episode.id],
              missingIds: missing.map((one) => one.id),
              replacedIds: episodesOfItsFile(episode, episodes).map((one) => one.id)
            }
          }
        })

      /**
       * What an interactive search for this id looks for: a movie not monitored too, left so once its
       * release is grabbed; with `replacing`, what has its file too. A whole series isn't found: the app asks
       * season by season.
       */
      const wantedBy = (libraryId: LibraryId.LibraryId, replacing: boolean) =>
        Effect.gen(function*() {
          const replaced = replacing ? yield* replacedBy(libraryId) : undefined
          if (replaced !== undefined) return { ...replaced, replaces: true }
          const missed = yield* missedBy(libraryId, movieWanted)
          if (missed.kind === "movie") {
            const { movie, service } = missed
            return {
              service,
              title: movie.title,
              wanted: { kind: "movie" as const, movieId: movie.id },
              replaces: false
            }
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
            },
            replaces: false
          }
        })

      const searcher = { reads, failed }

      const releases = (libraryId: LibraryId.LibraryId, { replacing }: { readonly replacing: boolean }) =>
        Effect.gen(function*() {
          const { replaces, wanted } = yield* wantedBy(libraryId, replacing)
          const found = yield* searchReleases(searcher, wanted)
          return replaces ? { ...found, replaces } : found
        })

      /**
       * Grabs the release picked, and nothing else: a movie not monitored stays so (Add, Monitor off). A file
       * that arrived since the search is never replaced unasked.
       */
      const grab = (libraryId: LibraryId.LibraryId, release: GrabRelease) =>
        Effect.gen(function*() {
          const { service, title, wanted } = yield* wantedBy(libraryId, release.replace === true)
          yield* journal.outcome(
            {
              level: "info",
              source: service,
              kind: "library.grab",
              text: say("library.grabbed", { title }),
              title
            },
            grabRelease(searcher, wanted, release)
          )
        })

      /** A lookup's answer: Radarr or Sonarr silent said in words, an unknown title not found. */
      const fromLookup = (answer: Option.Option<Lookup | "unknown">, service: "Radarr" | "Sonarr") =>
        Option.match(answer, {
          onNone: () => Effect.fail(failed(say("library.didntAnswer", { service }))),
          onSome: (value) => value === "unknown" ? Effect.fail(new HttpApiError.NotFound()) : Effect.succeed(value)
        })

      /** Radarr's or Sonarr's lookup of the title: what it adds, whole. */
      const lookup = (title: TitleIds) =>
        Effect.gen(function*() {
          if (title.kind === "movie") {
            if (title.tmdbId === undefined) return yield* new HttpApiError.NotFound()
            const movie = yield* reads.read<Lookup | "unknown">({
              service: "radarr",
              path: movieLookupPath(title.tmdbId),
              schema: Lookup,
              notFound: "unknown" as const
            })
            return yield* fromLookup(movie, "Radarr")
          }
          if (title.tvdbId === undefined && title.tmdbId === undefined) return yield* new HttpApiError.NotFound()
          const series = yield* reads.read(lookupRead("series", seriesLookupTerm(title), SeriesLookup))
          return yield* fromLookup(Option.map(series, (found) => found[0] ?? "unknown"), "Sonarr")
        })

      /** The library service adding the title: not found when Quai Home doesn't reach it. */
      const reachedFor = (title: TitleIds) =>
        Effect.gen(function*() {
          const library = libraryServiceOf(title.kind)
          if (!(yield* reads.services).includes(library.service)) return yield* new HttpApiError.NotFound()
          return library
        })

      /** What adding to a library service offers: its titles (the last added), profiles and folders. */
      const choicesFrom = (library: LibraryServiceApi) =>
        Effect.gen(function*() {
          // Only how each title was added is read: every library service lists it alike.
          const [titles, offered] = yield* Effect.all([reads.read(library.titlesRead), offeredBy(library)], {
            concurrency: "unbounded"
          })
          if (Option.isNone(titles) || Option.isNone(offered)) {
            return yield* failed(say("library.didntAnswer", { service: serviceName[library.service] }))
          }
          const { folders, profiles, tags } = offered.value
          return choicesOf(titles.value, profiles, folders, tags)
        })

      const choices = (title: TitleIds) =>
        Effect.gen(function*() {
          const library = yield* reachedFor(title)
          const { service } = library
          const [offered, found] = yield* Effect.all([
            choicesFrom(library),
            title.kind === "series" ? lookup(title) : Effect.succeed(undefined)
          ], { concurrency: "unbounded" })
          const settings = chosenSettings(offered, {}, serviceName[service])
          if (typeof settings === "string") return yield* failed(settings)
          const series = found === undefined ? Option.none() : Schema.decodeUnknownOption(FoundSeries)(found)
          return {
            profiles: offered.profiles,
            folders: offered.folders,
            qualityProfileId: settings.qualityProfileId,
            rootFolderPath: settings.rootFolderPath,
            seasons: Option.match(series, { onNone: () => [], onSome: seasonsToAdd }),
            interactiveSearch: true,
            monitor: true,
            // Not listed: none to choose, and the title last added's are kept.
            ...(offered.tags === undefined
              ? {}
              : { tags: byLabel(offered.tags), tagIds: amongListed(settings.tags, offered.tags) }),
            // As Sonarr would add it: its lookup's type, standard for any other.
            ...(title.kind === "series"
              ? { seriesType: seriesTypeOf(Option.getOrUndefined(series)?.seriesType) ?? "standard" as const }
              : {})
          }
        })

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
              // Nothing to change (a movie held, its release to pick): nothing for the journal.
              if (plan.calls.length === 0) return plan.id
              yield* logged(Effect.forEach(plan.calls, (call) => reads.write(call, failed), { discard: true }))
              return plan.id
            case "Post": {
              const added = readJson(Added, yield* logged(reads.write(plan.call, failed)))
              if (Option.isNone(added)) {
                return yield* failed(say("library.unreadable", { service: serviceName[source] }))
              }
              return added.value.id
            }
          }
        })

      const add = (device: { readonly name: string }, request: AddTitle) =>
        Effect.gen(function*() {
          const library = yield* reachedFor(request)
          const { service } = library
          const wrong = misasked(request)
          if (wrong !== undefined) return yield* failed(wrong)
          const [offered, found] = yield* Effect.all([choicesFrom(library), lookup(request)], {
            concurrency: "unbounded"
          })
          const settings = chosenSettings(offered, request, serviceName[service])
          if (typeof settings === "string") return yield* failed(settings)
          const named = request.tvdbId === undefined ? `TMDB ${request.tmdbId}` : `TVDB ${request.tvdbId}`
          const { id: held, title = named } = looked(found)
          const plan = addPlan(found, settings, request)
          const settled = asked(request)
          const posted = plan._tag === "Post" && settled !== undefined
          // Radarr's webhook comes before its answer: said first, so it starts no Download in "Searching".
          if (posted && request.kind === "movie" && settled.search !== "now" && request.tmdbId !== undefined) {
            yield* toPick.mark(request.tmdbId)
          }
          const id = yield* run(plan, service, {
            title,
            text: addedText(request, title, device.name, held !== undefined)
          })
          if (posted && !settled.monitor) {
            // Not monitored on purpose: its fix is let go before the To fix list ever shows it.
            yield* fixes.letGoAhead(
              request.kind === "movie" ? FixId.notMonitoredMovie(id) : FixId.notMonitoredSeries(id)
            )
          }
          return { id: library.libraryId(id) }
        })

      /**
       * Monitor for one season Sonarr doesn't monitor (one deleted, or never added): monitored and
       * searched for, as a Not monitored fix does for the seasons chosen.
       */
      const monitorAndSearchSeason = (seriesId: number, number: number) =>
        Effect.gen(function*() {
          const [series, episodes] = yield* Effect.all([seriesOf(seriesId), required(episodesRead(seriesId))], {
            concurrency: "unbounded"
          })
          const season = seriesDetail(series, episodes, [], yield* nowSeconds).seasons?.find((known) =>
            known.number === number
          )
          if (season === undefined) return yield* new HttpApiError.NotFound()
          if (season.monitorable !== true) {
            return yield* new NothingToSearch({
              message: say("library.nothingToMonitor")
            })
          }
          const calls = monitorSeasons({ seriesId, seasons: [number] }, [number])
          if (Result.isFailure(calls)) return yield* new NothingToSearch({ message: calls.failure.message })
          yield* journal.outcome(
            {
              level: "info",
              source: "sonarr",
              kind: "library.monitor",
              text: say("library.monitoredSeason", { season: seasonName(number), title: series.title }),
              title: series.title
            },
            Effect.forEach(calls.success, (call) => reads.write(call, failed), { discard: true })
          )
        })

      const monitor = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const season = LibraryId.parse(libraryId)
          if (season?.season !== undefined && season.episode === undefined) {
            return yield* monitorAndSearchSeason(season.id, season.season)
          }
          const parsed = yield* wholeTitle(libraryId)
          const fixId = parsed.kind === "movie"
            ? FixId.notMonitoredMovie(parsed.id)
            : FixId.notMonitoredSeries(parsed.id)
          const entry = (yield* fixes.workedOut()).detected.find((detected) => detected.fix.id === fixId)
          if (entry === undefined) {
            // No Not monitored fix: the title is monitored, on disk, or misses nothing aired.
            if (parsed.kind === "movie") yield* movieOf(parsed.id)
            else yield* seriesOf(parsed.id)
            return yield* new NothingToSearch({
              message: say("library.nothingToMonitor")
            })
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

      /** What a series' Monitor switch writes: the series' (its seasons as they are), one season's, one episode's. */
      const seriesMonitoring = (parsed: LibraryId.Parsed, monitored: boolean) =>
        Effect.gen(function*() {
          const series = yield* seriesOf(parsed.id)
          const { episode: number, season } = parsed
          if (season === undefined) {
            return {
              service: "sonarr" as const,
              title: series.title,
              calls: [monitorSeries(series.id, monitored)],
              fix: FixId.notMonitoredSeries(series.id)
            }
          }
          const episodes = yield* required(episodesRead(series.id))
          if (number === undefined) {
            const known = (series.seasons ?? []).some((listed) => listed.seasonNumber === season)
            if (!known) return yield* new HttpApiError.NotFound()
            const ids = episodes.filter((listed) => listed.seasonNumber === season).map((listed) => listed.id)
            return {
              service: "sonarr" as const,
              title: `${series.title} · ${seasonName(season)}`,
              // The season, then its episodes: Sonarr's season pass leaves them as they were.
              calls: [
                monitorSeason(series.id, season, monitored),
                ...(ids.length === 0 ? [] : [monitorEpisodes(ids, monitored)])
              ]
            }
          }
          const episode = episodes.find((listed) => listed.seasonNumber === season && listed.episodeNumber === number)
          if (episode === undefined) return yield* new HttpApiError.NotFound()
          return {
            service: "sonarr" as const,
            title: episodeLabel(series.title, [episode]),
            calls: [monitorEpisodes([episode.id], monitored)]
          }
        })

      /** What a Monitor switch writes, and the Not monitored fix a whole title turned off lets go. */
      const monitoring = (libraryId: LibraryId.LibraryId, monitored: boolean) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined) return yield* new HttpApiError.NotFound()
          if (parsed.kind === "series") return yield* seriesMonitoring(parsed, monitored)
          const movie = yield* movieOf(parsed.id)
          return {
            service: "radarr" as const,
            title: movie.title,
            calls: [monitorMovie(movie.id, monitored)],
            fix: FixId.notMonitoredMovie(movie.id)
          }
        })

      const setMonitored = (libraryId: LibraryId.LibraryId, monitored: boolean) =>
        Effect.gen(function*() {
          const { calls, fix, service, title } = yield* monitoring(libraryId, monitored)
          yield* journal.outcome(
            {
              level: "info",
              source: service,
              kind: "library.monitor",
              text: monitored
                ? say("library.monitored", { title })
                : say("library.monitoringStopped", { title }),
              title
            },
            Effect.forEach(calls, (call) => reads.write(call, failed), { discard: true })
          )
          // Not monitored on purpose, as one added so: its fix never shows.
          if (!monitored && fix !== undefined) yield* fixes.letGoAhead(fix)
        })

      const setNextSeasons = (libraryId: LibraryId.LibraryId, monitored: boolean) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed?.kind !== "series" || parsed.season !== undefined) return yield* new HttpApiError.NotFound()
          const series = yield* seriesOf(parsed.id)
          yield* journal.outcome(
            {
              level: "info",
              source: "sonarr",
              kind: "library.monitor",
              text: monitored
                ? say("library.nextSeasonsMonitored", { title: series.title })
                : say("library.nextSeasonsNotMonitored", { title: series.title }),
              title: series.title
            },
            reads.write(monitorNextSeasons(series.id, monitored), failed)
          )
        })

      /** A list an edit is checked against, read only when the edit asks for what it lists: it must answer then. */
      const listedFor = <A>(asked: unknown, read: Read<ReadonlyArray<A>> & { readonly service: "radarr" | "sonarr" }) =>
        asked === undefined ? Effect.succeed<ReadonlyArray<A>>([]) : required(read)

      const edit = (libraryId: LibraryId.LibraryId, asked: EditTitle) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          const library = libraryServiceOf(parsed.kind)
          const { service } = library
          // The root folders are the costly read (the service scans them): only for a new folder.
          const [has, profiles, roots, tags] = yield* Effect.all([
            titles.held(parsed),
            listedFor(asked.qualityProfileId, library.qualityProfilesRead),
            listedFor(asked.rootFolderPath, library.rootFoldersRead),
            listedFor(asked.tags, library.tagsRead)
          ], { concurrency: "unbounded" })
          const offered = { profiles, folders: roots.map((folder) => folder.path), tags }
          const plan = editPlan(asked, editChoices(has, offered), parsed.kind, serviceName[service])
          if (typeof plan === "string") return yield* failed(plan)
          // Already so: nothing to write, nothing for the journal.
          if (plan.said.length === 0) return
          yield* journal.outcome(
            {
              level: "info",
              source: service,
              kind: "library.edit",
              text: editedText(has.title, plan),
              headline: has.title,
              subline: say("library.edited"),
              metadata: plan.metadata,
              title: has.title
            },
            reads.write(library.edit(parsed.id, plan.changes), failed)
          )
        })

      return {
        edit,
        list,
        downloaded,
        title,
        torrents,
        search,
        releases,
        grab,
        choices,
        add,
        monitor,
        setMonitored,
        setNextSeasons
      }
    })
  ).pipe(Layer.provide(TitleReads.layer))
}
