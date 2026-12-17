/**
 * Delete (GLOSSARY), worked out: the space surely back for each choice, and the calls to Radarr,
 * Sonarr and the download clients. Pure: `DeleteTitle.ts` reads and calls.
 */
import type { CallRequest } from "../home/HomeLink.ts"
import { type ArrFile, type ArrImports, importedEvent } from "../integrations/arr.ts"
import type { SeededFile } from "../storage/Copies.ts"
import { baseName } from "./TitleTorrents.ts"

export interface DeletionSpace {
  readonly leaveSeeding: number
  readonly withTorrents: number
}

export interface DeletionSpaceInput {
  /** The title's files of now. */
  readonly files: ReadonlyArray<ArrFile>
  readonly history: ArrImports
  /** Every finished torrent's files on the disk, by lowercase hash. */
  readonly onDisk: ReadonlyMap<string, ReadonlyArray<SeededFile>>
}

/** The download each file of now was imported from: its lowercase hash, and the name it had there. */
const originOf = (history: ArrImports) => {
  const origins = new Map<string, { readonly hash: string; readonly name: string | undefined }>()
  for (const { data, downloadId, eventType } of history) {
    if ((eventType ?? importedEvent) !== importedEvent || !data?.fileId || !downloadId) continue
    origins.set(data.fileId, {
      hash: downloadId.toLowerCase(),
      name: data.droppedPath ? baseName(data.droppedPath) : undefined
    })
  }
  return (file: ArrFile) => origins.get(String(file.id))
}

/**
 * The space back when the title goes: told file by file by its copies, undefined as soon as one
 * can't be told (imported by hand, its torrent gone or out of sight: another may share it). A file
 * the library hardlinks comes back with its last torrent; one it copied, at once.
 */
export const deletionSpace = ({ files, history, onDisk }: DeletionSpaceInput): DeletionSpace | undefined => {
  const origin = originOf(history)
  const paths = new Map<string, Set<string>>()
  for (const file of [...onDisk.values()].flat()) {
    if (file !== undefined) paths.set(file.id, (paths.get(file.id) ?? new Set()).add(file.realPath))
  }
  const backs = files.map((file): DeletionSpace | undefined => {
    const from = origin(file)
    const theirs = from === undefined ? undefined : onDisk.get(from.hash)
    if (theirs === undefined || file.size === undefined) return undefined
    // Without its name, the torrent's only file is the one.
    const found = theirs.filter((seen) =>
      from?.name === undefined ? theirs.length === 1 : seen !== undefined && baseName(seen.realPath) === from.name
    )
    const seeded = found.length === 1 ? found[0] : undefined
    if (seeded === undefined) return undefined
    const elsewhere = seeded.links - paths.get(seeded.id)!.size
    if (elsewhere <= 0) return { leaveSeeding: file.size, withTorrents: 2 * file.size }
    // The library's own link, and no other: the last copy goes with the torrents.
    return { leaveSeeding: 0, withTorrents: elsewhere === 1 ? file.size : 0 }
  })
  return backs.reduce<DeletionSpace | undefined>(
    (total, back) =>
      total === undefined || back === undefined ? undefined : {
        leaveSeeding: total.leaveSeeding + back.leaveSeeding,
        withTorrents: total.withTorrents + back.withTorrents
      },
    { leaveSeeding: 0, withTorrents: 0 }
  )
}

/** Radarr deletes the movie with its files; it may be added again (no import exclusion). */
export const deleteMovie = (id: number): CallRequest => ({
  service: "radarr",
  method: "DELETE",
  path: `/api/v3/movie/${id}?deleteFiles=true&addImportExclusion=false`
})

/** Sonarr deletes the series with its files; it may be added again (no import exclusion). */
export const deleteSeries = (id: number): CallRequest => ({
  service: "sonarr",
  method: "DELETE",
  path: `/api/v3/series/${id}?deleteFiles=true&addImportListExclusion=false`
})

/**
 * The series stays for its next seasons: only what airs from now on is monitored (Sonarr's `future`,
 * as Add's next seasons), before its files go, so Sonarr downloads none of them again.
 */
export const keepForNextSeasons = (id: number, files: ReadonlyArray<ArrFile>): ReadonlyArray<CallRequest> => [
  {
    service: "sonarr",
    method: "PUT",
    path: "/api/v3/series/editor",
    body: { seriesIds: [id], monitored: true, monitorNewItems: "all" }
  },
  {
    service: "sonarr",
    method: "POST",
    path: "/api/v3/seasonpass",
    body: { series: [{ id, monitored: true }], monitoringOptions: { monitor: "future" } }
  },
  ...(files.length === 0 ? [] : [{
    service: "sonarr" as const,
    method: "DELETE" as const,
    path: "/api/v3/episodefile/bulk",
    body: { episodeFileIds: files.map((file) => file.id) }
  }])
]

/** A series over, or gone from TheTVDB, has no next seasons. */
export const hasNextSeasons = (status: string | undefined) => status !== "ended" && status !== "deleted"
