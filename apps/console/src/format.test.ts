import { afterEach, describe, expect, it } from "vitest"
import { duration } from "./format.ts"
import { showIn } from "./text.ts"

afterEach(() => showIn("en"))

describe("a duration", () => {
  // The edges: under an hour in minutes, under two days in hours, then in days.
  const minutes = [0, 1, 4, 59, 60, 180, 2879, 2880, 4320]

  it("reads in minutes, then hours up to two days, then days", () => {
    expect(minutes.map(duration)).toEqual([
      "0 min",
      "1 min",
      "4 min",
      "59 min",
      "1 h",
      "3 h",
      "48 h",
      "2 days",
      "3 days"
    ])
  })

  it("reads in French, a no-break space before its unit", () => {
    showIn("fr")
    expect(minutes.map(duration)).toEqual([
      "0\u00a0min",
      "1\u00a0min",
      "4\u00a0min",
      "59\u00a0min",
      "1\u00a0h",
      "3\u00a0h",
      "48\u00a0h",
      "2\u00a0jours",
      "3\u00a0jours"
    ])
  })
})
