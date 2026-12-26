import { type EpisodeChoice, FixFailed, InvalidFix, say, sayCount, type UnmonitoredSeason } from "@quai/api"
import { Effect, Option, Result } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import {
  echoed,
  epochSeconds,
  fileOf,
  grabbedSince,
  isImportBlocked,
  knownYear,
  latestGrabs,
  posterOf,
  queueMessages,
  QueuePage,
  type QueueRecord
} from "../integrations/arr.ts"
import { readJson } from "../integrations/Integration.ts"
import {
  deleteSeries,
  episodeCode,
  episodeLabel,
  episodesPath,
  episodesRead,
  type MissingEpisode,
  monitorSeasonsOf,
  searchSeason,
  type SonarrEpisode,
  SonarrEpisodes,
  SonarrGrabs,
  sonarrGrabsRead,
  SonarrMissing,
  sonarrMissingPath,
  sonarrQueuePath,
  type SonarrSeries,
  sonarrSeriesRead
} from "../integrations/sonarr.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { type Detected, noSourceAfterMs } from "./Detected.ts"
import * as FixId from "./FixId.ts"
import {
  type ImportCommandFile,
  importFileOf,
  type ImportInput,
  type MediaFixes,
  type QueuedMedia
} from "./MediaFixes.ts"
import { grabsLookedBackFrom, slowly } from "./WorkedOut.ts"

/** What a series' problem acts on: its blocked download, or a season's episodes without a source. */
export type SeriesTarget =
  | {
    readonly kind: "series"
    readonly _tag: "Queue"
    readonly queueId: number
    readonly downloadId: string | undefined
    readonly seriesId: number | undefined
    readonly seasonNumber: number | undefined
  }
  | {
    readonly kind: "series"
    readonly _tag: "Missing"
    readonly seriesId: number
    readonly seasonNumber: number
    readonly episodeIds: ReadonlyArray<number>
  }
  | {
    readonly kind: "series"
    readonly _tag: "NotMonitored"
    readonly seriesId: number
    /** The seasons with aired episodes missing: those Monitor may take. */
    readonly seasons: ReadonlyArray<number>
  }

/** A download in Sonarr's queue (one row per episode): its series and episodes, or the release when Sonarr doesn't know them. */
export const queuedEpisodes = (records: ReadonlyArray<QueueRecord>): QueuedMedia => {
  const record = records[0]
  const series = record?.series
  // Its id only with its series: a release Sonarr couldn't place has no title to open.
  const seriesId = series === undefined ? undefined : record?.seriesId ?? undefined
  const episodes = records.flatMap((entry) => entry.episode === undefined ? [] : [entry.episode])
  return {
    title: series === undefined
      ? record?.title ?? say({ en: "Unknown download", fr: "Téléchargement inconnu" })
      : episodeLabel(series.title, episodes),
    year: knownYear(series?.year),
    posterUrl: posterOf(series?.images),
    libraryId: seriesId === undefined ? undefined : LibraryId.series(seriesId),
    messages: [...new Set(records.flatMap(queueMessages))]
  }
}

/** Sonarr's queue, with the series and episodes. */
export const sonarrQueue: Read<typeof QueuePage.Type> = { service: "sonarr", path: sonarrQueuePath, schema: QueuePage }

/** A finished download Sonarr won't import. Import anyway needs the series: then the episode can be chosen. */
export const blockedEpisodes = (record: QueueRecord): Detected<SeriesTarget> => {
  const { title, year, posterUrl, messages } = queuedEpisodes([record])
  const series = record.series
  const since = epochSeconds(record.added)
  const seriesId = record.seriesId ?? undefined
  return {
    fix: {
      id: FixId.blocked("sonarr", record.id),
      kind: "importBlocked",
      service: "sonarr",
      title,
      ...(year === undefined ? {} : { year }),
      ...(posterUrl === undefined ? {} : { posterUrl }),
      reason: messages[0] ?? say({ en: "Waiting for a manual import", fr: "En attente d'un import manuel" }),
      ...(since === undefined ? {} : { since }),
      actions: seriesId !== undefined && series !== undefined ? ["importAnyway", "remove"] : ["remove"],
      download: {
        release: record.title ?? "",
        messages,
        ...(record.downloadClient ? { downloadClient: record.downloadClient } : {})
      }
    },
    target: {
      kind: "series",
      _tag: "Queue",
      queueId: record.id,
      downloadId: record.downloadId ?? undefined,
      seriesId,
      seasonNumber: record.seasonNumber ?? record.episode?.seasonNumber ?? undefined
    }
  }
}

