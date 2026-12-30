import { Array as Arr } from "effect"
import { type Planned, plannedFixId, plannedTitle } from "../fixes/PlannedDeletion.ts"
import { type LibraryImports, seasonOfRelease } from "../integrations/arr.ts"
import type { SeedCleanup } from "../integrations/cleanuparr.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { RadarrGrabs, RadarrMovie } from "../integrations/radarr.ts"
import type { SonarrGrabs, SonarrSeries } from "../integrations/sonarr.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { type ImportedTitles, importedTitles } from "../library/TorrentImports.ts"
import { dueAt } from "./Rows.ts"
import {
  covers,
  type ReleaseInput,
  type SharedFiles,
  type SpaceBackInput,
  type TitleKey,
  type TorrentInput
} from "./SpaceBack.ts"

/**
 * What space back is decided on, from what Upcoming read. Pure. A read is `null` when its service
 * isn't reached (nothing to know), `undefined` when it was asked and didn't answer (nothing sure).
 */
export interface SpaceReads {
  readonly now: number
  /** Reclaimerr's planned deletions. */
  readonly planned: ReadonlyArray<Planned>
  readonly movies: ReadonlyArray<RadarrMovie> | null | undefined
  readonly series: ReadonlyArray<SonarrSeries> | null | undefined
  /** Each grabbing service's grabs, by service: a tool that grabs gets its key here, and every rule reads it. */
  readonly grabs: GrabReads
  /** Radarr's and Sonarr's imports: what each torrent is tied to its title by. */
  readonly imports: ImportReads
  /** Whether Radarr's and Sonarr's imports are hardlinks: undefined when not read. */
  readonly hardlinks: { readonly movie: boolean | undefined; readonly series: boolean | undefined }
  readonly torrents: ReadonlyArray<FinishedTorrent> | null | undefined
  /** The download cleaner's plans for the torrents. */
  readonly cleanups: ReadonlyArray<SeedCleanup>
  readonly unlinkedCategory: string | undefined
  /** The torrents sharing files as Quai Home's disk shows them; undefined when it wasn't read. */
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
}

/** The grabs of every service that grabs; `null` when not reached, `undefined` when it didn't answer. */
export interface GrabReads {
  readonly radarr: typeof RadarrGrabs.Type | null | undefined
  readonly sonarr: typeof SonarrGrabs.Type | null | undefined
}

/** Each service's imports, as `GrabReads`. */
export interface ImportReads {
  readonly radarr: LibraryImports | null | undefined
  readonly sonarr: LibraryImports | null | undefined
}

/** Every grab of every service, whatever the service: the one list the rules below go through. */
const allGrabs = (grabs: GrabReads) => Object.values(grabs).flatMap((list) => list ?? [])

/** The title a grab was for, as space back keys it: a series' season when the release names one. */
export const grabKey = (
  grab: {
    readonly movieId?: number | undefined
    readonly seriesId?: number | undefined
    readonly sourceTitle?: string | undefined
  }
): TitleKey | undefined => {
  if (grab.movieId !== undefined) return LibraryId.movie(grab.movieId)
  if (grab.seriesId === undefined) return undefined
  const season = grab.sourceTitle === undefined ? undefined : seasonOfRelease(grab.sourceTitle)
  return season === undefined ? LibraryId.series(grab.seriesId) : LibraryId.season(grab.seriesId, season)
}

/** Each torrent's hash (lowercase) to the title it was grabbed for. */
const grabsByHash = (reads: GrabReads): ReadonlyMap<string, TitleKey> => {
  const grabs = new Map<string, TitleKey>()
  for (const grab of allGrabs(reads)) {
    const key = grabKey(grab)
    if (key !== undefined && grab.downloadId) grabs.set(grab.downloadId.toLowerCase(), key)
  }
  return grabs
}

/**
 * The one title whose files of now a torrent was imported as; undefined when none is, or several.
 * A season only when the torrent surely holds no other: its whole series for a pack, even when
 * the library took (or kept) one season of it, since a set's space is the whole torrent's.
 */
const tiedTo = (imported: ImportedTitles, grabbed: TitleKey | undefined): TitleKey | undefined => {
  const titles = new Set([...imported.now].map(LibraryId.titleOf))
  if (titles.size !== 1) return undefined
  const title = [...titles][0]!
  const keys = [...imported.ever].filter((key) => LibraryId.titleOf(key) === title)
  return keys.length === 1 && grabbed !== title ? keys[0] : title
}

/**
 * The title each torrent (lowercase hash) is surely tied to, by its imports as on a title's page
 * (`TorrentImports.ts`); and, for one that isn't (its file replaced since, never imported, imported
 * as several titles), the titles it was imported or grabbed as: it may hold their files.
 * `retied`: those imported as another title than the one grabbed.
 */
