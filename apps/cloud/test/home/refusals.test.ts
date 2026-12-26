import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { makeRefusalLedger, maxRefusals, outdatedSide, Timing, updateMessage } from "../../src/home/Refusals.ts"

const refusal = (homeId: string | null, outdated: "quaiHome" | "quaiCloud" | null = "quaiHome") => ({
  homeId,
  homeVersion: "2.3.1",
  protocol: 12,
  reason: "too old",
  outdated
})

describe("which side to update", () => {
  it("is Quai Home under the Cloud's range, Quai Cloud over it, none within", () => {
    const range = { min: 13, max: 15 }
    expect(outdatedSide(12, range)).toBe("quaiHome")
    expect(outdatedSide(13, range)).toBeNull()
    expect(outdatedSide(15, range)).toBeNull()
    expect(outdatedSide(16, range)).toBe("quaiCloud")
  })

  it("is said to the app with both versions", () => {
    expect(inLanguage(updateMessage({ homeVersion: "2.3.1", outdated: "quaiHome" }, "3.16.0"), "en")).toBe(
      "This home's Quai Home 2.3.1 is too old for Quai Cloud 3.16.0: update Quai Home on your server."
    )
    expect(inLanguage(updateMessage({ homeVersion: "4.0.0", outdated: "quaiCloud" }, "3.16.0"), "en")).toBe(
      "Quai Cloud 3.16.0 is too old for this home's Quai Home 4.0.0: update Quai Cloud."
    )
  })

  it("is said in French too", () => {
    expect(inLanguage(updateMessage({ homeVersion: "2.3.1", outdated: "quaiHome" }, "3.16.0"), "fr")).toBe(
      "Le Quai Home 2.3.1 de cette maison est trop ancien pour Quai Cloud 3.16.0\u00a0: mettez à jour Quai Home sur votre serveur."
    )
    expect(inLanguage(updateMessage({ homeVersion: "4.0.0", outdated: "quaiCloud" }, "3.16.0"), "fr")).toBe(
      "Quai Cloud 3.16.0 est trop ancien pour le Quai Home 4.0.0 de cette maison\u00a0: mettez à jour Quai Cloud."
    )
  })
})

describe("the refusals remembered", () => {
  it("counts each home's tries, keeps the first and the last, the latest first", () => {
    const ledger = makeRefusalLedger()
    ledger.refused(refusal("a"), 1_000)
    ledger.refused(refusal("b"), 2_000)
    const again = ledger.refused(refusal("a"), 3_000)
    expect(again).toMatchObject({ homeId: "a", firstAt: 1_000, lastAt: 3_000, count: 2 })
    expect(ledger.recent(3_000).map((entry) => entry.homeId)).toEqual(["a", "b"])
  })

  it("tells apart refusals that name no home by what the home said", () => {
    const ledger = makeRefusalLedger()
    ledger.refused(refusal(null), 0)
    ledger.refused(refusal(null), 1)
    ledger.refused({ ...refusal(null), homeVersion: "2.4.0" }, 2)
    expect(ledger.recent(2).map((entry) => entry.count)).toEqual([1, 2])
  })

  it("gives a home's refusal to its app only while its protocol is the reason", () => {
    const ledger = makeRefusalLedger()
    ledger.refused(refusal("old"), 0)
    ledger.refused(refusal("capped", null), 0)
    expect(ledger.outdatedOf("old", 0)?.outdated).toBe("quaiHome")
    expect(ledger.outdatedOf("capped", 0)).toBeNull()
    expect(ledger.outdatedOf("unknown", 0)).toBeNull()
  })

  it("forgets a home once welcomed, and a day after its last try", () => {
    const ledger = makeRefusalLedger()
    ledger.refused(refusal("welcomed"), 0)
    ledger.welcomed("welcomed")
    expect(ledger.outdatedOf("welcomed", 0)).toBeNull()

    ledger.refused(refusal("gone"), 0)
    expect(ledger.outdatedOf("gone", Timing.keptMs - 1)).not.toBeNull()
    expect(ledger.outdatedOf("gone", Timing.keptMs)).toBeNull()
    expect(ledger.recent(Timing.keptMs)).toEqual([])
  })

  it("keeps at most its count, dropping the one not tried for the longest", () => {
    const ledger = makeRefusalLedger()
    for (let index = 0; index <= maxRefusals; index++) ledger.refused(refusal(`home-${index}`), index)
    const kept = ledger.recent(maxRefusals)
    expect(kept).toHaveLength(maxRefusals)
    expect(kept.some((entry) => entry.homeId === "home-0")).toBe(false)
    expect(ledger.outdatedOf(`home-${maxRefusals}`, maxRefusals)).not.toBeNull()
  })
})
