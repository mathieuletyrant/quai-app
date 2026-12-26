import type { TrackerSetup } from "@quai/api"
import { afterEach, describe, expect, it } from "vitest"
import { showIn } from "../text.ts"
import { keyPlaceholder, trackerActionLabel, trackersSubtitle, trackerState, trackerSubtitle } from "./trackers.ts"

const followed: TrackerSetup = { name: "The Old School (API)", tracker: "theoldschool", enabled: true, followed: true }
const unfollowed: TrackerSetup = { name: "C411", tracker: "c411", enabled: false, followed: false }

afterEach(() => showIn("en"))

describe("the Trackers page's subtitle", () => {
  it("counts the trackers followed", () => {
    expect(trackersSubtitle({ prowlarr: true, trackers: [followed, unfollowed, { ...followed, name: "Other" }] }))
      .toBe("2 followed · ratios read every hour")
  })

  it("says none followed, and what the page is for before Quai Home answered", () => {
    expect(trackersSubtitle({ prowlarr: true, trackers: [] })).toBe("0 followed · ratios read every hour")
    expect(trackersSubtitle(null)).toBe("Each tracker's ratio, read with your account's key")
  })

  it("agrees with the count in French: none and one in the singular", () => {
    const subtitle = (count: number) =>
      trackersSubtitle({ prowlarr: true, trackers: Array.from({ length: count }, () => followed) })
    expect([0, 1, 2].map(subtitle)).toEqual([
      "0 followed · ratios read every hour",
      "1 followed · ratios read every hour",
      "2 followed · ratios read every hour"
    ])
    showIn("fr")
    expect([0, 1, 2].map(subtitle)).toEqual([
      "0 suivi · ratios lus toutes les heures",
      "1 suivi · ratios lus toutes les heures",
      "2 suivis · ratios lus toutes les heures"
    ])
    expect(trackersSubtitle(null)).toBe("Le ratio de chaque tracker, lu avec la clé de votre compte")
  })
})

describe("a tracker's subtitle", () => {
  it("says whether its indexer is enabled in Prowlarr", () => {
    expect(trackerSubtitle(followed)).toBe("Prowlarr indexer · enabled")
    expect(trackerSubtitle(unfollowed)).toBe("Prowlarr indexer · disabled")
  })

  it("says when its indexer left Prowlarr", () => {
    const { enabled: _, ...gone } = followed
    expect(trackerSubtitle(gone)).toBe("Not in Prowlarr any more")
  })

  it("says when Quai can't read the tracker yet", () => {
    const { tracker: _, ...unknown } = unfollowed
    expect(trackerSubtitle(unknown)).toBe("Prowlarr indexer · disabled · Quai can't read this tracker yet")
  })

  it("says it all in French", () => {
    showIn("fr")
    const { enabled: _, ...gone } = followed
    const { tracker: __, ...unknown } = unfollowed
    expect(trackerSubtitle(followed)).toBe("Indexeur Prowlarr · activé")
    expect(trackerSubtitle(gone)).toBe("N'est plus dans Prowlarr")
    expect(trackerSubtitle(unknown)).toBe("Indexeur Prowlarr · désactivé · Quai ne sait pas encore lire ce tracker")
  })
})

describe("a tracker's state", () => {
  it("is Not followed without a key, whatever a check said", () => {
    expect(trackerState(unfollowed, null, null)).toEqual({ tone: "neutral", label: "Not followed" })
    expect(trackerState(unfollowed, { outcome: "ok", message: "Ratio 2.41" }, null).label).toBe("Not followed")
  })

  it("is Checking… until the check answers", () => {
    expect(trackerState(followed, null, null)).toEqual({ tone: "neutral", label: "Checking…" })
  })

  it("shows the ratio when the key was read", () => {
    expect(trackerState(followed, { outcome: "ok", message: "Ratio 2.41", ratio: 2.41 }, null))
      .toEqual({ tone: "ok", label: "Ratio 2.41" })
  })

  it("says what went wrong, with the whole message on hover", () => {
    const refused = { outcome: "refused", message: "C411 refused the key (HTTP 403)" } as const
    expect(trackerState(followed, refused, null))
      .toEqual({ tone: "danger", label: "Key refused", hint: "C411 refused the key (HTTP 403)" })
    expect(trackerState(followed, { outcome: "unreachable", message: "Timed out" }, null))
      .toEqual({ tone: "danger", label: "Unreachable", hint: "Timed out" })
    expect(trackerState(followed, { outcome: "failed", message: "HTTP 500" }, null))
      .toEqual({ tone: "warn", label: "Error", hint: "HTTP 500" })
  })

  it("says the check itself failed, and a check that answered wins over it", () => {
    expect(trackerState(followed, null, "Bad request")).toEqual({ tone: "danger", label: "Error", hint: "Bad request" })
    expect(trackerState(followed, { outcome: "ok", message: "Ratio 1.02" }, "Bad request").label).toBe("Ratio 1.02")
  })

  it("is said in French, the message left as Quai Home answered it", () => {
    showIn("fr")
    expect(trackerState(unfollowed, null, null).label).toBe("Non suivi")
    expect(trackerState(followed, null, null).label).toBe("Vérification…")
    expect(trackerState(followed, { outcome: "refused", message: "C411 a refusé la clé (HTTP 403)" }, null))
      .toEqual({ tone: "danger", label: "Clé refusée", hint: "C411 a refusé la clé (HTTP 403)" })
    expect(trackerState(followed, { outcome: "unreachable", message: "" }, null).label).toBe("Injoignable")
    expect(trackerState(followed, { outcome: "failed", message: "" }, null).label).toBe("Erreur")
    expect(trackerState(followed, null, "Bad request").label).toBe("Erreur")
  })
})

describe("a tracker's action and key field", () => {
  it("follows, edits or closes", () => {
    expect(trackerActionLabel(unfollowed, false)).toBe("Follow")
    expect(trackerActionLabel(followed, false)).toBe("Edit")
    expect(trackerActionLabel(followed, true)).toBe("Close")
    expect(trackerActionLabel(unfollowed, true)).toBe("Close")
  })

  it("only replaces a saved key", () => {
    expect(keyPlaceholder(followed)).toBe("Saved · type a new one to replace it")
    expect(keyPlaceholder(unfollowed)).toBe("Paste it here")
  })

  it("in French", () => {
    showIn("fr")
    expect(trackerActionLabel(unfollowed, false)).toBe("Suivre")
    expect(trackerActionLabel(followed, false)).toBe("Modifier")
    expect(trackerActionLabel(followed, true)).toBe("Fermer")
    expect(keyPlaceholder(followed)).toBe("Enregistrée · saisissez-en une nouvelle pour la remplacer")
    expect(keyPlaceholder(unfollowed)).toBe("Collez-la ici")
  })
})
