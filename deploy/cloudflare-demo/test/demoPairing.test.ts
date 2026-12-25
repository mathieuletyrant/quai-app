import { describe, expect, it } from "vitest"
import { homeAt, isCodeOf, isPublic, sleepAfterOf, withFreshCode } from "../src/demoPairing.ts"

describe("the demo's pairing", () => {
  const demo = { container: "quai-demo", code: "QUAIDEMO" }

  it("serves App Review a home of its own, and none at another address", () => {
    const settings = { QUAI_REVIEW_CODE: " for-apple " }
    expect(homeAt("demo.quai.stream", settings)).toEqual(demo)
    expect(homeAt("review.quai.stream", settings)).toEqual({ container: "quai-review", code: "FOR-APPLE" })
    expect(homeAt("quai.stream", settings)).toBeUndefined()
    expect(homeAt("constructor", settings)).toBeUndefined()
  })

  it("pairs nobody with App Review's home while its code isn't set", () => {
    for (const settings of [{}, { QUAI_REVIEW_CODE: "" }, { QUAI_REVIEW_CODE: "  " }]) {
      const review = homeAt("review.quai.stream", settings)
      expect(review).toEqual({ container: "quai-review", code: undefined })
      for (const code of ["", " ", "undefined", "QUAIDEMO", undefined]) {
        expect(review !== undefined && isCodeOf(review, code)).toBe(false)
      }
    }
  })

  it("knows a home's code however it is typed, nothing else, not the other home's", () => {
    expect(isCodeOf(demo, "QUAIDEMO")).toBe(true)
    expect(isCodeOf(demo, " quaidemo ")).toBe(true)
    expect(isCodeOf(demo, "FOR-APPLE")).toBe(false)
    expect(isCodeOf(demo, "ABCD2345")).toBe(false)
    expect(isCodeOf(demo, undefined)).toBe(false)
    expect(isCodeOf(demo, 42)).toBe(false)
  })

  it("sends the pairing on with the fresh code, the rest as the iPhone sent it", () => {
    const body = { code: "QUAIDEMO", name: "iPhone", apnsEnvironment: "production" }
    expect(withFreshCode(body, "K7M2P9QX")).toEqual({ ...body, code: "K7M2P9QX" })
  })

  it("puts the demo home to sleep after an hour, App Review's only after 3 days", () => {
    const settings = { QUAI_REVIEW_CODE: "FOR-APPLE" }
    const sleepAfterAt = (hostname: string) => sleepAfterOf(homeAt(hostname, settings)?.container ?? "none")
    expect(sleepAfterAt("demo.quai.stream")).toBe("1h")
    expect(sleepAfterAt("review.quai.stream")).toBe("72h")
  })

  it("never wakes a container for what isn't the app's", () => {
    for (
      const path of ["/", "/home", "/.env", "/.git/config", "/robots.txt", "/api", "/apis/devices", "/api/../.env"]
    ) {
      expect(isPublic(path)).toBe(false)
    }
  })

  it("keeps the console's routes to the Worker, however their path is encoded", () => {
    expect(isPublic("/api/devices")).toBe(true)
    expect(isPublic("/api/library")).toBe(true)
    expect(isPublic("/api/library/movie%3A48")).toBe(true)
    expect(isPublic("/console-api/pairing-codes")).toBe(false)
    expect(isPublic("/console-api/devices")).toBe(false)
    expect(isPublic("/CONSOLE-API/devices")).toBe(false)
    expect(isPublic("/%63onsole-api/devices")).toBe(false)
    expect(isPublic("/api/%2e%2e/console%2dapi/devices")).toBe(false)
    expect(isPublic("/api/%2e%2e//console-api/devices")).toBe(false)
    expect(isPublic("/api/%252e%252e/console%252dapi/devices")).toBe(false)
    expect(isPublic("/api/%")).toBe(false)
  })
})
