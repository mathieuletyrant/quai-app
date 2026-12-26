import type { HomeOverview } from "@quai/api"
import { afterEach, describe, expect, it } from "vitest"
import { showIn } from "../text.ts"
import { ago, diagnosticsReport, eventText, inTime, refusalText, releaseNotesUrl, updateTitle } from "./diagnostics.ts"

afterEach(() => showIn("en"))

const minute = 60_000
const now = Date.UTC(2026, 11, 3, 18, 0)

const overview: HomeOverview = {
  homeId: "0123456789abcdef0123456789abcdef",
  version: "3.15.2",
  protocol: 15,
  cloud: { configured: true, linked: true, url: "https://cloud.quai.stream", version: "3.15.2", attempts: 0 }
}

describe("the update notice", () => {
  it("names the version and links to its notes", () => {
    expect(updateTitle({ version: "3.16.0" })).toBe("Quai Home v3.16.0 is out")
    expect(releaseNotesUrl({ version: "3.16.0" })).toBe(
      "https://github.com/mathieuletyrant/quai-app/releases/tag/v3.16.0"
    )
  })

  it("names the version in French", () => {
    showIn("fr")
    expect(updateTitle({ version: "3.16.0" })).toBe("Quai Home v3.16.0 est sorti")
  })
})

describe("times in words", () => {
  it("says how long ago, and how long until", () => {
    expect(ago(now - 30_000, now)).toBe("just now")
    expect(ago(now - 4 * minute, now)).toBe("4 min ago")
    expect(ago(now - 180 * minute, now)).toBe("3 h ago")
    expect(inTime(now + 58 * minute, now)).toBe("in 58 min")
    expect(inTime(now - minute, now)).toBe("now")
  })

  it("says a refusal with its next try", () => {
    expect(refusalText({ reason: "too old", at: now, retryAt: now + 60 * minute }, now)).toBe(
      "too old; next try in 1 h"
    )
  })

  it("says a drop with how long ago", () => {
    expect(eventText({ reason: "connection refused", at: now - 4 * minute }, now)).toBe("connection refused, 4 min ago")
  })

  it("says them in French", () => {
    showIn("fr")
    expect(ago(now - 30_000, now)).toBe("à l'instant")
    expect(ago(now - 4 * minute, now)).toMatch(/^il y a 4\smin$/)
    expect(inTime(now + 58 * minute, now)).toMatch(/^dans 58\smin$/)
    expect(inTime(now - minute, now)).toBe("maintenant")
    // What Quai Cloud said comes in the browser's language already; the console adds the next try.
    expect(refusalText({ reason: "trop ancien", at: now, retryAt: now + 60 * minute }, now)).toMatch(
      /^trop ancien\u00a0; prochain essai dans 1\sh$/
    )
    expect(eventText({ reason: "connexion refusée", at: now - 4 * minute }, now)).toMatch(
      /^connexion refusée, il y a 4\smin$/
    )
  })
})

describe("the diagnostics report", () => {
  it("says the versions and the link, one line each", () => {
    expect(diagnosticsReport(overview, now)).toBe([
      "Quai Home 3.15.2 (protocol 15)",
      "Home id: 0123456789abcdef0123456789abcdef",
      "Quai Cloud: https://cloud.quai.stream",
      "Link: linked",
      "Quai Cloud version: 3.15.2",
      "Report made: 2026-12-03T18:00:00.000Z"
    ].join("\n"))
  })

  it("adds the update, the drops, the refusal and the tries when there are some", () => {
    const report = diagnosticsReport({
      ...overview,
      update: { version: "3.16.0" },
      cloud: {
        configured: true,
        linked: false,
        url: "https://cloud.quai.stream",
        attempts: 4,
        lastDrop: { reason: "connection refused", at: now - 2 * minute },
        refused: { reason: "too old", at: now - minute, retryAt: now + 59 * minute }
      }
    }, now)
    expect(report).toContain("Update available: 3.16.0")
    expect(report).toContain("Link: not linked")
    expect(report).toContain("Tries since last linked: 4")
    expect(report).toContain("Last drop: connection refused (2026-12-03T17:58:00.000Z)")
    expect(report).toContain("Refused: too old (2026-12-03T17:59:00.000Z, next try 2026-12-03T18:59:00.000Z)")
    expect(report).not.toContain("Quai Cloud version")
  })

  it("stays in English in a console shown in French: it is read where the bug is reported", () => {
    showIn("fr")
    expect(diagnosticsReport(overview, now)).toContain("Link: linked")
  })

  it("says when no Quai Cloud is set", () => {
    const report = diagnosticsReport({ ...overview, cloud: { configured: false, linked: false } }, now)
    expect(report).toContain("Quai Cloud: not set (QUAI_CLOUD_URL)")
  })
})
