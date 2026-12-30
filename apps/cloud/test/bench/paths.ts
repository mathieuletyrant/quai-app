/**
 * The pure computations behind each screen, called as the services call them, on a big home: what
 * the scale tests (`test/scale.test.ts`) and the benchmarks (`*.bench.ts`) time. `prepare` makes the
 * input from the home's lists (not timed), `run` is the computation.
 */
import { HomeProtocol, type LibraryItem, upcomingReleaseDays } from "@quai/api"
import { blockedMovie, moviesWithoutSource, queuedMovie } from "@quai/domain/fixes/movies.ts"
import { plannedDeletionFixes } from "@quai/domain/fixes/PlannedDeletion.ts"
import { blockedEpisodes, episodesWithoutSource, queuedEpisodes } from "@quai/domain/fixes/series.ts"
import { isImportBlocked } from "@quai/domain/integrations/arr.ts"
import {
  queuedByDownload,
  seedCleanups,
  stuckRemovals,
  unlinkedCategory
} from "@quai/domain/integrations/cleanuparr.ts"
import { seedingClientsOf } from "@quai/domain/integrations/downloadClients.ts"
import { libraryMovie } from "@quai/domain/integrations/radarr.ts"
import { plannedDeletions } from "@quai/domain/integrations/reclaimerr.ts"
import { librarySeries } from "@quai/domain/integrations/sonarr.ts"
import { rangeReleases } from "@quai/domain/releases/ReleaseDays.ts"
import { FinishedTorrents } from "@quai/domain/storage/FinishedTorrents.ts"
import { plannedDeletionItems, releaseItems, seedItems } from "@quai/domain/upcoming/Rows.ts"
import { spaceBack } from "@quai/domain/upcoming/SpaceBack.ts"
import { spaceInputs, type SpaceReads } from "@quai/domain/upcoming/SpaceInputs.ts"
import {
  type Gathered,
  plansOf,
  reachOf,
  type StackReads,
  type ToFix,
  upcomingOf
} from "@quai/domain/upcoming/Upcoming.ts"
import { Option } from "effect"
import { type BigHome, bigHome, recordedAt, recordedDay, recordedZone } from "../bigHome.ts"

export interface Path<I = any> {
  readonly prepare: (home: BigHome) => I
  readonly run: (input: I) => unknown
}

const path = <I>(prepare: (home: BigHome) => I, run: (input: I) => unknown): Path<I> => ({ prepare, run })

const now = recordedAt
const zone = recordedZone
/** The download cleaner's next run: five minutes after the recording. */
const nextRunAt = now + 5 * 60_000

const removalsOf = (home: BigHome) =>
  stuckRemovals({
    downloads: home.strikes,
    settings: home.queueCleaner,
    stallRules: home.stallRules,
    slowRules: home.slowRules,
    nextRunAt: Math.floor(nextRunAt / 1000),
    queued: queuedByDownload([
      { queued: queuedMovie, records: home.radarrQueue },
      { queued: queuedEpisodes, records: home.sonarrQueue }
    ])
  })

/** The home's only download client. */
const qbittorrent = seedingClientsOf({ services: ["qbittorrent"] })[0]!

const cleanupsOf = (home: BigHome) =>
  seedCleanups({ client: qbittorrent, settings: home.downloadCleaner, torrents: home.torrents, nextRunAt, now })

const spaceReadsOf = (home: BigHome): SpaceReads => ({
  now,
  planned: plannedDeletions(home.candidates, undefined),
  movies: home.movies,
  series: home.series,
  grabs: { radarr: home.radarrGrabs, sonarr: home.sonarrGrabs },
  imports: { radarr: home.radarrImports, sonarr: home.sonarrImports },
  hardlinks: { movie: true, series: true },
  torrents: home.torrents,
  cleanups: cleanupsOf(home),
  unlinkedCategory: unlinkedCategory(home.downloadCleaner, qbittorrent)
})

const everything: ReadonlyArray<HomeProtocol.HomeService> = [
  "radarr",
  "sonarr",
  "reclaimerr",
  "cleanuparr",
  "qbittorrent"
]