/**
 * Aired, monitored episodes still without a file, with nothing in the queue and no grab since they
 * aired (or since the series was added, when later), for over 2 hours. Grouped by season: one
 * problem per series and season, searched for together.
 */
export const episodesWithoutSource = (
  missing: ReadonlyArray<MissingEpisode>,
  queue: ReadonlyArray<QueueRecord>,
  grabs: typeof SonarrGrabs.Type,
  nowMs: number
): ReadonlyArray<Detected<SeriesTarget>> => {
  const queued = new Set(
    queue.flatMap((record) => record.episodeId === undefined || record.episodeId === null ? [] : [record.episodeId])
  )
  const grabbed = latestGrabs(grabs, (grab) => grab.episodeId)
  const seasons = new Map<string, { since: number; aired: boolean; episodes: Array<MissingEpisode> }>()
  for (const episode of missing) {
    if (
      episode.hasFile === true || episode.monitored === false || episode.series === undefined || queued.has(episode.id)
    ) continue
    const aired = epochSeconds(episode.airDateUtc)
    const added = epochSeconds(episode.series.added)
    if (aired === undefined) continue
    const since = added === undefined ? aired : Math.max(added, aired)
    if (nowMs - since * 1000 < noSourceAfterMs) continue
    if (grabbedSince(grabbed, episode.id, since)) continue
    const key = `${episode.seriesId}-${episode.seasonNumber}`
    const season = seasons.get(key) ?? { since, aired: since === aired, episodes: [] }
    season.episodes.push(episode)
    if (since < season.since) seasons.set(key, { ...season, since, aired: since === aired })
    else seasons.set(key, season)
  }
  return [...seasons.values()].map(({ since, aired, episodes }): Detected<SeriesTarget> => {
    const sorted = [...episodes].sort((left, right) => left.episodeNumber - right.episodeNumber)
    const first = sorted[0]!
    const series = first.series!
    const year = knownYear(series.year)
    const posterUrl = posterOf(series.images)
    return {
      fix: {
        id: FixId.missingSeason(first.seriesId, first.seasonNumber),
        kind: "noSource",
        service: "sonarr",
        title: episodeLabel(series.title, sorted),
        ...(year === undefined ? {} : { year }),
        ...(posterUrl === undefined ? {} : { posterUrl }),
        reason: aired
          ? say({ en: "No release grabbed since it aired", fr: "Aucune release récupérée depuis sa diffusion" })
          : say({
            en: "No release grabbed since the series was added",
            fr: "Aucune release récupérée depuis l'ajout de la série"
          }),
        since,
        actions: ["searchReleases", "ignoreAndWait"],
        missing: { episodes: sorted.map((episode) => episodeCode(episode.seasonNumber, episode.episodeNumber)) }
      },
      target: {
        kind: "series",
        _tag: "Missing",
        seriesId: first.seriesId,
        seasonNumber: first.seasonNumber,
        episodeIds: sorted.map((episode) => episode.id)
      }
    }
  })
}

/**
 * A series nothing downloads: not monitored itself, with a season (specials aside) that has fewer
 * files than episodes. Its episodes are read next, to count the aired ones. A monitored series is
 * followed, even with no season monitored (watched ones let go, waiting for the next).
 */
export const unmonitoredCandidate = (show: SonarrSeries): boolean =>
  show.monitored === false &&
  (show.seasons ?? []).some((season) =>
    season.seasonNumber > 0 &&
    (season.statistics?.episodeFileCount ?? 0) < (season.statistics?.totalEpisodeCount ?? 0)
  )

/** Its seasons with aired episodes without a file nor in the queue, specials aside: how many each. */
export const unmonitoredSeasons = (
  episodes: ReadonlyArray<SonarrEpisode>,
  queued: ReadonlySet<number>,
  nowMs: number
): ReadonlyArray<UnmonitoredSeason> => {
  const missing = new Map<number, number>()
  for (const episode of episodes) {
    const aired = epochSeconds(episode.airDateUtc)
    if (episode.seasonNumber === 0 || episode.hasFile === true || queued.has(episode.id)) continue
    if (aired === undefined || aired * 1000 > nowMs) continue
    missing.set(episode.seasonNumber, (missing.get(episode.seasonNumber) ?? 0) + 1)
  }
  return [...missing.entries()]
    .sort(([left], [right]) => left - right)
    .map(([seasonNumber, missingEpisodes]) => ({ seasonNumber, missingEpisodes }))
}

/**
 * Series with aired episodes missing that nothing downloads (`unmonitoredCandidate`): one problem
 * per series, its seasons to choose from when monitoring it.
 */
