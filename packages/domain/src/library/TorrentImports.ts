/**
 * Which torrent each file of the library was imported from: the one rule that ties a torrent to a
 * title, for a title's page and Delete (`TitleTorrents.ts`, one title's history and its files of
 * now) and for Upcoming (`SpaceInputs.ts`, the whole library's history). Radarr's or Sonarr's
 * imports say it, never a grab (it may be imported as another title, or never), a name nor a size.
 * Pure.
 */
import { type ArrImports, epochSeconds, importedEvent, type LibraryImports } from "../integrations/arr.ts"
import * as LibraryId from "./LibraryId.ts"

/** What the library holds of a file (a season, a title), and the download's file it came from. */
export interface Imported<Holding> {
  readonly holding: Holding
  /** The download's file, without its folders: Radarr may see them under another path. */
  readonly name: string | undefined
}

/** A path's last part. */
export const baseName = (path: string) => path.split(/[\\/]/).at(-1)!

const isImport = ({ eventType }: ArrImports[number]) => (eventType ?? importedEvent) === importedEvent

/** The files a history says were imported, each with the download it came from. */
export const importedFiles = (history: ArrImports) =>
  history.filter(isImport).flatMap(({ data, downloadId }) =>
    !data?.fileId || !downloadId ? [] : [{
      fileId: data.fileId,
      /** Its torrent's, lowercase. */
      hash: downloadId.toLowerCase(),
      name: data.droppedPath ? baseName(data.droppedPath) : undefined
    }]
  )

/** The imports that made these files (what the library holds of each, by its id), by their torrent's lowercase hash. */
export const importsOf = <Holding>(
  holdings: ReadonlyMap<string, Holding>,
  history: ArrImports
): ReadonlyMap<string, ReadonlyArray<Imported<Holding>>> => {
  const imports = new Map<string, Array<Imported<Holding>>>()
  for (const { fileId, hash, name } of importedFiles(history)) {
    const holding = holdings.get(fileId)
    if (holding === undefined) continue
    const known = imports.get(hash)
    if (known === undefined) imports.set(hash, [{ holding, name }])
    else known.push({ holding, name })
  }
  return imports
}

/** The titles (a movie, a season) a torrent's files were imported as. */
export interface ImportedTitles {
  /** Those that have one of its files now. */
  readonly now: ReadonlySet<LibraryId.LibraryId>
  /** Every one, those whose files were all replaced since too. */
  readonly ever: ReadonlySet<LibraryId.LibraryId>
}

type LibraryImport = LibraryImports[number]

const titleOfImport = ({ episode, movieId, seriesId }: LibraryImport): LibraryId.LibraryId | undefined => {
  if (movieId !== undefined) return LibraryId.movie(movieId)
  if (seriesId === undefined) return undefined
  return episode == null ? LibraryId.series(seriesId) : LibraryId.season(seriesId, episode.seasonNumber)
}

/**
 * The files the library has now, by their ids: each movie's or episode's last import, by hand too.
 * Told by the history rather than by the files: Sonarr lists those one series at a time, and a file
 * Reclaimerr has just deleted must still be tied to the torrent that holds it (Gone).
 */
const latestFiles = (history: LibraryImports): ReadonlySet<string> => {
  const latest = new Map<number, { readonly at: number; readonly fileId: string | undefined }>()
  for (const row of history.filter(isImport)) {
    const id = row.movieId ?? row.episodeId
    const at = epochSeconds(row.date) ?? 0
    if (id === undefined || at < (latest.get(id)?.at ?? -Infinity)) continue
    latest.set(id, { at, fileId: row.data?.fileId ?? undefined })
  }
  return new Set([...latest.values()].flatMap(({ fileId }) => fileId ?? []))
}

/** The titles each torrent (lowercase hash) was imported as, by one service's history: its files' ids are its own. */
export const importedTitles = (history: LibraryImports): ReadonlyMap<string, ImportedTitles> => {
  const latest = latestFiles(history)
  const ever = new Map<string, LibraryId.LibraryId>()
  for (const row of history.filter(isImport)) {
    const title = titleOfImport(row)
    if (title !== undefined && row.data?.fileId) ever.set(row.data.fileId, title)
  }
  const now = importsOf(new Map([...ever].filter(([fileId]) => latest.has(fileId))), history)
  const titles = (imports: ReadonlyArray<Imported<LibraryId.LibraryId>> = []) =>
    new Set(imports.map(({ holding }) => holding))
  return new Map(
    [...importsOf(ever, history)].map(([hash, imports]) => [
      hash,
      { now: titles(now.get(hash)), ever: titles(imports) }
    ])
  )
}