/** What Upcoming reads of the home, every service reached and answering. */
export const gatheredOf = (home: BigHome): Gathered => {
  const stack: StackReads = {
    calendars: {
      values: { episodes: Option.some(home.sonarrCalendar), movies: Option.some(home.radarrCalendar) },
      unavailable: []
    },
    cleaner: Option.some(home.downloadCleaner),
    job: Option.some({ nextRunTime: new Date(nextRunAt).toISOString() }),
    finishedTorrents: new FinishedTorrents([{ client: qbittorrent, answer: Option.some(home.torrents) }])
  }
  const planned = plannedDeletions(home.candidates, undefined)
  // The To fix list's working out: its planned deletions with their posters, its stuck removals.
  const toFix: ToFix = {
    detected: [
      ...plannedDeletionFixes(planned, { movies: home.movies, series: home.series }),
      ...removalsOf(home)
    ],
    planned,
    unavailable: [],
    since: []
  }
  const hardlinks = Option.some({ copyUsingHardlinks: true })
  return {
    reach: reachOf({ services: everything }),
    zone,
    today: recordedDay,
    now,
    stack,
    silent: [],
    toFix,
    listed: new Set(toFix.detected.map((found) => found.fix.id)),
    plans: plansOf(toFix, stack, now),
    library: {
      movies: Option.some(home.movies),
      series: Option.some(home.series),
      radarrGrabs: Option.some(home.radarrGrabs),
      sonarrGrabs: Option.some(home.sonarrGrabs),
      radarrImports: Option.some(home.radarrImports),
      sonarrImports: Option.some(home.sonarrImports),
      radarrSettings: hardlinks,
      sonarrSettings: hardlinks
    }
  }
}

const newestFirst = (left: LibraryItem, right: LibraryItem) =>
  (right.addedAt ?? 0) - (left.addedAt ?? 0) || left.title.localeCompare(right.title)

export const paths = {
  /** Upcoming: the releases of the next 14 days, as rows. */
  releases: path(
    (home) => ({ episodes: home.sonarrCalendar, movies: home.radarrCalendar }),
    (inputs) => releaseItems(rangeReleases(recordedDay, upcomingReleaseDays, zone, inputs), zone)
  ),
  /** Upcoming and To fix: Reclaimerr's planned deletions, their posters found in Radarr and Sonarr. */
  plannedDeletions: path(
    (home) => home,
    (home) =>
      plannedDeletionItems(
        plannedDeletionFixes(plannedDeletions(home.candidates, undefined), {
          movies: home.movies,
          series: home.series
        }),
        now,
        new Map(),
        new Set()
      )
  ),
  /** Upcoming: the space each planned deletion and seed cleanup gives back. */
  spaceBack: path(spaceReadsOf, (reads) => spaceBack(spaceInputs(reads))),
  /** Upcoming: when the download cleaner takes each finished torrent, as rows. */
  seedCleanups: path((home) => home, (home) => seedItems(cleanupsOf(home), zone, new Map())),
  /** Upcoming, the whole list from what was read. */
  upcoming: path(gatheredOf, upcomingOf),
  /** To fix: movies out with no release grabbed. */
  moviesWithoutSource: path(
    (home) => home,
    (home) => moviesWithoutSource(home.radarrMissing, home.radarrQueue, home.radarrGrabs, now)
  ),
  /** To fix: aired episodes with no release grabbed. */
  episodesWithoutSource: path(
    (home) => home,
    (home) => episodesWithoutSource(home.sonarrMissing, home.sonarrQueue, home.sonarrGrabs, now)
  ),
  /** To fix and Upcoming: the downloads Cleanuparr removes at its next strike. */
  stuckRemovals: path((home) => home, removalsOf),
  /** To fix: finished downloads Radarr and Sonarr won't import. */
  blockedImports: path((home) => home, (home) => [
    ...home.radarrQueue.filter(isImportBlocked).map(blockedMovie),
    ...home.sonarrQueue.filter(isImportBlocked).map(blockedEpisodes)
  ]),
  /** Library: every movie and series, newest first. */
  library: path(
    (home) => home,
    (home) =>
      [...home.movies.map((movie) => libraryMovie(movie)), ...home.series.map((show) => librarySeries(show))]
        .sort(newestFirst)
  )
} satisfies Record<string, Path>

/**
 * A big home as Quai reads it: about 10 000 movies, 2 000 series and 5 000 finished torrents, with
 * the pages Quai reads cut where it cuts them (1 000 missing movies, 200 candidates, 500 strikes).
 */
export const realisticHome = (): BigHome => {
  const home = bigHome({ radarr: 3334, sonarr: 667, qbittorrent: 2500, reclaimerr: 67, cleanuparr: 84 })
  return { ...home, radarrMissing: home.radarrMissing.slice(0, 1000) }
}

/** How each benchmark runs: a few runs are enough for numbers in milliseconds. */
export const benchOptions = { time: 500, iterations: 5, warmupIterations: 1, warmupTime: 0 }