export const seriesNotMonitored = (
  shows: ReadonlyArray<SonarrSeries>,
  episodesOf: ReadonlyMap<number, ReadonlyArray<SonarrEpisode>>,
  queue: ReadonlyArray<QueueRecord>,
  nowMs: number
): ReadonlyArray<Detected<SeriesTarget>> => {
  const queued = new Set(
    queue.flatMap((record) => record.episodeId === undefined || record.episodeId === null ? [] : [record.episodeId])
  )
  return shows.flatMap((show): ReadonlyArray<Detected<SeriesTarget>> => {
    const seasons = unmonitoredSeasons(episodesOf.get(show.id) ?? [], queued, nowMs)
    if (seasons.length === 0) return []
    const missing = seasons.reduce((total, season) => total + season.missingEpisodes, 0)
    const year = knownYear(show.year)
    const posterUrl = posterOf(show.images)
    const since = epochSeconds(show.added)
    return [{
      fix: {
        id: FixId.notMonitoredSeries(show.id),
        kind: "notMonitored",
        service: "sonarr",
        title: show.title,
        ...(year === undefined ? {} : { year }),
        ...(posterUrl === undefined ? {} : { posterUrl }),
        reason: sayCount(missing, {
          en: [
            "Not monitored: Sonarr won't download its 1 missing episode",
            `Not monitored: Sonarr won't download its ${missing} missing episodes`
          ],
          fr: [
            "Non surveillée\u00a0: Sonarr ne téléchargera pas son épisode manquant",
            `Non surveillée\u00a0: Sonarr ne téléchargera pas ses ${missing} épisodes manquants`
          ]
        }),
        ...(since === undefined ? {} : { since }),
        actions: ["monitor", "delete", "letGo"],
        seasons: [...seasons]
      },
      target: {
        kind: "series",
        _tag: "NotMonitored",
        seriesId: show.id,
        seasons: seasons.map((season) => season.seasonNumber)
      }
    }]
  })
}

/** The series nothing downloads, with their episodes; None when one of the reads didn't answer. */
const readNotMonitored = (reads: HomeReads["Service"], shows: ReadonlyArray<SonarrSeries>) =>
  Effect.map(
    Effect.forEach(
      shows.filter(unmonitoredCandidate),
      (show) => Effect.map(reads.read(episodesRead(show.id)), Option.map((episodes) => [show, episodes] as const)),
      { concurrency: 4 }
    ),
    (found) =>
      Option.map(Option.all(found), (pairs) => ({
        shows: pairs.map(([show]) => show),
        episodesOf: new Map(pairs.map(([show, episodes]) => [show.id, episodes]))
      }))
  )

/** Monitoring a series' seasons chosen, among those with aired episodes missing, then searching each. */
export const monitorSeasons = (
  target: { readonly seriesId: number; readonly seasons: ReadonlyArray<number> },
  seasons: ReadonlyArray<number>
): Result.Result<ReadonlyArray<CallRequest>, InvalidFix> => {
  if (seasons.length === 0) {
    return Result.fail(
      new InvalidFix({
        message: say({ en: "Choose the seasons to monitor", fr: "Choisissez les saisons à surveiller" })
      })
    )
  }
  const offered = new Set(target.seasons)
  const other = seasons.find((season) => !offered.has(season))
  if (other !== undefined) {
    return Result.fail(
      new InvalidFix({
        message: say({
          en: `Season ${other} has no aired episode missing`,
          fr: `Aucun épisode diffusé ne manque à la saison ${other}`
        })
      })
    )
  }
  const chosen = [...new Set(seasons)].sort((left, right) => left - right)
  return Result.succeed([
    monitorSeasonsOf(target.seriesId, chosen),
    ...chosen.map((seasonNumber) => searchSeason(target.seriesId, seasonNumber))
  ])
}

/**
 * Each file is the episodes chosen for it, among those without a file and in one season; else the
 * episodes Sonarr matched, none of which has a file yet.
 */
