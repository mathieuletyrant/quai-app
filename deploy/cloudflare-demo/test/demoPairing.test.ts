import { describe, expect, it } from "vitest"
import { homeAt, isCodeOf, isPublic, withFreshCode } from "../src/demoPairing.ts"

describe("the demo's pairing", () => {
  const demo = { container: "quai-demo", code: "QUAIDEMO" }

  it("serves App Review a home of its own, and none at another address", () => {
    expect(homeAt("demo.quai.stream")).toEqual(demo)
    expect(homeAt("review.quai.stream")).toEqual({ container: "quai-review", code: "QUAIREVIEW" })
    expect(homeAt("quai.stream")).toBeUndefined()
    expect(homeAt("constructor")).toBeUndefined()
  })

  it("knows a home's code however it is typed, nothing else, not the other home's", () => {
    expect(isCodeOf(demo, "QUAIDEMO")).toBe(true)
    expect(isCodeOf(demo, " quaidemo ")).toBe(true)
    expect(isCodeOf(demo, "QUAIREVIEW")).toBe(false)
    expect(isCodeOf(demo, "ABCD2345")).toBe(false)
    expect(isCodeOf(demo, undefined)).toBe(false)
    expect(isCodeOf(demo, 42)).toBe(false)
  })

  it("sends the pairing on with the fresh code, the rest as the iPhone sent it", () => {
    const body = { code: "QUAIDEMO", name: "iPhone", apnsEnvironment: "production" }
    expect(withFreshCode(body, "K7M2P9QX")).toEqual({ ...body, code: "K7M2P9QX" })
  })

  it("keeps the console's routes to the Worker", () => {
    expect(isPublic("/api/devices")).toBe(true)
    expect(isPublic("/api/library")).toBe(true)
    expect(isPublic("/console-api/pairing-codes")).toBe(false)
    expect(isPublic("/console-api/devices")).toBe(false)
  })
})
