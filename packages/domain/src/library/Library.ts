import { type DeviceId, type Flow, HomeOffline, type Library as LibraryList, type LibraryItem } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { Activities } from "../flows/Activities.ts"
import type { Activity } from "../flows/Engine.ts"
import { movieKey, seriesKey } from "../flows/Events.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { isOwnedBy, runningFlow } from "../flows/Owned.ts"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { libraryMovie, radarrMoviesRead } from "../integrations/radarr.ts"
import { librarySeries, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { readMediaDisks } from "../storage/MediaDisks.ts"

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
}>()("quai/Library") {
  static readonly layer = Layer.effect(
    Library,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const activities = yield* Activities
      const flowStore = yield* FlowStore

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

      return { list }
    })
  )
}