export const episodeImportFiles = (
  { assignments, choices, downloadId, rows, target }: ImportInput<SeriesTarget>
): Result.Result<ReadonlyArray<ImportCommandFile>, InvalidFix> => {
  const seriesId = target.seriesId
  if (seriesId === undefined) {
    return Result.fail(
      new InvalidFix({
        message: say({
          en: "Sonarr doesn't know which series this is",
          fr: "Sonarr ne sait pas de quelle série il s'agit"
        })
      })
    )
  }
  const chosen = new Map(assignments.map((assignment) => [assignment.file, assignment.episodeIds]))
  const freeById = new Map(choices.map((episode) => [episode.id, episode]))
  const files: Array<ImportCommandFile> = []
  for (const row of rows) {
    const file = fileOf(row)
    const picked = chosen.get(file)
    if (picked !== undefined) {
      const episodes = picked.map((episodeId) => freeById.get(episodeId))
      if (episodes.some((episode) => episode === undefined)) {
        return Result.fail(
          new InvalidFix({
            message: say({
              en: `Choose episodes of this series that have no file yet for ${file}`,
              fr: `Choisissez pour ${file} des épisodes de cette série qui n'ont pas encore de fichier`
            })
          })
        )
      }
      const seasons = new Set(episodes.map((episode) => episode!.seasonNumber))
      if (seasons.size !== 1) {
        return Result.fail(
          new InvalidFix({
            message: say({
              en: `The episodes chosen for ${file} must be in one season`,
              fr: `Les épisodes choisis pour ${file} doivent être dans une seule saison`
            })
          })
        )
      }
      files.push({
        path: row.path!,
        seriesId,
        seasonNumber: [...seasons][0]!,
        episodeIds: [...picked],
        downloadId,
        ...echoed(row)
      })
      continue
    }
    const matched = row.episodes ?? []
    if (matched.length === 0) {
      return Result.fail(
        new InvalidFix({
          message: say({ en: `Choose the episode for ${file}`, fr: `Choisissez l'épisode pour ${file}` })
        })
      )
    }
    if (matched.some((episode) => episode.hasFile === true)) {
      return Result.fail(
        new InvalidFix({
          message: say({
            en: `${file} matches an episode that already has a file`,
            fr: `${file} correspond à un épisode qui a déjà un fichier`
          })
        })
      )
    }
    files.push({
      path: row.path!,
      seriesId: row.series?.id ?? seriesId,
      seasonNumber: matched[0]!.seasonNumber,
      episodeIds: matched.map((episode) => episode.id),
      downloadId,
      ...echoed(row)
    })
  }
  return Result.succeed(files)
}

/** The To fix list's series: Sonarr's. */
export const series: MediaFixes<SeriesTarget> = {
  kind: "series",
  service: "sonarr",
  queue: sonarrQueue,
  queued: queuedEpisodes,
  detect: (reads, nowMs) =>
    Effect.gen(function*() {
      const [queuePage, { values }] = yield* Effect.all([
        reads.read(sonarrQueue),
        // What's missing, the grabs and the library move least: read as old as To fix allows.
        slowly(reads.all({
          missing: { service: "sonarr", path: sonarrMissingPath, schema: SonarrMissing },
          grabs: sonarrGrabsRead(grabsLookedBackFrom(nowMs)),
          series: sonarrSeriesRead
        }))
      ], { concurrency: "unbounded" })
      // The rules need every read, the episodes of the series nothing downloads too.
      const read = Option.all([queuePage, values.missing, values.grabs, values.series])
      if (Option.isNone(read)) return Option.none()
      const [queue, missing, grabs, shows] = read.value
      const notMonitored = yield* slowly(readNotMonitored(reads, shows))
      return Option.map(notMonitored, ({ episodesOf, shows: candidates }) => [
        ...queue.records.filter(isImportBlocked).map(blockedEpisodes),
        ...episodesWithoutSource(missing.records, queue.records, grabs, nowMs),
        ...seriesNotMonitored(candidates, episodesOf, queue.records, nowMs)
      ])
    }),
  importHints: (target) =>
    target.seriesId === undefined
      ? ""
      : `&seriesId=${target.seriesId}${
        target.seasonNumber === undefined ? "" : `&seasonNumber=${target.seasonNumber}`
      }`,
  importFile: (row) => {
    const episodes = row.episodes ?? []
    return importFileOf(
      row,
      episodes.map((episode) => episodeCode(episode.seasonNumber, episode.episodeNumber)),
      episodes.length === 0
    )
  },
  // The series' episodes without a file: the only ones a file may be imported as.
  choices: (reads, target) =>
    target.seriesId === undefined
      ? Effect.succeed([])
      : Effect.map(
        reads.write({ service: "sonarr", method: "GET", path: episodesPath(target.seriesId) }, (message) =>
          new FixFailed({ message })),
        (body): ReadonlyArray<EpisodeChoice> =>
          Option.getOrElse(readJson(SonarrEpisodes, body), () => [])
            .filter((episode) =>
              episode.hasFile !== true && episode.seasonNumber > 0
            )
            .sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber)
            .map((episode) => ({
              id: episode.id,
              seasonNumber: episode.seasonNumber,
              episodeNumber: episode.episodeNumber,
              ...(episode.title === undefined ? {} : { title: episode.title })
            }))
      ),
  importFiles: episodeImportFiles,
  monitor: monitorSeasons,
  // Its files, if any, stay on disk.
  delete: (target) => [deleteSeries(target.seriesId, { files: false })]
}
