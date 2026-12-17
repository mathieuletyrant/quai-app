/**
 * A title's torrents (GLOSSARY): the ones seeding the files it has in the library now. Radarr's or
 * Sonarr's history says which download each file was imported from; the disk's copies, which
 * torrents share those files (its cross-seeds). Never by names nor sizes: a torrent Quai isn't sure
 * of is left out, and one whose file was replaced since isn't the title's any more. Pure.
 */
import type { TitleTorrent } from "@quai/api"
import { type ArrFile, type ArrImports, importedEvent } from "../integrations/arr.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeededFile } from "../storage/Copies.ts"
import { seedingTorrent } from "../storage/SeedingOnly.ts"

/** What the library holds of a file: a movie's, or a season's by its number. */
type Holding = "movie" | number

/** A file of the library now, and the download's file it came from. */
interface Imported {
  readonly holding: Holding
  /** The download's file, without its folders: Radarr may see them under another path. */
  readonly name: string | undefined
}

/** The imports that made the title's files of now, by their torrent's lowercase hash. */
export type ImportsByTorrent = ReadonlyMap<string, ReadonlyArray<Imported>>

/** A path's last part. */
export const baseName = (path: string) => path.split(/[\\/]/).at(-1)!

/** The files a history says were imported, each with the download it came from. */
export const importedFiles = (history: ArrImports) =>
  history.flatMap(({ data, downloadId, eventType }) =>
    (eventType ?? importedEvent) !== importedEvent || !data?.fileId || !downloadId ? [] : [{
      fileId: data.fileId,
      /** Its torrent's, lowercase. */
      hash: downloadId.toLowerCase(),
      name: data.droppedPath ? baseName(data.droppedPath) : undefined
    }]
  )

export const importsByTorrent = (files: ReadonlyArray<ArrFile>, history: ArrImports): ImportsByTorrent => {
  const holdings = new Map(files.map((file): [string, Holding] => [String(file.id), file.seasonNumber ?? "movie"]))
  const imports = new Map<string, Array<Imported>>()
  for (const { fileId, hash, name } of importedFiles(history)) {
    const holding = holdings.get(fileId)
    if (holding === undefined) continue
    const known = imports.get(hash)
    if (known === undefined) imports.set(hash, [{ holding, name }])
    else known.push({ holding, name })
  }
  return imports
}

export interface TitleTorrentsInput {
  readonly imports: ImportsByTorrent
  /** Every finished torrent. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  /** Each torrent's files on the disk, by lowercase hash (`SeededFiles`); undefined for one it can't see. */
  readonly files: ReadonlyMap<string, ReadonlyArray<SeededFile>>
}

/**
 * What the library holds of a torrent's file, by its name. One no import names is the torrent's one
 * holding's, when it has only one: in a pack of several seasons, Quai can't tell whose it is, nor
 * of a name two seasons share.
 */
const holdingOf = (imported: ReadonlyArray<Imported>) => {
  const all = new Set(imported.map(({ holding }) => holding))
  const named = new Set(imported.map(({ name }) => name))
  return (file: string): Holding | undefined => {
    if (all.size === 1) return named.has(undefined) || named.has(file) ? [...all][0] : undefined
    const holdings = new Set(imported.filter(({ name }) => name === file).map(({ holding }) => holding))
    return holdings.size === 1 ? [...holdings][0] : undefined
  }
}

/** What the library holds of each file on the disk, by its id, that a torrent was imported from. */
const holdingsOnDisk = ({ files, imports }: TitleTorrentsInput): ReadonlyMap<string, ReadonlySet<Holding>> => {
  const onDisk = new Map<string, Set<Holding>>()
  for (const [hash, imported] of imports) {
    const holdingOfFile = holdingOf(imported)
    for (const file of files.get(hash) ?? []) {
      const holding = file === undefined ? undefined : holdingOfFile(baseName(file.realPath))
      if (file !== undefined && holding !== undefined) {
        onDisk.set(file.id, (onDisk.get(file.id) ?? new Set()).add(holding))
      }
    }
  }
  return onDisk
}

/** The title's torrents: those imported from, then their cross-seeds, each in the clients' order. */
export const titleTorrents = (input: TitleTorrentsInput): ReadonlyArray<TitleTorrent> => {
  const onDisk = holdingsOnDisk(input)
  const listed = new Set<string>()
  const found = input.torrents.flatMap((torrent) => {
    const hash = torrent.hash.toLowerCase()
    // A torrent two clients were given is one.
    if (listed.has(hash)) return []
    listed.add(hash)
    const imported = input.imports.get(hash) ?? []
    const holdings = new Set([
      ...imported.map(({ holding }) => holding),
      ...(input.files.get(hash) ?? []).flatMap((file) => [...(onDisk.get(file?.id ?? "") ?? [])])
    ])
    if (holdings.size === 0) return []
    const seasons = [...holdings].filter((holding) => holding !== "movie").sort((left, right) => left - right)
    return [{ crossSeed: imported.length === 0, shown: { torrent: seedingTorrent(torrent), seasons } }]
  })
  return [...found.filter((one) => !one.crossSeed), ...found.filter((one) => one.crossSeed)].map((one) => one.shown)
}
