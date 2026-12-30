import type { Fix, PlannedDeletionServiceName, TrackerId } from "@quai/api"
import type { MovieTarget } from "./movies.ts"
import type { SeriesTarget } from "./series.ts"

/** A planned deletion: what its service is going to delete, by that service's id of it. */
export interface DeletionTarget {
  readonly kind: "deletion"
  readonly service: PlannedDeletionServiceName
  readonly deletionId: number
  /** The media server's id of what goes: what a service that acts on it by that id keeps it by. */
  readonly mediaServerId?: string | undefined
  /** The Radarr movie or the Sonarr series it is, when found: the title its Upcoming row opens. */
  readonly libraryId?: string | undefined
}

/** A download Cleanuparr is going to remove from a queue: the one it struck, and the *arr's id of it. */
export interface RemovalTarget {
  readonly kind: "removal"
  readonly downloadItemId: string
  readonly downloadId: string
  /** The Radarr movie or the Sonarr series it downloads, when the *arr knows it: the title its Upcoming row opens. */
  readonly libraryId?: string | undefined
}

/** A tracker whose indexer Quai disables or enables again. */
export interface TrackerTarget {
  readonly kind: "tracker"
  readonly tracker: TrackerId
}

/** What a fix acts on, kept next to it while the request lasts (never stored, never sent). */
export type FixTarget = MovieTarget | SeriesTarget | DeletionTarget | RemovalTarget | TrackerTarget

/** A problem a rule found, and what its fix acts on. */
export interface Detected<T = FixTarget> {
  readonly fix: Fix
  readonly target: T
}

/** A missing title waits this long for a grab before it's a problem. */
export const noSourceAfterMs = 2 * 3600_000

/** A missing title is a problem for this long: still without a release after it, it is only wanted. */
export const noSourceForMs = 30 * 86_400_000

/** Whether a title missing since then (epoch seconds) is in the days when no grab is a problem. */
export const withoutSourceFor = (since: number, nowMs: number): boolean => {
  const waited = nowMs - since * 1000
  return waited >= noSourceAfterMs && waited < noSourceForMs
}