export const titlesByHash = (
  reads: Pick<SpaceReads, "grabs" | "imports">
): Pick<SpaceBackInput, "titles" | "maybe" | "retied"> => {
  const grabs = grabsByHash(reads.grabs)
  const imports = new Map(
    Object.values(reads.imports).flatMap((history) => [...importedTitles(history ?? [])])
  )
  const titles = new Map<string, TitleKey>()
  const maybe = new Map<string, ReadonlyArray<TitleKey>>()
  const retied = new Set<string>()
  for (const hash of new Set([...grabs.keys(), ...imports.keys()])) {
    const grabbed = grabs.get(hash)
    const imported = imports.get(hash)
    const key = imported === undefined ? undefined : tiedTo(imported, grabbed)
    if (key !== undefined && grabbed !== undefined && !covers(key, grabbed) && !covers(grabbed, key)) retied.add(hash)
    if (key !== undefined) titles.set(hash, key)
    else maybe.set(hash, [...new Set([...(imported?.ever ?? []), ...(grabbed === undefined ? [] : [grabbed])])])
  }
  return { titles, maybe, retied }
}

/** Each release grabbed, with its title, name and listed size: what a cross-seed is matched to. */
export const releasesOf = (reads: GrabReads): ReadonlyArray<ReleaseInput> =>
  allGrabs(reads).flatMap((grab) => {
    const key = grabKey(grab)
    if (key === undefined || !grab.sourceTitle) return []
    const size = Number(grab.data?.size ?? Number.NaN)
    return [{ key, name: grab.sourceTitle, size: Number.isFinite(size) ? size : undefined }]
  })

/**
 * Whether a title's files may still be in the library. Only a title Radarr or Sonarr lists with no
 * file is surely gone: one they don't list may have been removed without its files.
 */
export const libraryHolds = (reads: Pick<SpaceReads, "movies" | "series">) => {
  const movies = byId(reads.movies ?? [])
  const series = byId(reads.series ?? [])
  return (key: TitleKey): boolean => {
    const parsed = LibraryId.parse(key)
    if (parsed === undefined) return true
    if (parsed.kind === "movie") {
      const movie = movies.get(parsed.id)
      return movie === undefined || movie.hasFile !== false
    }
    const show = series.get(parsed.id)
    return show === undefined || (show.statistics?.sizeOnDisk ?? 1) > 0
  }
}

/** A list by id, the first of each id, as `find` would. */
const byId = <A extends { readonly id: number }>(list: ReadonlyArray<A>): ReadonlyMap<number, A> => {
  const found = new Map<number, A>()
  for (const item of list) if (!found.has(item.id)) found.set(item.id, item)
  return found
}

/** When a torrent's files go with a cleanup: never (Infinity) when they stay, or without a sure date. */
const filesGoAt = ({ at, freesFiles, timing }: SeedCleanup) =>
  freesFiles && timing !== "from" && at !== undefined ? at : Infinity

/**
 * The torrents as space back takes them, with what the download cleaner plans for each. One that
 * several clients have is one torrent, cleaned once the last of them is: its files stay as long as one
 * client has no cleanup planned.
 */
export const torrentInputs = (
  torrents: ReadonlyArray<FinishedTorrent>,
  cleanups: ReadonlyArray<SeedCleanup>
): ReadonlyArray<TorrentInput> => {
  const cleanupsOf = Arr.groupBy(cleanups, (cleanup) => cleanup.torrent.hash.toLowerCase())
  return Object.entries(Arr.groupBy(torrents, (torrent) => torrent.hash.toLowerCase())).map(([hash, held]) => {
    const torrent = held[0]
    const planned = cleanupsOf[hash] ?? []
    const last = planned.length < held.length
      ? undefined
      : planned.reduce((one, other) => filesGoAt(other) > filesGoAt(one) ? other : one)
    return {
      hash: torrent.hash,
      name: torrent.name,
      size: torrent.size,
      category: torrent.category,
      cleanup: last === undefined ? undefined : { at: last.at, timing: last.timing, freesFiles: last.freesFiles }
    }
  })
}

/** Space back's input. Torrents Quai can't place (a reached *arr's grabs or imports didn't answer, the download client didn't) make nothing sure. */
export const spaceInputs = (reads: SpaceReads): SpaceBackInput => {
  const placeable = [...Object.values(reads.grabs), ...Object.values(reads.imports)].every((list) => list !== undefined)
  const sources = { movies: reads.movies ?? undefined, series: reads.series ?? undefined }
  return {
    deletions: reads.planned.map((planned) => ({
      id: plannedFixId(planned),
      title: planned.title,
      key: plannedTitle(planned, sources)?.deletedWhole,
      at: dueAt(planned.deletesAt, reads.now) * 1000,
      sizeBytes: planned.sizeBytes
    })),
    torrents: reads.torrents === null
      ? []
      : reads.torrents === undefined || !placeable
      ? undefined
      : torrentInputs(reads.torrents, reads.cleanups),
    ...titlesByHash(reads),
    releases: releasesOf(reads.grabs),
    inLibrary: libraryHolds(reads),
    hardlinks: reads.hardlinks,
    unlinkedCategory: reads.unlinkedCategory,
    copies: reads.copies
  }
}
