/**
 * Delete (GLOSSARY), worked out: the space surely back for each choice, and how a series stays for
 * its next seasons. Pure: `DeleteTitle.ts` reads and calls.
 */
import type { CallRequest } from "../home/HomeLink.ts"
import type { ArrFile, ArrImports } from "../integrations/arr.ts"
import { monitorNewSeasons } from "../integrations/sonarr.ts"
import { copiedFiles, type SeededFile } from "../storage/Copies.ts"
import { baseName, importedFiles } from "./TorrentImports.ts"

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

/**
 * The space back when the title goes: told file by file by its copies, undefined as soon as one
 * can't be told (imported by hand, its torrent gone or out of sight: another may share it). A file
 * the library hardlinks comes back with its last torrent; one it copied, at once.
 */
export const deletionSpace = ({ files, history, onDisk }: DeletionSpaceInput): DeletionSpace | undefined => {
  const origins = new Map(importedFiles(history).map((imported) => [imported.fileId, imported]))
  const copied = copiedFiles([...onDisk.values()].flat().filter((file) => file !== undefined))
  const backs = files.map((file): DeletionSpace | undefined => {
    const from = origins.get(String(file.id))
    const theirs = from === undefined ? undefined : onDisk.get(from.hash)
    if (theirs === undefined || file.size === undefined) return undefined
    // Without its name, the torrent's only file is the one.
    const found = theirs.filter((seen) =>
      from?.name === undefined ? theirs.length === 1 : seen !== undefined && baseName(seen.realPath) === from.name
    )
    const seeded = found.length === 1 ? found[0] : undefined
    if (seeded === undefined) return undefined
    const { elsewhere } = copied(seeded)
    if (elsewhere === 0) return { leaveSeeding: file.size, withTorrents: 2 * file.size }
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

/**
 * The series stays for its next seasons: only what airs from now on is monitored (Sonarr's `future`,
 * as Add's next seasons), before its files go, so Sonarr downloads none of them again.
 */
export const keepForNextSeasons = (id: number, files: ReadonlyArray<ArrFile>): ReadonlyArray<CallRequest> => [
  monitorNewSeasons(id),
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
