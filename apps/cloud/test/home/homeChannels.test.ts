import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { limitedToOneHome, makeChannelLedger, maxChannelsPerHome, Timing } from "../../src/home/HomeChannels.ts"
import { memoryApns } from "../push/fakeApns.ts"

const channel = (homeId: string, channelId: string) => ({ homeId, channelId, environment: "production" as const })

describe("the channels each home holds", () => {
  it("lets a home open up to its limit, and one more once it closed one", () => {
    const ledger = makeChannelLedger()
    for (let index = 0; index < maxChannelsPerHome; index++) ledger.opened(channel("a", `ch-${index}`))
    expect(ledger.mayOpen("a")).toBe(false)
    expect(ledger.mayOpen("b")).toBe(true)
    ledger.released("ch-0")
    expect(ledger.mayOpen("a")).toBe(true)
  })

  it("never lets a home use another's channel; one it doesn't know is the first claimer's", () => {
    const ledger = makeChannelLedger()
    ledger.opened(channel("a", "ch-1"))
    expect(ledger.claim(channel("a", "ch-1"))).toBe(true)
    expect(ledger.claim(channel("b", "ch-1"))).toBe(false)
    // Opened before a restart: whoever uses it first holds it.
    expect(ledger.claim(channel("b", "ch-2"))).toBe(true)
    expect(ledger.claim(channel("a", "ch-2"))).toBe(false)
  })

  it("gives up a home's channels once it has been gone 12 hours, not while it's connected", () => {
    const ledger = makeChannelLedger()
    ledger.opened(channel("a", "ch-1"))
    ledger.opened(channel("b", "ch-2"))
    ledger.disconnected("a", 0)
    expect(ledger.abandoned(Timing.abandonedMs - 1)).toEqual([])
    expect(ledger.abandoned(Timing.abandonedMs)).toEqual([channel("a", "ch-1")])
    ledger.connected("a")
    expect(ledger.abandoned(2 * Timing.abandonedMs)).toEqual([])
    // A home gone with no channel left is forgotten.
    ledger.disconnected("b", 0)
    ledger.released("ch-2")
    ledger.opened(channel("b", "ch-3"))
    expect(ledger.abandoned(Timing.abandonedMs)).toEqual([])
  })
})

describe("one home pushing without a Quai Cloud in front (the demo)", () => {
  it.effect("opens at most 32 channels at once, one more once one is closed", () =>
    Effect.gen(function*() {
      const apns = limitedToOneHome(memoryApns([]))
      const opened: Array<string> = []
      for (let count = 0; count < maxChannelsPerHome; count++) opened.push(yield* apns.openChannel("production"))
      expect((yield* Effect.flip(apns.openChannel("production"))).reason).toBe(
        "too many channels open: at most 32 per home"
      )
      yield* apns.closeChannel("production", opened[0]!)
      expect(yield* apns.openChannel("production")).toBe("ch-33")
    }))
})
