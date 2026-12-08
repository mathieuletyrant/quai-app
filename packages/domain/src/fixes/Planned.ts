import type { HomeOffline } from "@quai/api"
import { Effect, Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import { epochSeconds, type QueueRecord } from "../integrations/arr.ts"
import {
  queueCleanerJobRead,
  queuedByDownload,
  settingsRead,
  slowRulesRead,
  stallRulesRead,
  strikesRead,
  struckDownloads,
  stuckRemovals
} from "../integrations/cleanuparr.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { isMovie, type PlannedCandidate, plannedDeletionFixes } from "../integrations/reclaimerr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"
import type { Detected } from "./Detected.ts"
import { movies } from "./movies.ts"
import { series } from "./series.ts"
import { slowly } from "./WorkedOut.ts"

/**
 * What the services plan on their own, read by the To fix list (Upcoming shows them from its working
 * out): the deletions Reclaimerr plans and the downloads Cleanuparr's queue cleaner removes at its
 * next strike.
 */

/**
 * Reclaimerr gives no poster: its planned deletions take theirs from the Radarr movie or Sonarr
 * series they are, read only when one is planned. A library that can't be read leaves the deletion
 * without a poster; Quai Home gone offline fails, like every other read.
 */
export const deletionsWithPosters = (reads: HomeReads["Service"], planned: ReadonlyArray<PlannedCandidate>) =>
  Effect.gen(function*(): Effect.fn.Return<ReadonlyArray<Detected>, HomeOffline> {
    if (planned.length === 0) return []
    // The libraries, for their posters, move least: read as old as To fix allows.
    const { values } = yield* slowly(reads.all({
      movies: planned.some((entry) => isMovie(entry.candidate)) ? radarrMoviesRead : null,
      series: planned.some((entry) => !isMovie(entry.candidate)) ? sonarrSeriesRead : null
    }, { optional: ["movies", "series"] }))
    return plannedDeletionFixes(planned, {
      movies: Option.getOrUndefined(values.movies),
      series: Option.getOrUndefined(values.series)
    })
  })

/**
 * Cleanuparr's stuck removals: its strikes, limits and next run, then, when a download is struck,
 * the queues of the *arr that hold it (its title and poster; one no queue has is gone). None when
 * Cleanuparr didn't answer; a queue that can't be read leaves its downloads out.
 */
export const stuckRemovalsRead = (reads: HomeReads["Service"]) =>
  Effect.gen(function*(): Effect.fn.Return<Option.Option<ReadonlyArray<Detected>>, HomeOffline> {
    const [{ values }, rules] = yield* Effect.all([
      reads.all({ strikes: strikesRead, job: queueCleanerJobRead }, { optional: ["job"] }),
      // Its settings and rules move least: read as old as To fix allows.
      slowly(reads.all({ settings: settingsRead, stallRules: stallRulesRead, slowRules: slowRulesRead }))
    ], { concurrency: "unbounded" })
    const needed = Option.all([values.strikes, rules.values.settings, rules.values.stallRules, rules.values.slowRules])
    if (Option.isNone(needed)) return Option.none()
    const [strikes, settings, stallRules, slowRules] = needed.value
    if (struckDownloads({ downloads: strikes.items, settings }).length === 0) return Option.some([])
    const reached = yield* reads.services
    const queues = yield* Effect.forEach([movies, series] as const, (adapter) => {
      const queued = adapter.queued
      return reached.includes(adapter.service)
        ? Effect.map(
          reads.read(adapter.queue),
          (page) => ({
            queued,
            records: Option.match(page, { onNone: () => [], onSome: (queuePage) => queuePage.records })
          })
        )
        : Effect.succeed({ queued, records: [] as ReadonlyArray<QueueRecord> })
    }, { concurrency: "unbounded" })
    const job = Option.getOrUndefined(values.job)
    return Option.some(stuckRemovals({
      downloads: strikes.items,
      settings,
      stallRules,
      slowRules,
      nextRunAt: epochSeconds(job?.nextRunTime ?? undefined),
      queued: queuedByDownload(queues)
    }))
  })
