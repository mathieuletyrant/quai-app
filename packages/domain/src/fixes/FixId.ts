import { type FixService, PlannedDeletionServiceName } from "@quai/api"

/**
 * How a fix id is written, and read back: the only code that knows. A fix id names its problem
 * (`blocked-radarr-41`, `missing-movie-48`, `unmonitored-movie-51`, `missing-season-3-2`, `unmonitored-series-3`, `deletion-42`, `deletion-maintainerr-42`,
 * `low-ratio-c411`, `ratio-back-v3x`,
 * `removal-0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d01`), stays the same
 * while the problem lasts (what the user hid is kept under it) and tells which service to read
 * again to act on it.
 */

/** What a fix id names. */
export type FixRef =
  | { readonly _tag: "Blocked"; readonly service: "radarr" | "sonarr"; readonly queueId: number }
  | { readonly _tag: "MissingMovie"; readonly movieId: number }
  | { readonly _tag: "NotMonitoredMovie"; readonly movieId: number }
  | { readonly _tag: "MissingSeason"; readonly seriesId: number; readonly seasonNumber: number }
  | { readonly _tag: "NotMonitoredSeries"; readonly seriesId: number }
  | { readonly _tag: "Deletion"; readonly service: PlannedDeletionServiceName; readonly deletionId: number }
  | { readonly _tag: "Removal"; readonly downloadItemId: string }
  | { readonly _tag: "LowRatio"; readonly tracker: string }
  | { readonly _tag: "RatioBack"; readonly tracker: string }

/** A finished download the *arr won't import: its queue row. */
export const blocked = (service: "radarr" | "sonarr", queueId: number) => `blocked-${service}-${queueId}`

/** A movie without a source. */
export const missingMovie = (movieId: number) => `missing-movie-${movieId}`

/** A movie Radarr doesn't monitor, without a file. */
export const notMonitoredMovie = (movieId: number) => `unmonitored-movie-${movieId}`

/** A season's episodes without a source. */
export const missingSeason = (seriesId: number, seasonNumber: number) => `missing-season-${seriesId}-${seasonNumber}`

/** A series with aired episodes missing that Sonarr monitors none of. */
export const notMonitoredSeries = (seriesId: number) => `unmonitored-series-${seriesId}`

/** The service whose planned deletions' ids don't name it (`deletion`). */
const unnamedInDeletionIds: PlannedDeletionServiceName = "reclaimerr"

/**
 * A planned deletion, by its service's id of it. Reclaimerr's, the first Quai read, goes unnamed
 * (`deletion-42`: what a user hid before stays hidden); another service's names it
 * (`deletion-maintainerr-42`), two services giving the same number.
 */
export const deletion = (service: PlannedDeletionServiceName, deletionId: number) =>
  service === unnamedInDeletionIds ? `deletion-${deletionId}` : `deletion-${service}-${deletionId}`

/**
 * A download Cleanuparr is going to remove, by Cleanuparr's id of it (a UUID, lowercase): stable
 * while it is struck, and fit for a home document's key, which a download id isn't always.
 */
export const removal = (downloadItemId: string) => `removal-${downloadItemId.toLowerCase()}`

/** A tracker whose ratio is under the home's threshold. */
export const lowRatio = (tracker: string) => `low-ratio-${tracker}`

/** A tracker Quai disabled whose ratio is back. */
export const ratioBack = (tracker: string) => `ratio-back-${tracker}`

const deletionPattern = new RegExp(
  `^deletion-(?:(${
    PlannedDeletionServiceName.literals.filter((service) => service !== unnamedInDeletionIds).join("|")
  })-)?(\\d+)$`
)

/** What an id names; undefined for an id Quai never made. */
export const parse = (id: string): FixRef | undefined => {
  const blockedId = /^blocked-(radarr|sonarr)-(\d+)$/.exec(id)
  if (blockedId !== null) {
    return { _tag: "Blocked", service: blockedId[1] as "radarr" | "sonarr", queueId: Number(blockedId[2]) }
  }
  const movie = /^missing-movie-(\d+)$/.exec(id)
  if (movie !== null) return { _tag: "MissingMovie", movieId: Number(movie[1]) }
  const unmonitored = /^unmonitored-movie-(\d+)$/.exec(id)
  if (unmonitored !== null) return { _tag: "NotMonitoredMovie", movieId: Number(unmonitored[1]) }
  const season = /^missing-season-(\d+)-(\d+)$/.exec(id)
  if (season !== null) return { _tag: "MissingSeason", seriesId: Number(season[1]), seasonNumber: Number(season[2]) }
  const unmonitoredSeries = /^unmonitored-series-(\d+)$/.exec(id)
  if (unmonitoredSeries !== null) return { _tag: "NotMonitoredSeries", seriesId: Number(unmonitoredSeries[1]) }
  const planned = deletionPattern.exec(id)
  if (planned !== null) {
    return {
      _tag: "Deletion",
      service: (planned[1] ?? unnamedInDeletionIds) as PlannedDeletionServiceName,
      deletionId: Number(planned[2])
    }
  }
  const low = /^low-ratio-([a-z0-9][a-z0-9-]{0,39})$/.exec(id)
  if (low !== null) return { _tag: "LowRatio", tracker: low[1]! }
  const back = /^ratio-back-([a-z0-9][a-z0-9-]{0,39})$/.exec(id)
  if (back !== null) return { _tag: "RatioBack", tracker: back[1]! }
  const removed = /^removal-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(id)
  return removed === null ? undefined : { _tag: "Removal", downloadItemId: removed[1]! }
}

/** The service a fix id belongs to, so acting on one reads only that service again. */
export const serviceOf = (id: string): FixService | undefined => {
  const ref = parse(id)
  switch (ref?._tag) {
    case undefined:
      return undefined
    case "Blocked":
      return ref.service
    case "MissingMovie":
    case "NotMonitoredMovie":
      return "radarr"
    case "MissingSeason":
    case "NotMonitoredSeries":
      return "sonarr"
    case "Deletion":
      return ref.service
    case "Removal":
      return "cleanuparr"
    case "LowRatio":
    case "RatioBack":
      return "prowlarr"
  }
}
