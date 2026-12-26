import type { TrackerCheck, TrackerSetup, TrackerSetups } from "@quai/api"
import { tell, tellCount } from "../text.ts"
import type { Tone } from "../ui"

/** "3 followed · ratios read every hour", or what the page is for until Quai Home answered. */
export const trackersSubtitle = (setups: TrackerSetups | null) => {
  if (setups === null) {
    return tell("trackers.subtitle.loading")
  }
  const followed = setups.trackers.filter((setup) => setup.followed).length
  return tellCount("trackers.subtitle.followed", followed)
}

/** Where Prowlarr has its indexer: "Prowlarr indexer · enabled", or gone from it. */
const inProwlarr = (setup: TrackerSetup) => {
  if (setup.enabled === undefined) return tell("trackers.row.gone")
  return setup.enabled
    ? tell("trackers.row.enabled")
    : tell("trackers.row.disabled")
}

/** The row's subtitle: where it is in Prowlarr, and whether Quai can read it at all. */
export const trackerSubtitle = (setup: TrackerSetup) =>
  setup.tracker === undefined
    ? tell("trackers.row.unreadable", { indexer: inProwlarr(setup) })
    : inProwlarr(setup)

/** What a tracker's row says of its ratio, as a badge, with the whole message on hover. */
export interface TrackerState {
  readonly tone: Tone
  readonly label: string
  readonly hint?: string
}

const checkStates: Record<TrackerCheck["outcome"], (check: TrackerCheck) => TrackerState> = {
  ok: (check) => ({ tone: "ok", label: check.message }),
  refused: (check) => ({ tone: "danger", label: tell("trackers.state.refused"), hint: check.message }),
  // As the Services page's badges: a site that can't be reached is red, an answer Quai can't use amber.
  unreachable: (check) => ({
    tone: "danger",
    label: tell("trackers.state.unreachable"),
    hint: check.message
  }),
  failed: (check) => ({ tone: "warn", label: tell("trackers.state.failed"), hint: check.message })
}

/**
 * A followed tracker's state: its last check, "Checking…" until there is one, the failure of the
 * check itself (its text) when Quai Home couldn't answer it.
 */
export const trackerState = (
  setup: TrackerSetup,
  check: TrackerCheck | null,
  failure: string | null
): TrackerState => {
  if (!setup.followed) return { tone: "neutral", label: tell("trackers.state.notFollowed") }
  if (check !== null) return checkStates[check.outcome](check)
  if (failure !== null) return { tone: "danger", label: tell("trackers.state.failed"), hint: failure }
  return { tone: "neutral", label: tell("trackers.state.checking") }
}

/** The row's one action: follow it, edit its key, or close the form. */
export const trackerActionLabel = (setup: TrackerSetup, open: boolean) => {
  if (open) return tell("trackers.action.close")
  return setup.followed ? tell("trackers.action.edit") : tell("trackers.action.follow")
}

/** The key is never read back: a followed tracker's field only replaces it. */
export const keyPlaceholder = (setup: TrackerSetup) =>
  setup.followed
    ? tell("trackers.key.saved")
    : tell("trackers.key.paste")
