import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { importFiles, type ImportInput } from "@quai/domain/fixes/MediaFixes.ts"
import { movies, type MovieTarget } from "@quai/domain/fixes/movies.ts"
import { series, type SeriesTarget } from "@quai/domain/fixes/series.ts"
import { ManualImportRows } from "@quai/domain/integrations/arr.ts"
import { Result, Schema } from "effect"
import { fixture } from "../fixtures.ts"

const rows = (path: string) => Schema.decodeUnknownSync(ManualImportRows)(fixture(path))
const why = <A>(result: Result.Result<A, { readonly message: string }>) =>
  Result.isFailure(result) ? result.failure.message : "imported"

const movie: ImportInput<MovieTarget> = {
  target: { kind: "movie", _tag: "Queue", queueId: 42, downloadId: "C3D4", movieId: 55 },
  downloadId: "C3D4",
  rows: rows("radarr/manualimport.json"),
  assignments: [],
  choices: []
}

const pilot = "Amazing.Stories.Pilot.1080p.mkv"
const episodes: ImportInput<SeriesTarget> = {
  target: { kind: "series", _tag: "Queue", queueId: 7, downloadId: "0718", seriesId: 9, seasonNumber: undefined },
  downloadId: "0718",
  rows: rows("sonarr/manualimport.json"),
  assignments: [],
  choices: [
    { id: 901, seasonNumber: 1, episodeNumber: 1, title: "The Cellar" },
    { id: 903, seasonNumber: 1, episodeNumber: 3 },
    { id: 1001, seasonNumber: 2, episodeNumber: 1 }
  ]
}

describe("import anyway, decided without a call", () => {
  it("movies: the file as Radarr matched it, never over a file already there", () => {
    const imported = importFiles(movies, movie)
    expect(Result.isSuccess(imported) && imported.success.map((file) => [file.movieId, file.downloadId])).toEqual([[
      55,
      "C3D4"
    ]])
    const present = movie.rows.map((row) => ({ ...row, movie: { id: 55, hasFile: true } }))
    expect(why(importFiles(movies, { ...movie, rows: present }))).toEqual("This movie already has a file")
    const unknown = {
      ...movie,
      target: { ...movie.target, movieId: undefined },
      rows: movie.rows.map((row) => ({ ...row, movie: null }))
    }
    expect(inLanguage(why(importFiles(movies, unknown)), "en")).toMatch(/^Radarr doesn't know which movie /)
  })

  it("both: a file that isn't in the download, or no file at all, is refused", () => {
    expect(why(importFiles(movies, { ...movie, assignments: [{ file: "other.mkv", episodeIds: [] }] }))).toEqual(
      "other.mkv isn't in this download"
    )
    expect(why(importFiles(series, { ...episodes, assignments: [{ file: "other.mkv", episodeIds: [901] }] }))).toEqual(
      "other.mkv isn't in this download"
    )
    expect(why(importFiles(series, { ...episodes, rows: [] }))).toEqual("There's no file left to import")
  })

  it("series: an unmatched file takes episodes without a file, all in one season", () => {
    expect(why(importFiles(series, episodes))).toEqual(`Choose the episode for ${pilot}`)
    const imported = importFiles(series, { ...episodes, assignments: [{ file: pilot, episodeIds: [901, 903] }] })
    expect(
      Result.isSuccess(imported) && imported.success.map((file) => [file.seriesId, file.seasonNumber, file.episodeIds])
    ).toEqual([[9, 1, [901, 903]]])
    expect(why(importFiles(series, { ...episodes, assignments: [{ file: pilot, episodeIds: [901, 1001] }] })))
      .toEqual(`The episodes chosen for ${pilot} must be in one season`)
    // 902 has its file: it isn't among the choices.
    expect(why(importFiles(series, { ...episodes, assignments: [{ file: pilot, episodeIds: [902] }] })))
      .toEqual(`Choose episodes of this series that have no file yet for ${pilot}`)
  })

  it("a refusal says why in French too", () => {
    const french = <A>(result: Result.Result<A, { readonly message: string }>) => inLanguage(why(result), "fr")
    const present = movie.rows.map((row) => ({ ...row, movie: { id: 55, hasFile: true } }))
    expect(french(importFiles(movies, { ...movie, rows: present }))).toBe("Ce film a déjà un fichier")
    const unknown = {
      ...movie,
      target: { ...movie.target, movieId: undefined },
      rows: movie.rows.map((row) => ({ ...row, movie: null }))
    }
    expect(french(importFiles(movies, unknown))).toMatch(/^Radarr ne sait pas de quel film est /)
    expect(french(importFiles(series, { ...episodes, assignments: [{ file: "other.mkv", episodeIds: [901] }] })))
      .toBe("other.mkv n'est pas dans ce téléchargement")
    expect(french(importFiles(series, { ...episodes, rows: [] }))).toBe("Il ne reste aucun fichier à importer")
    expect(french(importFiles(series, episodes))).toBe(`Choisissez l'épisode pour ${pilot}`)
    expect(french(importFiles(series, { ...episodes, assignments: [{ file: pilot, episodeIds: [901, 1001] }] })))
      .toBe(`Les épisodes choisis pour ${pilot} doivent être dans une seule saison`)
    expect(french(importFiles(series, { ...episodes, assignments: [{ file: pilot, episodeIds: [5] }] })))
      .toBe(`Choisissez pour ${pilot} des épisodes de cette série qui n'ont pas encore de fichier`)
    expect(french(importFiles(series, { ...episodes, target: { ...episodes.target, seriesId: undefined } })))
      .toBe("Sonarr ne sait pas de quelle série il s'agit")
  })

  it("series: a file Sonarr matched to an episode that has its file is refused", () => {
    const matched = episodes.rows.map((row) => ({
      ...row,
      episodes: [{ id: 902, seasonNumber: 1, episodeNumber: 2, hasFile: true }]
    }))
    expect(why(importFiles(series, { ...episodes, rows: matched }))).toEqual(
      `${pilot} matches an episode that already has a file`
    )
    const free = episodes.rows.map((row) => ({
      ...row,
      episodes: [{ id: 903, seasonNumber: 1, episodeNumber: 3, hasFile: false }]
    }))
    const imported = importFiles(series, { ...episodes, rows: free })
    expect(Result.isSuccess(imported) && imported.success.map((file) => [file.seasonNumber, file.episodeIds])).toEqual([
      [1, [903]]
    ])
    expect(why(importFiles(series, { ...episodes, target: { ...episodes.target, seriesId: undefined } }))).toEqual(
      "Sonarr doesn't know which series this is"
    )
  })
})
