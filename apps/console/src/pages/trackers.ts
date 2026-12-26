import type { TrackerCheck, TrackerSetup, TrackerSetups } from "@quai/api"
import { tell, tellCount } from "../text.ts"
import type { Tone } from "../ui"

/** "3 followed · ratios read every hour", or what the page is for until Quai Home answered. */
export const trackersSubtitle = (setups: TrackerSetups | null) => {
  if (setups === null) {
    return tell({
      en: "Each tracker's ratio, read with your account's key",
      fr: "Le ratio de chaque tracker, lu avec la clé de votre compte"
    })
  }
  const followed = setups.trackers.filter((setup) => setup.followed).length
  const english = `${followed} followed · ratios read every hour`
  return tellCount(followed, {
    en: [english, english],
    fr: [`${followed} suivi · ratios lus toutes les heures`, `${followed} suivis · ratios lus toutes les heures`]
  })
}

/** Where Prowlarr has its indexer: "Prowlarr indexer · enabled", or gone from it. */
const inProwlarr = (setup: TrackerSetup) => {
  if (setup.enabled === undefined) return tell({ en: "Not in Prowlarr any more", fr: "N'est plus dans Prowlarr" })
  return setup.enabled
    ? tell({ en: "Prowlarr indexer · enabled", fr: "Indexeur Prowlarr · activé" })
    : tell({ en: "Prowlarr indexer · disabled", fr: "Indexeur Prowlarr · désactivé" })
}

/** The row's subtitle: where it is in Prowlarr, and whether Quai can read it at all. */
export const trackerSubtitle = (setup: TrackerSetup) =>
  setup.tracker === undefined
    ? tell({
      en: `${inProwlarr(setup)} · Quai can't read this tracker yet`,
      fr: `${inProwlarr(setup)} · Quai ne sait pas encore lire ce tracker`
    })
    : inProwlarr(setup)

/** What a tracker's row says of its ratio, as a badge, with the whole message on hover. */
export interface TrackerState {
  readonly tone: Tone
  readonly label: string
  readonly hint?: string
}

const checkStates: Record<TrackerCheck["outcome"], (check: TrackerCheck) => TrackerState> = {
  ok: (check) => ({ tone: "ok", label: check.message }),
  refused: (check) => ({ tone: "danger", label: tell({ en: "Key refused", fr: "Clé refusée" }), hint: check.message }),
  // As the Services page's badges: a site that can't be reached is red, an answer Quai can't use amber.
  unreachable: (check) => ({
    tone: "danger",
    label: tell({ en: "Unreachable", fr: "Injoignable" }),
    hint: check.message
  }),
  failed: (check) => ({ tone: "warn", label: tell({ en: "Error", fr: "Erreur" }), hint: check.message })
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
  if (!setup.followed) return { tone: "neutral", label: tell({ en: "Not followed", fr: "Non suivi" }) }
  if (check !== null) return checkStates[check.outcome](check)
  if (failure !== null) return { tone: "danger", label: tell({ en: "Error", fr: "Erreur" }), hint: failure }
  return { tone: "neutral", label: tell({ en: "Checking…", fr: "Vérification…" }) }
}

/** The row's one action: follow it, edit its key, or close the form. */
export const trackerActionLabel = (setup: TrackerSetup, open: boolean) => {
  if (open) return tell({ en: "Close", fr: "Fermer" })
  return setup.followed ? tell({ en: "Edit", fr: "Modifier" }) : tell({ en: "Follow", fr: "Suivre" })
}

/** The key is never read back: a followed tracker's field only replaces it. */
export const keyPlaceholder = (setup: TrackerSetup) =>
  setup.followed
    ? tell({
      en: "Saved · type a new one to replace it",
      fr: "Enregistrée · saisissez-en une nouvelle pour la remplacer"
    })
    : tell({ en: "Paste it here", fr: "Collez-la ici" })
