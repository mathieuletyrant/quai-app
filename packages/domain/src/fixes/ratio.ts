import {
  defaultRatioThreshold,
  type Fix,
  type FixSettings,
  ratioBackMargin,
  say,
  sayNumber,
  type TrackerId
} from "@quai/api"
import type { ProwlarrIndexer } from "../integrations/indexerAlert.ts"
import type { TrackerStatus } from "../trackers/RatioReadings.ts"
import type { TrackerAdapter } from "../trackers/TrackerAdapter.ts"
import { indexerOf } from "../trackers/TrackerIndexers.ts"
import type { Detected, TrackerTarget } from "./Detected.ts"
import * as FixId from "./FixId.ts"

/** What the ratio fixes are worked out from: no call to a tracker, the last readings kept. */
export interface RatioInput {
  /** The trackers followed. */
  readonly followed: ReadonlyArray<TrackerAdapter>
  readonly statuses: ReadonlyMap<TrackerId, TrackerStatus>
  /** Prowlarr's indexers. */
  readonly indexers: ReadonlyArray<ProwlarrIndexer>
  readonly thresholds: FixSettings["ratioThresholds"]
  /** The trackers Quai disabled, and when (epoch milliseconds). */
  readonly disabled: ReadonlyMap<TrackerId, number>
}

/** A tracker's Low ratio threshold: the home's, else the tracker's own warning, else 1. */
export const thresholdOf = (
  tracker: TrackerId,
  status: TrackerStatus | undefined,
  thresholds: FixSettings["ratioThresholds"]
): number =>
  thresholds?.find((entry) => entry.tracker === tracker)?.threshold ?? status?.warning ?? defaultRatioThreshold

const ratioFix = (
  kind: "lowRatio" | "ratioBack",
  adapter: TrackerAdapter,
  details: {
    readonly ratio: number
    readonly threshold: number
    readonly warning?: number
    readonly disabledAt?: number
  }
): Detected<TrackerTarget> => {
  // Two decimals, as Quai shows a ratio everywhere, with each language's decimal mark.
  const ratio = sayNumber(details.ratio, 2)
  const under = sayNumber(details.threshold, 2)
  const over = sayNumber(details.threshold + ratioBackMargin, 2)
  const reason = kind === "lowRatio"
    ? say({
      en: `${adapter.name}'s ratio is ${ratio}, under ${under}`,
      fr: `Le ratio de ${adapter.name} est de ${ratio}, sous ${under}`
    })
    : say({
      en: `${adapter.name}'s ratio is back to ${ratio}, over ${over}`,
      fr: `Le ratio de ${adapter.name} est revenu à ${ratio}, au-dessus de ${over}`
    })
  const fix: Fix = {
    id: kind === "lowRatio" ? FixId.lowRatio(adapter.id) : FixId.ratioBack(adapter.id),
    kind,
    service: "prowlarr",
    title: adapter.name,
    reason,
    ...(details.disabledAt === undefined ? {} : { since: Math.floor(details.disabledAt / 1000) }),
    actions: [kind === "lowRatio" ? "disable" : "enable"],
    ratio: {
      tracker: adapter.id,
      ratio: details.ratio,
      threshold: details.threshold,
      ...(details.warning === undefined ? {} : { trackerWarning: details.warning }),
      ...(details.disabledAt === undefined ? {} : { disabledAt: details.disabledAt })
    }
  }
  return { fix, target: { kind: "tracker", tracker: adapter.id } }
}

/** One tracker's fix, if any: its last ratio read (not a stale one), against its threshold. */
const trackerFix = (adapter: TrackerAdapter, input: RatioInput): Detected<TrackerTarget> | undefined => {
  const status = input.statuses.get(adapter.id)
  const indexer = indexerOf(adapter.id, input.indexers)
  // Not read last time: the ratio may be old, nothing is decided on it. No indexer: nothing to act on.
  if (status?.ratio === undefined || status.notRead !== undefined || indexer === undefined) return undefined
  const threshold = thresholdOf(adapter.id, status, input.thresholds)
  const details = {
    ratio: status.ratio,
    threshold,
    ...(status.warning === undefined ? {} : { warning: status.warning })
  }
  const enabled = indexer.enable !== false
  if (enabled) return status.ratio < threshold ? ratioFix("lowRatio", adapter, details) : undefined
  // Disabled by hand: it stays as the user left it.
  const disabledAt = input.disabled.get(adapter.id)
  if (disabledAt === undefined || status.ratio < threshold + ratioBackMargin) return undefined
  return ratioFix("ratioBack", adapter, { ...details, disabledAt })
}

/**
 * The ratio fixes: Low ratio, a tracker whose last ratio is under its threshold, its indexer still
 * enabled (Disable); Ratio back, a tracker Quai disabled whose ratio is back over its threshold by
 * `ratioBackMargin`, so it doesn't come and go (Enable).
 */
export const ratioFixes = (input: RatioInput): ReadonlyArray<Detected<TrackerTarget>> =>
  input.followed.flatMap((adapter) => {
    const found = trackerFix(adapter, input)
    return found === undefined ? [] : [found]
  })
