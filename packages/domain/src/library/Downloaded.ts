import type { DownloadedEpisodes, DownloadedTitle } from "@quai/api"
import { hourOf } from "../home/Day.ts"
import { type DeletedFiles, epochSeconds, type LibraryImports } from "../integrations/arr.ts"
import * as LibraryId from "./LibraryId.ts"

/**
 * Downloaded (GLOSSARY, the tile): the titles whose files arrived lately, by Radarr's and Sonarr's history. A
 * file that replaced one the title already had brings nothing new to watch: it isn't there. Pure.
 */

/** How far back the files that arrived are read. */
const lookbackMs = 30 * 24 * 3600_000

/** Since when the files that arrived are read. */
export const downloadedSince = (nowMs: number) => hourOf(nowMs - lookbackMs)

/** A series' episodes that arrived at most this long before its last one came with it, a season's pack or an evening's. */
export const togetherSeconds = 12 * 3600

/** A file deleted for a better one that hasn't come this long after never came: the next one to arrive is new. Long enough to copy a large file across disks. */
export const replacedWithinSeconds = 6 * 3600

type Import = LibraryImports[number]

/** What a file is for: a movie or an episode, by its service's id. */
const holderOf = ({ episodeId, movieId }: Pick<Import, "episodeId" | "movieId">) => movieId ?? episodeId

/** The imports that brought what the title didn't have, one service's: none that came just after the file it replaced was deleted for it. */
const newlyArrived = (imports: LibraryImports, deleted: DeletedFiles): ReadonlyArray<Import> => {
  const events = [
    // First: Radarr and Sonarr delete the file replaced, then import the other, maybe in the same second.
    ...deleted.filter(({ data }) => data?.reason === "Upgrade").map((row) => ({ row, arrived: undefined })),
    ...imports.map((row) => ({ row, arrived: row }))
  ].map((event) => ({ ...event, at: epochSeconds(event.row.date) ?? 0 })).sort((left, right) => left.at - right.at)
  const deletedForBetterAt = new Map<number, number>()
  return events.flatMap(({ arrived, at, row }) => {
    const holder = holderOf(row)
    if (holder === undefined) return []
    if (arrived === undefined) {
      deletedForBetterAt.set(holder, at)
      return []
    }
    const deletedAt = deletedForBetterAt.get(holder)
    deletedForBetterAt.delete(holder)
    return deletedAt !== undefined && at - deletedAt <= replacedWithinSeconds ? [] : [arrived]
  })
}

/** The episodes that arrived with a series' last one: how many, and which when it is alone. */
const episodesOf = (rows: ReadonlyArray<Import>): DownloadedEpisodes => {
  const byId = new Map(rows.map((row) => [row.episodeId, row.episode]))
  const only = byId.size === 1 ? [...byId.values()][0] : undefined
  return {
    count: byId.size,
    ...(only?.episodeNumber === undefined ? {} : { only: { season: only.seasonNumber, episode: only.episodeNumber } })
  }
}

/** The titles one service's history says arrived, each once, at its last file. */
export const downloadedTitles = (imports: LibraryImports, deleted: DeletedFiles): ReadonlyArray<DownloadedTitle> => {
  const byTitle = Map.groupBy(
    newlyArrived(imports, deleted).flatMap((row) => {
      const id = LibraryId.ofHistory(row)
      const at = epochSeconds(row.date)
      return id === undefined || at === undefined ? [] : [{ id, at, row }]
    }),
    ({ id }) => id
  )
  return [...byTitle].map(([id, arrivals]) => {
    const at = Math.max(...arrivals.map((arrival) => arrival.at))
    const together = arrivals.filter((arrival) => at - arrival.at <= togetherSeconds).map(({ row }) => row)
    return { id, at, ...(together[0]?.movieId === undefined ? { episodes: episodesOf(together) } : {}) }
  })
}

/** Last arrived first. */
export const lastArrivedFirst = (left: DownloadedTitle, right: DownloadedTitle) => right.at - left.at
