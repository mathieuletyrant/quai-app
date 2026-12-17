/**
 * A title's torrents (GLOSSARY): the ones seeding the files it has in the library now. The
 * imports say which download each file came from (`TorrentImports.ts`); the disk's copies, which
 * torrents share those files (its cross-seeds), told by the library's own file when Quai Home sees
 * it: the torrent it was imported from may be gone, or not known. Never by names nor sizes: a torrent Quai isn't sure
 * of is left out, and one whose file was replaced since isn't the title's any more. Pure.
 */
import type { TitleTorrent } from "@quai/api"
import type { DiskFile } from "../home/HomeLink.ts"
import type { ArrFile, ArrImports } from "../integrations/arr.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeededFile } from "../storage/Copies.ts"
import { seedingTorrent } from "../storage/SeedingOnly.ts"
import { baseName, type Imported, importsOf } from "./TorrentImports.ts"

/** What the library holds of a file: a movie's, or a season's by its number. */
type Holding = "movie" | number

/** The imports that made the title's files of now, by their torrent's lowercase hash. */
export type ImportsByTorrent = ReadonlyMap<string, ReadonlyArray<Imported<Holding>>>

/** What the library holds of each of its own files on the disk, by the file's id there. */
export type LibraryHoldings = ReadonlyMap<string, ReadonlySet<Holding>>

const holdingOfRow = (file: ArrFile): Holding => file.seasonNumber ?? "movie"

/** The title's files Quai Home sees (`library`, by the file's id in Radarr or Sonarr), as `LibraryHoldings`. */
export const libraryHoldings = (
  files: ReadonlyArray<ArrFile>,
  library: ReadonlyMap<number, DiskFile>
): LibraryHoldings => {
  const holdings = new Map<string, Set<Holding>>()
  for (const file of files) {
    const own = library.get(file.id)
    if (own !== undefined) holdings.set(own.id, (holdings.get(own.id) ?? new Set()).add(holdingOfRow(file)))
  }
  return holdings
}

export const importsByTorrent = (files: ReadonlyArray<ArrFile>, history: ArrImports): ImportsByTorrent =>
  importsOf(new Map(files.map((file): [string, Holding] => [String(file.id), holdingOfRow(file)])), history)

export interface TitleTorrentsInput {
  readonly imports: ImportsByTorrent
  /** Its files Quai Home sees in the library; empty when it sees none. */
  readonly library: LibraryHoldings
  /** Every finished torrent. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  /** Each torrent's files on the disk, by lowercase hash (`FinishedTorrents`); undefined for one it can't see. */
  readonly files: ReadonlyMap<string, ReadonlyArray<SeededFile>>
}

/**
 * What the library holds of a torrent's file, by its name. One no import names is the torrent's one
 * holding's, when it has only one: in a pack of several seasons, Quai can't tell whose it is, nor
 * of a name two seasons share.
 */
const holdingOf = (imported: ReadonlyArray<Imported<Holding>>) => {
  const all = new Set(imported.map(({ holding }) => holding))
  const named = new Set(imported.map(({ name }) => name))
  return (file: string): Holding | undefined => {
    if (all.size === 1) return named.has(undefined) || named.has(file) ? [...all][0] : undefined
    const holdings = new Set(imported.filter(({ name }) => name === file).map(({ holding }) => holding))
    return holdings.size === 1 ? [...holdings][0] : undefined
  }
}

/** What the library holds of each file on the disk, by its id: its own, and those of the torrents it imported from. */
const holdingsOnDisk = ({ files, imports, library }: TitleTorrentsInput): ReadonlyMap<string, ReadonlySet<Holding>> => {
  const onDisk = new Map([...library].map(([id, holdings]) => [id, new Set(holdings)]))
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
