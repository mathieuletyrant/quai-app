import type { TrackerCheck, TrackerSetup, TrackerSetups } from "@quai/api"
import type { Tone } from "../ui"

/** "3 followed · ratios read every hour", or what the page is for until Quai Home answered. */
export const trackersSubtitle = (setups: TrackerSetups | null) =>
  setups === null
    ? "Each tracker's ratio, read with your account's key"
    : `${setups.trackers.filter((setup) => setup.followed).length} followed · ratios read every hour`

/** Where Prowlarr has its indexer: "Prowlarr indexer · enabled", or gone from it. */
const inProwlarr = (setup: TrackerSetup) =>
  setup.enabled === undefined
    ? "Not in Prowlarr any more"
    : `Prowlarr indexer · ${setup.enabled ? "enabled" : "disabled"}`

/** The row's subtitle: where it is in Prowlarr, and whether Quai can read it at all. */
export const trackerSubtitle = (setup: TrackerSetup) =>
  setup.tracker === undefined ? `${inProwlarr(setup)} · Quai can't read this tracker yet` : inProwlarr(setup)

/** What a tracker's row says of its ratio, as a badge, with the whole message on hover. */
export interface TrackerState {
  readonly tone: Tone
  readonly label: string
  readonly hint?: string
}

const checkStates: Record<TrackerCheck["outcome"], (check: TrackerCheck) => TrackerState> = {
  ok: (check) => ({ tone: "ok", label: check.message }),
  refused: (check) => ({ tone: "danger", label: "Key refused", hint: check.message }),
  // As the Services page's badges: a site that can't be reached is red, an answer Quai can't use amber.
  unreachable: (check) => ({ tone: "danger", label: "Unreachable", hint: check.message }),
  failed: (check) => ({ tone: "warn", label: "Error", hint: check.message })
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
  if (!setup.followed) return { tone: "neutral", label: "Not followed" }
  if (check !== null) return checkStates[check.outcome](check)
  if (failure !== null) return { tone: "danger", label: "Error", hint: failure }
  return { tone: "neutral", label: "Checking…" }
}

/** The row's one action: follow it, edit its key, or close the form. */
export const trackerActionLabel = (setup: TrackerSetup, open: boolean) => {
  if (open) return "Close"
  return setup.followed ? "Edit" : "Follow"
}

/** The key is never read back: a followed tracker's field only replaces it. */
export const keyPlaceholder = (setup: TrackerSetup) =>
  setup.followed ? "Saved · type a new one to replace it" : "Paste it here"
