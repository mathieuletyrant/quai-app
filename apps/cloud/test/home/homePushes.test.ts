import { describe, expect, it } from "@effect/vitest"
import { makePushLedger } from "../../src/home/HomePushes.ts"

describe("the push requests each home made lately", () => {
  it("lets a home ask up to its limit, and again once the oldest is past the window", () => {
    const ledger = makePushLedger({ limit: 2, windowMs: 1000 })
    expect(ledger.mayPush("a", 0)).toBe(true)
    expect(ledger.mayPush("a", 500)).toBe(true)
    expect(ledger.mayPush("a", 999)).toBe(false)
    // A refused one doesn't count.
    expect(ledger.countOf("a", 999)).toBe(2)
    // Another home is counted apart.
    expect(ledger.mayPush("b", 999)).toBe(true)
    expect(ledger.mayPush("a", 1000)).toBe(true)
    expect(ledger.countOf("a", 1000)).toBe(2)
  })

  it("counts none for a home that never asked", () => {
    const ledger = makePushLedger({ limit: 2, windowMs: 1000 })
    expect(ledger.countOf("a", 0)).toBe(0)
    expect(ledger.homeIds()).toEqual([])
  })

  it("forgets a home once its last push request is past the window, not before", () => {
    const ledger = makePushLedger({ limit: 2, windowMs: 1000 })
    ledger.mayPush("a", 0)
    ledger.mayPush("b", 600)
    ledger.forgetQuiet(999)
    expect(ledger.homeIds()).toEqual(["a", "b"])
    ledger.forgetQuiet(1000)
    expect(ledger.homeIds()).toEqual(["b"])
    ledger.forgetQuiet(1600)
    expect(ledger.homeIds()).toEqual([])
    // Forgotten, it starts from nothing.
    expect(ledger.mayPush("a", 1600)).toBe(true)
    expect(ledger.countOf("a", 1600)).toBe(1)
  })
})
