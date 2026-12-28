import type { HomeOffline, HomeProtocol, ServiceFigure } from "@quai/api"
import { Clock, Effect, Option } from "effect"
import type { Planned } from "../fixes/PlannedDeletion.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import { isArr, newVersionOf, updatesReads, versionReads } from "../integrations/arrHealth.ts"
import { badgesRead, bazarrStatusRead } from "../integrations/bazarr.ts"
import { queueCleanerJobRead, strikesRead } from "../integrations/cleanuparr.ts"
import { type ListedTorrent, torrentStateOf } from "../integrations/downloadClient.ts"
import { downloadClients, isDownloadClient, seeds } from "../integrations/downloadClients.ts"
import {
  indexerFailures,
  type ProwlarrIndexer,
  prowlarrIndexersRead,
  prowlarrIndexerStatusRead
} from "../integrations/indexerAlert.ts"
import * as maintainerr from "../integrations/maintainerr.ts"
import type { LibraryCounts } from "../integrations/mediaServer.ts"
import { mediaServers } from "../integrations/mediaServers.ts"
import { type RadarrMovie, radarrMoviesRead } from "../integrations/radarr.ts"
import { candidatesRead, plannedDeletions, readDeletionTask } from "../integrations/reclaimerr.ts"
import * as seerr from "../integrations/seerr.ts"
import { type SonarrSeries, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { spotarrStatusRead } from "../integrations/spotarr.ts"
import { movieSearchable } from "../library/TitleDetail.ts"

type Figures = ReadonlyArray<ServiceFigure>
type Reads = HomeReads["Service"]

const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((total, each) => total + each, 0)

/** Radarr's: its movies, those its Wanted lists, what their files weigh. */
export const movieFigures = (movies: ReadonlyArray<RadarrMovie>): Figures => [
  { what: "movies", count: movies.length },
  { what: "wanted", count: movies.filter(movieSearchable).length },
  { what: "size", bytes: sum(movies.map((movie) => movie.sizeOnDisk ?? 0)) }
]

/** The monitored episodes of a series that aired and have no file. */
const episodesWanted = (series: SonarrSeries) =>
  series.monitored === false
    ? 0
    : Math.max(0, (series.statistics?.episodeCount ?? 0) - (series.statistics?.episodeFileCount ?? 0))

/** Sonarr's: its series, the episodes it wants, what their files weigh. */
export const seriesFigures = (series: ReadonlyArray<SonarrSeries>): Figures => [
  { what: "series", count: series.length },
  { what: "wanted", count: sum(series.map(episodesWanted)) },
  { what: "size", bytes: sum(series.map((each) => each.statistics?.sizeOnDisk ?? 0)) }
]

/** A download client's: its torrents, those it seeds (for one that seeds), what they weigh. */
export const torrentFigures = (torrents: ReadonlyArray<ListedTorrent>, seeding = true): Figures => [
  { what: "torrents", count: torrents.length },
  ...(seeding
    ? [{ what: "seeding", count: torrents.filter((torrent) => torrentStateOf(torrent) === "seeding").length }]
    : []),
  { what: "size", bytes: sum(torrents.map((torrent) => torrent.size)) }
]

/** A media server's: what its library holds. */
export const libraryFigures = (counts: LibraryCounts): Figures => [
  { what: "movies", count: counts.movies },
  { what: "series", count: counts.series },
  { what: "episodes", count: counts.episodes }
]

/** Reclaimerr's and Maintainerr's: the titles going, when the first goes, the space they give back. */
export const plannedFigures = (planned: ReadonlyArray<Planned>): Figures => {
  const first = planned[0]
  return [
    { what: "going", count: planned.length },
    ...(first === undefined ? [] : [{ what: "next", at: first.deletesAt * 1000 }]),
    { what: "toWinBack", bytes: sum(planned.map((each) => each.sizeBytes ?? 0)) }
  ]
}

/** Prowlarr's: the indexers it uses, and those it leaves out now. */
export const indexerFigures = (indexers: ReadonlyArray<ProwlarrIndexer>, failing: number | undefined): Figures => [
  { what: "indexers", count: indexers.filter((indexer) => indexer.enable !== false).length },
  ...(failing === undefined ? [] : [{ what: "failing", count: failing }])
]

/** When a moment a service wrote is, epoch milliseconds; undefined for none, or one that isn't a date. */
const momentOf = (iso: string | null | undefined): number | undefined => {
  const at = iso === null || iso === undefined ? Number.NaN : Date.parse(iso)
  return Number.isNaN(at) ? undefined : at
}

/** Cleanuparr's: the downloads with strikes, and when its queue cleaner runs next. */
export const strikeFigures = (struck: number, nextRunTime: string | null | undefined): Figures => {
  const nextRun = momentOf(nextRunTime)
  return [{ what: "struck", count: struck }, ...(nextRun === undefined ? [] : [{ what: "nextRun", at: nextRun }])]
}

const read = <A>(reads: Reads, from: Read<A>, figures: (answer: A) => Figures) =>
  Effect.map(reads.read(from), Option.map(figures))

const prowlarrFigures = (reads: Reads) =>
  Effect.gen(function*() {
    const [indexers, statuses, now] = yield* Effect.all([
      reads.read(prowlarrIndexersRead),
      reads.read(prowlarrIndexerStatusRead),
      Clock.currentTimeMillis
    ], { concurrency: "unbounded" })
    return Option.map(indexers, (list) => {
      const failures = indexerFailures({ indexers: list, statuses: Option.getOrUndefined(statuses) }, now)
      return indexerFigures(list, failures._tag === "Read" ? failures.failures.length : undefined)
    })
  })

const reclaimerrFigures = (reads: Reads) =>
  Effect.gen(function*() {
    const [candidates, task] = yield* Effect.all([reads.read(candidatesRead), readDeletionTask(reads)], {
      concurrency: "unbounded"
    })
    return Option.map(candidates, (page) => plannedFigures(plannedDeletions(page.items, task)))
  })

const cleanuparrFigures = (reads: Reads) =>
  Effect.gen(function*() {
    const [strikes, job] = yield* Effect.all([reads.read(strikesRead), reads.read(queueCleanerJobRead)], {
      concurrency: "unbounded"
    })
    return Option.map(
      strikes,
      (page) => strikeFigures(page.items.length, Option.getOrUndefined(job)?.nextRunTime)
    )
  })

const seerrFigures = (reads: Reads) =>
  read(reads, seerr.requestCountRead, (count) => [
    { what: "toAnswer", count: count.pending ?? 0 },
    { what: "approved", count: count.approved ?? 0 },
    { what: "available", count: count.available ?? 0 }
  ])

const bazarrFigures = (reads: Reads) =>
  read(reads, badgesRead, (badges) => [
    { what: "subtitlesMissing", count: (badges.episodes ?? 0) + (badges.movies ?? 0) },
    { what: "episodes", count: badges.episodes ?? 0 },
    { what: "movies", count: badges.movies ?? 0 }
  ])

const none = Effect.succeed(Option.none<Figures>())

/** What a service says of itself for its service tile (GLOSSARY); None when it says nothing Quai reads, or didn't answer. */
export const readFigures = (
  service: HomeProtocol.HomeService,
  reads: Reads
): Effect.Effect<Option.Option<Figures>, HomeOffline> => {
  if (isDownloadClient(service)) {
    const client = downloadClients[service]
    return read(reads, client.torrentsRead, (torrents) => torrentFigures(torrents, seeds(client)))
  }
  if (service === "jellyfin" || service === "plex" || service === "silo") {
    const counts = mediaServers[service].counts
    return counts === undefined ? none : Effect.map(counts(reads), Option.map(libraryFigures))
  }
  switch (service) {
    case "radarr":
      return read(reads, radarrMoviesRead, movieFigures)
    case "sonarr":
      return read(reads, sonarrSeriesRead, seriesFigures)
    case "prowlarr":
      return prowlarrFigures(reads)
    case "seerr":
      return seerrFigures(reads)
    case "bazarr":
      return bazarrFigures(reads)
    case "reclaimerr":
      return reclaimerrFigures(reads)
    case "maintainerr":
      return Effect.map(maintainerr.plannedDeletionsRead(reads), Option.map(plannedFigures))
    case "cleanuparr":
      return cleanuparrFigures(reads)
    default:
      return none
  }
}

/**
 * A version as its tile shows it: the numbers alone, without what a service writes around them
 * ("v5.1.2", "4.0.6 (38c164933e)", "1.42.1.10060-4e8b05daf").
 */
export const plainVersion = (version: string): string | undefined => /\d+(\.\d+)+/.exec(version)?.[0]

const versionAs = <A>(reads: Reads, from: Read<A>, version: (answer: A) => string) =>
  Effect.map(reads.read(from), Option.flatMapNullishOr((answer) => plainVersion(version(answer))))

const noVersion = Effect.succeed(Option.none<string>())

/** The read that says a service's version, for one that says it where Quai knows to look. */
const readVersion = (
  service: HomeProtocol.HomeService,
  reads: Reads
): Effect.Effect<Option.Option<string>, HomeOffline> => {
  if (isArr(service)) return versionAs(reads, versionReads[service], (status) => status.version)
  if (isDownloadClient(service)) return versionAs(reads, downloadClients[service].versionRead, (version) => version)
  if (service === "jellyfin" || service === "plex" || service === "silo") {
    const versionRead = mediaServers[service].versionRead
    return versionRead === undefined ? noVersion : versionAs(reads, versionRead, (version) => version)
  }
  switch (service) {
    case "seerr":
      return versionAs(reads, seerr.versionRead, (version) => version)
    case "bazarr":
      return versionAs(reads, bazarrStatusRead, (status) => status.data.bazarr_version)
    case "maintainerr":
      return versionAs(reads, maintainerr.statusRead, (status) => status.version)
    case "spotarr":
      return versionAs(reads, spotarrStatusRead, (status) => status.version)
    default:
      return noVersion
  }
}

/** The later version a service says it can be updated to: Radarr's, Sonarr's, Prowlarr's. */
const readNewVersion = (service: HomeProtocol.HomeService, reads: Reads) =>
  isArr(service)
    ? Effect.map(reads.read(updatesReads[service]), Option.flatMapNullishOr(newVersionOf))
    : noVersion

/** What a service's tile adds to whether it answers: its version, a later one, its figures, each when it said it. */
export const readServiceTile = (service: HomeProtocol.HomeService, reads: Reads) =>
  Effect.map(
    Effect.all([readVersion(service, reads), readNewVersion(service, reads), readFigures(service, reads)], {
      concurrency: "unbounded"
    }),
    ([version, newVersion, figures]) => ({
      ...(Option.isSome(version) ? { version: version.value } : {}),
      ...(Option.isSome(newVersion) ? { newVersion: newVersion.value } : {}),
      ...(Option.isSome(figures) ? { figures: figures.value } : {})
    })
  )
