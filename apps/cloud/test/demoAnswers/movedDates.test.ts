import { describe, expect, it } from "@effect/vitest"
import { type Json, withMovedDates } from "./movedDates.ts"

const hour = 3600
const day = 86400

/** A value read when recorded, an hour later and a day later. */
const read = (recorded: Json, hourLater: Json, dayLater: Json) => withMovedDates({ recorded, hourLater, dayLater })

describe("the dates the recorder finds in the demo home's answers", () => {
  it("marks a date that followed the clock, in seconds or in milliseconds, the servers a few seconds apart", () => {
    expect(read(1_798_222_365, 1_798_222_365 + hour + 2, 1_798_222_365 + day - 1)).toEqual({
      $moved: "now",
      seconds: 1_798_222_365
    })
    expect(read(1_798_222_365_490, 1_798_222_365_490 + hour * 1000 + 350, 1_798_222_365_490 + day * 1000)).toEqual({
      $moved: "now",
      milliseconds: 1_798_222_365_490
    })
  })

  it("marks a date that only moved with the day: a release at midnight stays at midnight", () => {
    expect(read(1_798_156_800, 1_798_156_800, 1_798_156_800 + day)).toEqual({ $moved: "day", seconds: 1_798_156_800 })
    expect(read(1_798_156_800_000, 1_798_156_800_000, 1_798_156_800_000 + day * 1000)).toEqual({
      $moved: "day",
      milliseconds: 1_798_156_800_000
    })
  })

  it("still sees a date of the day when the hour later was the next day already", () => {
    expect(read(1_798_156_800, 1_798_156_800 + day, 1_798_156_800 + day)).toEqual({
      $moved: "day",
      seconds: 1_798_156_800
    })
    expect(read("2026-11-20", "2026-11-21", "2026-11-21")).toEqual({ $moved: "day", date: "2026-11-20" })
  })

  it("marks a day written out, over the end of a month too", () => {
    expect(read("2026-11-30", "2026-11-30", "2026-12-01")).toEqual({ $moved: "day", date: "2026-11-30" })
  })

  it("leaves what isn't a date: a size as large as a date, a day that didn't move, a count that drifts", () => {
    expect(read(1_800_360_124_416, 1_800_360_124_416, 1_800_360_124_416)).toBe(1_800_360_124_416)
    expect(read("1979-05-14", "1979-05-14", "1979-05-14")).toBe("1979-05-14")
    expect(read(683, 679, 690)).toBe(683)
    expect(read("1798222365490-c000005", "1798225965490-c000005", "1798308765490-c000005")).toBe(
      "1798222365490-c000005"
    )
    expect(read(true, true, true)).toBe(true)
    expect(read(null, null, null)).toBe(null)
  })

  it("marks the dates inside an answer and keeps the rest of it", () => {
    const answer = (at: number, releaseDay: string) => ({ items: [{ id: "movie:48", at, releaseDay, sizeBytes: 0 }] })
    expect(
      read(
        answer(1_798_222_365, "2026-11-20"),
        answer(1_798_225_965, "2026-11-20"),
        answer(1_798_308_765, "2026-11-21")
      )
    ).toEqual({
      items: [{
        id: "movie:48",
        at: { $moved: "now", seconds: 1_798_222_365 },
        releaseDay: { $moved: "day", date: "2026-11-20" },
        sizeBytes: 0
      }]
    })
  })

  it("keeps a list as recorded when the later ones have other rows: nothing says which row is which", () => {
    expect(read([1_798_222_365], [1_798_225_965, 5], [1_798_308_765])).toEqual([1_798_222_365])
    expect(read([], [], [])).toEqual([])
  })

  it("keeps a value as recorded when a later answer lost it or changed its kind", () => {
    expect(read({ at: 1_798_222_365 }, {}, { at: 1_798_308_765 })).toEqual({ at: 1_798_222_365 })
    expect(read({ at: 1_798_222_365 }, null, null)).toEqual({ at: 1_798_222_365 })
    expect(read(1_798_222_365, "later", 1_798_308_765)).toBe(1_798_222_365)
    expect(read({}, {}, {})).toEqual({})
  })
})
