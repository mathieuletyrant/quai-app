import { describe, expect, it } from "@effect/vitest"
import { TitleKind } from "@quai/api"
import type { QueueRecord } from "@quai/domain/integrations/arr.ts"
import { libraryServiceOf, libraryServices } from "@quai/domain/integrations/libraryServices.ts"

const row = (ids: Partial<QueueRecord>): QueueRecord => ({ id: 1, ...ids })

describe("library services", () => {
  it("every kind of title has its library service, which says it holds that kind", () => {
    for (const kind of TitleKind.literals) expect(libraryServiceOf(kind).kind).toBe(kind)
    expect(libraryServices.movie.service).toBe("radarr")
    expect(libraryServices.series.service).toBe("sonarr")
  })

  it("each asks its own service, at its own paths, for the same things", () => {
    const { movie, series } = libraryServices
    expect([movie.titlesRead.path, series.titlesRead.path]).toEqual(["/api/v3/movie", "/api/v3/series"])
    expect([movie.titleRead(5).path, series.titleRead(5).path]).toEqual(["/api/v3/movie/5", "/api/v3/series/5"])
    expect([movie.filesRead(5).path, series.filesRead(5).path]).toEqual([
      "/api/v3/moviefile?movieId=5",
      "/api/v3/episodefile?seriesId=5"
    ])
    expect([movie.importsRead(5).path, series.importsRead(5).path]).toEqual([
      "/api/v3/history/movie?movieId=5&eventType=downloadFolderImported",
      "/api/v3/history/series?seriesId=5&eventType=downloadFolderImported"
    ])
    for (const library of [movie, series]) {
      const reads = [
        library.titlesRead,
        library.titleRead(5),
        library.filesRead(5),
        library.importsRead(5),
        library.queueRowsRead,
        library.qualityProfilesRead,
        library.rootFoldersRead,
        library.tagsRead
      ]
      const calls = [
        library.delete(5, { files: true }),
        library.edit(5, { tags: [] }),
        library.command({ name: "RssSync" }),
        library.releasesCall("movieId=5"),
        library.grab({ guid: "g", indexerId: 2 })
      ]
      expect([...reads, ...calls].map(({ service }) => service)).toEqual(Array(13).fill(library.service))
    }
  })

  it("a title that isn't held reads as null, not as a service that didn't answer", () => {
    expect(libraryServices.movie.titleRead(5).notFound).toBeNull()
    expect(libraryServices.series.titleRead(5).notFound).toBeNull()
  })

  it("a queue row is its own service's title's, and no title's when it names none", () => {
    const both = row({ movieId: 7, seriesId: 9 })
    expect(libraryServices.movie.queuedTitle(both)).toBe(7)
    expect(libraryServices.series.queuedTitle(both)).toBe(9)
    expect(libraryServices.movie.queuedTitle(row({}))).toBeUndefined()
    expect(libraryServices.series.queuedTitle(row({ seriesId: null }))).toBeUndefined()
  })

  it("a library id is of its service's kind", () => {
    expect(libraryServices.movie.libraryId(3)).toBe("movie:3")
    expect(libraryServices.series.libraryId(3)).toBe("series:3")
  })

  it("delete takes the files or leaves them, and excludes nothing", () => {
    expect(libraryServices.movie.delete(3, { files: true })).toEqual({
      service: "radarr",
      method: "DELETE",
      path: "/api/v3/movie/3?deleteFiles=true&addImportExclusion=false"
    })
    expect(libraryServices.series.delete(3, { files: false }).path).toBe(
      "/api/v3/series/3?deleteFiles=false&addImportListExclusion=false"
    )
  })

  it("an edit sends a series its type, and a movie none", () => {
    const edit = { qualityProfileId: 4, seriesType: "anime" }
    expect(libraryServices.series.edit(3, edit).body).toEqual({ seriesIds: [3], ...edit })
    expect(libraryServices.movie.edit(3, edit).body).toEqual({ movieIds: [3], qualityProfileId: 4 })
  })

  it("an edit with nothing to change still names its title", () => {
    expect(libraryServices.movie.edit(3, {}).body).toEqual({ movieIds: [3] })
  })

  it("a search and a grab go to the service's release route", () => {
    expect(libraryServices.series.releasesCall("episodeId=9")).toEqual({
      service: "sonarr",
      method: "GET",
      path: "/api/v3/release?episodeId=9"
    })
    expect(libraryServices.movie.grab({ guid: "g", indexerId: 2 })).toEqual({
      service: "radarr",
      method: "POST",
      path: "/api/v3/release",
      body: { guid: "g", indexerId: 2 }
    })
  })
})
