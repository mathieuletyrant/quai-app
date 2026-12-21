/**
 * Delete (GLOSSARY), worked out: the space surely back for each choice, and how a series stays for
 * its next seasons. Pure: `DeleteTitle.ts` reads and calls.
 */
import type { TitleTorrent } from "@quai/api"
import type { CallRequest, DiskFile } from "../home/HomeLink.ts"
import type { ArrFile, ArrImports } from "../integrations/arr.ts"
import { monitorNewSeasons } from "../integrations/sonarr.ts"
import type { OnDisk } from "../storage/Copies.ts"
import { baseName, importedFiles } from "./TorrentImports.ts"

export interface DeletionSpace {
  readonly leaveSeeding: number
  readonly withTorrents: number
  /** A copy of its files is neither the library's nor one of its torrents': it keeps them either way. */
  readonly copyElsewhere: boolean
}

export interface DeletionSpaceInput {
  /** The title's files of now. */
  readonly files: ReadonlyArray<ArrFile>
  /** Those files on the disk, by their id; missing for one Quai Home can't see (a library it isn't given). */
  readonly library: ReadonlyMap<number, DiskFile>
  readonly history: ArrImports
  /** The title's torrents, by hash. */
  readonly torrents: ReadonlyArray<string>
  /** Every finished torrent's files on the disk. */
  readonly onDisk: OnDisk
  /** Every download client answered: a torrent of a silent one may hold a file whose links aren't seen. */
  readonly allAnswered: boolean
}

/** The file of the torrent it was imported from; undefined when it can't be told. */
const importedFrom = ({ history, onDisk }: DeletionSpaceInput) => {
  const origins = new Map(importedFiles(history).map((imported) => [imported.fileId, imported]))
  return (file: ArrFile): DiskFile | undefined => {
    const from = origins.get(String(file.id))
    const theirs = from === undefined ? undefined : onDisk.files.get(from.hash)
    if (theirs === undefined) return undefined
    // Without its name, the torrent's only file is the one.
    const found = theirs.filter((seen) =>
      from?.name === undefined ? theirs.length === 1 : seen !== undefined && baseName(seen.realPath) === from.name
    )
    return found.length === 1 ? found[0] : undefined
  }
}

/** Told by its torrent's file alone, the library's out of sight: a link that is no torrent's is taken for the library's. */
const toldByTorrent = (size: number, seeded: DiskFile, onDisk: OnDisk): DeletionSpace => {
  const { elsewhere } = onDisk.copiesOf(seeded)
  if (elsewhere === 0) return { leaveSeeding: size, withTorrents: 2 * size, copyElsewhere: false }
  // The library's own link, and no other: the last copy goes with the torrents.
  return { leaveSeeding: 0, withTorrents: elsewhere === 1 ? size : 0, copyElsewhere: elsewhere > 1 }
}

/**
 * Told by the library's own file: its links are all its copies, whoever has them. A torrent it was
 * copied from, not linked to, holds a file of its own, that goes with the torrents.
 */
const toldByLibrary = (
  size: number,
  own: DiskFile,
  seeded: DiskFile | undefined,
  { onDisk, torrents }: DeletionSpaceInput
): DeletionSpace => {
  const theirPaths = new Set(
    torrents.flatMap((hash) => onDisk.files.get(hash.toLowerCase()) ?? []).flatMap((file) =>
      file?.id === own.id && file.realPath !== own.realPath ? [file.realPath] : []
    )
  )
  const copyElsewhere = own.links > 1 + theirPaths.size
  const copied = seeded !== undefined && seeded.id !== own.id && onDisk.copiesOf(seeded).elsewhere === 0
  return {
    leaveSeeding: own.links === 1 ? size : 0,
    withTorrents: (copyElsewhere ? 0 : size) + (copied ? size : 0),
    copyElsewhere
  }
}

/**
 * The space back when the title goes: told file by file by its copies, undefined as soon as one
 * can't be told. The library's own file says it, when Quai Home sees it, with or without a torrent.
 * Else the torrent it was imported from does, while every client answers; imported by hand or its
 * torrent gone, nothing does. A file comes back with its last copy.
 */
export const deletionSpace = (input: DeletionSpaceInput): DeletionSpace | undefined => {
  const seededOf = importedFrom(input)
  const backs = input.files.map((file): DeletionSpace | undefined => {
    if (file.size === undefined) return undefined
    const own = input.library.get(file.id)
    const seeded = seededOf(file)
    if (own !== undefined) return toldByLibrary(file.size, own, seeded, input)
    return seeded === undefined || !input.allAnswered ? undefined : toldByTorrent(file.size, seeded, input.onDisk)
  })
  return backs.reduce<DeletionSpace | undefined>(
    (total, back) =>
      total === undefined || back === undefined ? undefined : {
        leaveSeeding: total.leaveSeeding + back.leaveSeeding,
        withTorrents: total.withTorrents + back.withTorrents,
        copyElsewhere: total.copyElsewhere || back.copyElsewhere
      },
    { leaveSeeding: 0, withTorrents: 0, copyElsewhere: false }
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

/**
 * One season's share of its series: its files, its torrents that hold no other season (the only ones
 * that may go with it), and those that hold another too, which keep seeding.
 */
export const seasonShare = (
  series: { readonly files: ReadonlyArray<ArrFile>; readonly torrents: ReadonlyArray<TitleTorrent> },
  season: number
) => {
  const holding = series.torrents.filter((one) => one.seasons.includes(season))
  return {
    files: series.files.filter((file) => file.seasonNumber === season),
    torrents: holding.filter((one) => one.seasons.length === 1),
    staying: holding.filter((one) => one.seasons.length > 1)
  }
}

/**
 * One season goes: Sonarr stops monitoring it, and its episodes with it, before its files go, so it
 * downloads none of them again. The series' own monitoring is left as it is.
 */
export const deleteSeason = (
  id: number,
  season: number,
  files: ReadonlyArray<ArrFile>
): ReadonlyArray<CallRequest> => [
  {
    service: "sonarr",
    method: "POST",
    path: "/api/v3/seasonpass",
    body: { series: [{ id, seasons: [{ seasonNumber: season, monitored: false }] }] }
  },
  {
    service: "sonarr",
    method: "DELETE",
    path: "/api/v3/episodefile/bulk",
    body: { episodeFileIds: files.map((file) => file.id) }
  }
]
