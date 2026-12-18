import { describe, expect, it } from "@effect/vitest"
import * as LibraryId from "@quai/domain/library/LibraryId.ts"

describe("library ids", () => {
  it("are made and read back the same", () => {
    expect(LibraryId.movie(55)).toBe("movie:55")
    expect(LibraryId.series(12)).toBe("series:12")
    expect(LibraryId.season(12, 3)).toBe("series:12:s3")
    expect(LibraryId.episode(12, 3, 4)).toBe("series:12:s3:e4")
    expect(LibraryId.parse("movie:55")).toEqual({ kind: "movie", id: 55 })
    expect(LibraryId.parse("series:12:s3")).toEqual({ kind: "series", id: 12, season: 3 })
    expect(LibraryId.parse("series:12:s3:e4")).toEqual({ kind: "series", id: 12, season: 3, episode: 4 })
  })

  it("nothing else is one", () => {
    expect(LibraryId.parse("movie:55:s1")).toBeUndefined()
    expect(LibraryId.parse("series:12:e4")).toBeUndefined()
    expect(LibraryId.parse("movie:55:s1:e1")).toBeUndefined()
    expect(LibraryId.parse("episode:4")).toBeUndefined()
    expect(LibraryId.parse("movie:tmdb:1")).toBeUndefined()
  })

  it("a season, or an episode, belongs to its series", () => {
    expect(LibraryId.titleOf("series:12:s3")).toBe("series:12")
    expect(LibraryId.titleOf("series:12:s3:e4")).toBe("series:12")
    expect(LibraryId.titleOf("movie:55")).toBe("movie:55")
  })
})
