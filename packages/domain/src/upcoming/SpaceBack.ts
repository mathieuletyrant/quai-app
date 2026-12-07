/**
 * Space back (GLOSSARY): when a title's room on the disk really comes back. With hardlinks, the
 * library's copy and every torrent seeding the same files (cross-seeds too) are one set of files:
 * the space comes back when the last of them goes, and only then. Pure: the caller reads the
 * services, this decides. Whatever Quai can't be sure of gives no space at all: a row says "+X GB"
 * only when its own moment is surely the last copy going.
 */
import type { TitleKind } from "@quai/api"
import type { CleanupTiming } from "../integrations/cleanuparr.ts"
import * as LibraryId from "../library/LibraryId.ts"

/** A title as the library holds it (`LibraryId`): a movie, a series, a season. */
export type TitleKey = LibraryId.LibraryId

/** A deletion Reclaimerr plans, as space back needs it. */
export interface DeletionInput {
  readonly candidateId: number
  /** As Reclaimerr names it: "Chainsaw Man – Le Film : L'arc de Reze". */
  readonly title: string
  /** The title it deletes whole; undefined when it isn't known, or only part of it goes. */
  readonly key: TitleKey | undefined
  /** Epoch milliseconds. */
  readonly at: number
  /** What Reclaimerr says it weighs. */
  readonly sizeBytes: number | undefined
}

/** A finished torrent, and when the download cleaner takes it (none: it stays). */
export interface TorrentInput {
  readonly hash: string
  readonly name: string
  readonly size: number
  readonly category: string | undefined
  readonly cleanup: {
    /** Epoch milliseconds; undefined when only a ratio takes it. */
    readonly at: number | undefined
    readonly timing: CleanupTiming
    /** Its files go with it (Delete, with the source files). */
    readonly freesFiles: boolean
  } | undefined
  /** Bytes of its largest file, when its files were read (`filesToRead`). */
  readonly largestFile?: number | undefined
}

/** A release Radarr or Sonarr grabbed, and the title it is in the library. */
export interface ReleaseInput {
  readonly key: TitleKey
  /** The release's name: "Vampire.Diaries.2009.S07.MULTI.VFF.1080p.WEB.EAC3.5.1.x264-BTT". */
  readonly name: string
  /** Bytes, as the indexer listed it; undefined when not known. */
  readonly size: number | undefined
}

export interface SpaceBackInput {
  readonly deletions: ReadonlyArray<DeletionInput>
  /** Every finished torrent; undefined when qBittorrent couldn't be read (nothing can be sure then). */
  readonly torrents: ReadonlyArray<TorrentInput> | undefined
  /** The title each download was grabbed for, by lowercase hash. */
  readonly grabs: ReadonlyMap<string, TitleKey>
  /** The releases grabbed, with their titles: what a cross-seed under another hash is matched to. */
  readonly releases: ReadonlyArray<ReleaseInput>
  /** Whether the title's files may still be in the library (true when Quai can't tell). */
  readonly inLibrary: (key: TitleKey) => boolean
  /** Whether Radarr's (movie) and Sonarr's (series) imports are hardlinks; undefined when unknown. */
  readonly hardlinks: { readonly movie: boolean | undefined; readonly series: boolean | undefined }
  /** Cleanuparr's category for torrents no hardlink holds: their files aren't in the library. */
  readonly unlinkedCategory: string | undefined
}

export interface SpaceBack {
  /** Bytes that come back when Reclaimerr deletes the candidate. */
  readonly deletions: ReadonlyMap<number, number>
  /** Bytes that come back when the download cleaner takes the torrent, by lowercase hash. */
  readonly torrents: ReadonlyMap<string, number>
}

const kindOf = (key: TitleKey): TitleKind => LibraryId.parse(key)?.kind ?? "series"

const titleOf = LibraryId.titleOf

/** Whether deleting `deleted` takes the files of `files`: the same title, or a season of the series deleted. */
export const covers = (deleted: TitleKey, files: TitleKey) =>
  deleted === files || (deleted === titleOf(deleted) && titleOf(files) === deleted)

/**
 * Torrents whose largest file is the same size, to the byte, hold the same files: a cross-seed of
 * the other. Not their names: cross-seed links a release under each tracker's name for it ("Love
 * Hard.mkv", "Love.Hard.2021.MULTI.1080p…"), or as a folder with an .nfo more.
 */
const filesOf = (torrent: TorrentInput) => String(torrent.largestFile ?? torrent.size)

/** A torrent named as a media file holds only that file: its size is its file's. */
const singleFile = (name: string) => /\.(mkv|mp4|m4v|avi|ts|wmv|mov|iso)$/i.test(name)

/** How near in size a folder may be to a torrent holding part of its files: an .nfo, a sample more. */
const nearShare = 0.01

/**
 * The torrents whose files Quai reads to tell which hold the same files: one per size (torrents
 * the same size hold the same files), for the folders within 1% of another size, as a cross-seed
 * holding part of them is. The others hold the same files as the torrents of their size only.
 */
export const filesToRead = (
  torrents: ReadonlyArray<Pick<TorrentInput, "hash" | "name" | "size">>
): ReadonlyArray<{ readonly hash: string; readonly size: number }> => {
  const sizes = [...new Set(torrents.map((torrent) => torrent.size))].sort((left, right) => left - right)
  const index = new Map(sizes.map((size, at) => [size, at]))
  const near = (size: number) => {
    const at = index.get(size)!
    return [sizes[at - 1], sizes[at + 1]].some((other) =>
      other !== undefined && Math.abs(other - size) <= nearShare * Math.max(other, size)
    )
  }
  const read = new Map<number, string>()
  for (const torrent of torrents) {
    if (!read.has(torrent.size) && !singleFile(torrent.name) && near(torrent.size)) {
      read.set(torrent.size, torrent.hash.toLowerCase())
    }
  }
  return [...read].map(([size, hash]) => ({ hash, size }))
}

/** Torrents holding the same files, and the title they are in the library. */
export interface FileSet {
  readonly torrents: ReadonlyArray<TorrentInput>
  /** The title they are in the library as; `null` when known not to be; undefined when Quai can't place them. */
  readonly key: TitleKey | null | undefined
}

/** The torrents grouped by the files they share, each set with the title it is in the library. */
export const fileSets = (
  input: Pick<SpaceBackInput, "grabs" | "unlinkedCategory">,
  torrents: ReadonlyArray<TorrentInput>
): ReadonlyArray<FileSet> => {
  const sets = new Map<string, Array<TorrentInput>>()
  for (const torrent of torrents) {
    const files = filesOf(torrent)
    const set = sets.get(files)
    if (set === undefined) sets.set(files, [torrent])
    else set.push(torrent)
  }
  return [...sets.values()].map((members): FileSet => {
    const keys = new Set(members.flatMap((member) => {
      const key = input.grabs.get(member.hash.toLowerCase())
      return key === undefined ? [] : [key]
    }))
    if (keys.size > 1) return { torrents: members, key: undefined }
    if (keys.size === 1) return { torrents: members, key: [...keys][0]! }
    const unlinked = input.unlinkedCategory !== undefined &&
      members.some((member) => member.category === input.unlinkedCategory)
    return { torrents: members, key: unlinked ? null : undefined }
  })
}

/** One copy of the files going: the earliest and latest it can, and the row that says so. */
interface Going {
  readonly row: { readonly deletion: number } | { readonly torrent: string }
  readonly earliest: number
  readonly latest: number
}

/** When a torrent's files go: never (Infinity) when they stay, or when Quai can't bound it. */
export const torrentGoing = (torrent: TorrentInput): Going => {
  const cleanup = torrent.cleanup
  const row = { torrent: torrent.hash.toLowerCase() }
  if (cleanup === undefined || !cleanup.freesFiles || cleanup.at === undefined || cleanup.timing === "from") {
    return { row, earliest: Infinity, latest: Infinity }
  }
  return { row, earliest: cleanup.timing === "at" ? cleanup.at : -Infinity, latest: cleanup.at }
}

const rowKey = (row: Going["row"]) => "deletion" in row ? `deletion:${row.deletion}` : `torrent:${row.torrent}`

/** Whether `copy` goes after `other`: later at its latest, then at its earliest, then by its row. */
const goesAfter = (copy: Going, other: Going) =>
  copy.latest !== other.latest
    ? copy.latest > other.latest
    : copy.earliest !== other.earliest
    ? copy.earliest > other.earliest
    : rowKey(copy.row) < rowKey(other.row)

/**
 * The copy that surely goes last, if one does: every copy goes at a bounded time, and its earliest
 * is no sooner than every other's latest. A single copy is always its own last.
 */
export const surelyLast = (copies: ReadonlyArray<Going>): Going | undefined => {
  if (copies.length === 0 || copies.some((copy) => !Number.isFinite(copy.latest))) return undefined
  // Of the copies that go at the same latest, the one that goes no sooner than the others can, then
  // one row named the same whatever order qBittorrent lists the torrents in.
  const last = copies.reduce((latest, copy) => goesAfter(copy, latest) ? copy : latest)
  if (copies.length === 1) return last
  return copies.every((copy) => copy === last || copy.latest <= last.earliest) ? last : undefined
}

/**
 * Shares within which a torrent's size is a release's: a cross-seed holds the very same bytes, but
 * some indexers round the size they list.
 */
const sameReleaseShare = 0.001

/** The words of a title or a release name, lowercase, without accents. */
export const tokensOf = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== "")

/** A release or torrent name as both spell it: a single-file torrent adds the file's extension. */
export const releaseNameOf = (name: string) => tokensOf(name.replace(/\.(mkv|mp4|m4v|avi|ts)$/i, "")).join(".")

/** A title's telling words: no years or one-letter words, unless that's all it has ("1917", "X"). */
const titleWords = (title: string) => {
  const tokens = tokensOf(title)
  const telling = tokens.filter((word) => word.length > 1 && !/^(19|20)\d\d$/.test(word))
  return new Set(telling.length > 0 ? telling : tokens)
}

/** The index of the first of the sorted `values` that is `atLeast` or more (their length when none is). */
const lowerBound = (values: ReadonlyArray<number>, atLeast: number) => {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (values[middle]! < atLeast) low = middle + 1
    else high = middle
  }
  return low
}

/** Whether one of the sorted sizes is the release's (within `sameReleaseShare`). */
const releaseSized = (sizes: ReadonlyArray<number>, size: number) => {
  const share = size * sameReleaseShare
  // A byte of margin each side of the search, then the exact test.
  for (let index = lowerBound(sizes, Math.floor(size - share) - 1); index < sizes.length; index++) {
    const other = sizes[index]!
    if (other > size + share + 1) return false
    if (Math.abs(other - size) <= share) return true
  }
  return false
}

/** Whether one of the names (each a set of words) has every word of `title`: looked up from the rarest word. */
const namedAfter = (
  names: ReadonlyArray<ReadonlySet<string>>,
  withWord: ReadonlyMap<string, ReadonlyArray<number>>,
  title: ReadonlySet<string>
) => {
  const words = [...title]
  const postings = words.map((word) => withWord.get(word) ?? [])
  const rarest = postings.reduce((fewest, posting) => posting.length < fewest.length ? posting : fewest)
  return rarest.some((index) => words.every((word) => names[index]!.has(word)))
}

/** The releases by the series or movie they are of, so a deletion looks up only its own. */
const releasesByTitle = (releases: ReadonlyArray<ReleaseInput>) => {
  const byTitle = new Map<TitleKey, Array<ReleaseInput>>()
  for (const release of releases) {
    const title = titleOf(release.key)
    const known = byTitle.get(title)
    if (known === undefined) byTitle.set(title, [release])
    else known.push(release)
  }
  return (key: TitleKey): ReadonlyArray<ReleaseInput> =>
    (byTitle.get(titleOf(key)) ?? []).filter((release) => covers(key, release.key) || covers(release.key, key))
}

/**
 * Whether torrents Quai couldn't place may hold a deletion's files. Only what Radarr or Sonarr know
 * of the title counts: a cross-seed (another hash) of a release grabbed for it, by its name or its
 * size (within 0.1 % of the size its indexer listed); or every word of the title in a torrent's
 * name. A torrent that only weighs about what the deletion does holds nothing of it. Indexed once,
 * on the first deletion asked about.
 */
export const mayHold = (unplaced: ReadonlyArray<FileSet>, releases: ReadonlyArray<ReleaseInput>) => {
  let index:
    | {
      readonly releaseNames: ReadonlySet<string>
      readonly sizes: ReadonlyArray<number>
      readonly names: ReadonlyArray<ReadonlySet<string>>
      readonly withWord: ReadonlyMap<string, ReadonlyArray<number>>
      readonly releasesOf: (key: TitleKey) => ReadonlyArray<ReleaseInput>
    }
    | undefined
  const indexed = () => {
    if (index !== undefined) return index
    const members = unplaced.flatMap((set) => set.torrents)
    const names = members.map((member) => new Set(tokensOf(member.name)))
    const withWord = new Map<string, Array<number>>()
    names.forEach((name, position) => {
      for (const word of name) {
        const posting = withWord.get(word)
        if (posting === undefined) withWord.set(word, [position])
        else posting.push(position)
      }
    })
    index = {
      releaseNames: new Set(members.map((member) => releaseNameOf(member.name))),
      sizes: members.map((member) => member.size).sort((left, right) => left - right),
      names,
      withWord,
      releasesOf: releasesByTitle(releases)
    }
    return index
  }
  return (deletion: DeletionInput): boolean => {
    if (unplaced.length === 0) return false
    const { names, releaseNames, releasesOf, sizes, withWord } = indexed()
    const crossSeeded = deletion.key !== undefined &&
      releasesOf(deletion.key).some((release) =>
        releaseNames.has(releaseNameOf(release.name)) ||
        (release.size !== undefined && release.size > 0 && releaseSized(sizes, release.size))
      )
    if (crossSeeded) return true
    const title = titleWords(deletion.title)
    return title.size > 0 && namedAfter(names, withWord, title)
  }
}

const add = <K>(map: Map<K, number>, key: K, bytes: number) => map.set(key, (map.get(key) ?? 0) + bytes)

/** The titles whose deletion takes the files of `key` (`covers`): itself, and the series of a season. */
const coveringKeys = (key: TitleKey) => {
  const title = titleOf(key)
  return title === key ? [key] : [key, title]
}

/**
 * The first deletion Reclaimerr plans that takes the files of a title: the soonest, the first
 * listed of those as soon. Indexed by the title each deletes once, then looked up.
 */
const firstDeletions = (deletions: ReadonlyArray<DeletionInput>) => {
  const first = new Map<TitleKey, { readonly deletion: DeletionInput; readonly index: number }>()
  deletions.forEach((deletion, index) => {
    if (deletion.key === undefined) return
    const known = first.get(deletion.key)
    if (known === undefined || deletion.at < known.deletion.at) first.set(deletion.key, { deletion, index })
  })
  return (key: TitleKey): DeletionInput | undefined =>
    coveringKeys(key)
      .flatMap((covering) => first.get(covering) ?? [])
      .sort((left, right) => left.deletion.at - right.deletion.at || left.index - right.index)[0]?.deletion
}

/** Whether a set placed in the library may share files with `key`, one covering the other: indexed once, then looked up. */
const placedOverlap = (sets: ReadonlyArray<FileSet>) => {
  const placed = new Set<TitleKey>()
  const titles = new Set<TitleKey>()
  for (const set of sets) {
    if (typeof set.key !== "string") continue
    placed.add(set.key)
    titles.add(titleOf(set.key))
  }
  // A set of the title or of its series covers it; a whole title covers the sets of its seasons.
  return (key: TitleKey) => placed.has(key) || placed.has(titleOf(key)) || (key === titleOf(key) && titles.has(key))
}

/**
 * Every copy of a set's files and when it goes: its torrents, and with hardlinks the library's copy
 * when a deletion takes it. Undefined when Quai can't be sure: the set can't be placed, the kind's
 * hardlinks are unknown, or the library keeps the files with no deletion planned.
 */
const copiesOf = (
  input: SpaceBackInput,
  set: FileSet,
  firstDeletionOf: (key: TitleKey) => DeletionInput | undefined
): ReadonlyArray<Going> | undefined => {
  if (set.key === undefined) return undefined
  const hardlinked = set.key === null ? false : input.hardlinks[kindOf(set.key)]
  if (hardlinked === undefined) return undefined
  const torrents = set.torrents.map(torrentGoing)
  if (!hardlinked || set.key === null) return torrents
  const deletion = firstDeletionOf(set.key)
  if (deletion !== undefined) {
    return [...torrents, { row: { deletion: deletion.candidateId }, earliest: deletion.at, latest: deletion.at }]
  }
  return input.inLibrary(set.key) ? undefined : torrents
}

/**
 * The space a deletion gives back by itself, when no set's last copy accounted for it: a copy goes
 * by itself; hardlinked files only when no torrent holds them, or might.
 */
const deletionAlone = (
  input: SpaceBackInput,
  deletion: DeletionInput,
  held: (key: TitleKey) => boolean,
  mightBeHeld: (deletion: DeletionInput) => boolean
): number | undefined => {
  const key = deletion.key
  if (key === undefined || deletion.sizeBytes === undefined) return undefined
  if (input.hardlinks[kindOf(key)] === false) return deletion.sizeBytes
  return held(key) || mightBeHeld(deletion) ? undefined : deletion.sizeBytes
}

/**
 * The space each planned deletion and seed cleanup gives back, only when sure: on the row of the
 * copy that surely goes last, the size of the files. Copies (no hardlinks) are each their own space.
 * A torrent Quai can't place that may hold a title's files (`mayHold`) keeps its hardlinked
 * deletion from freeing anything by itself.
 */
export const spaceBack = (input: SpaceBackInput): SpaceBack => {
  const deletions = new Map<number, number>()
  const torrents = new Map<string, number>()
  if (input.torrents === undefined) return { deletions, torrents }
  const sets = fileSets(input, input.torrents)
  const firstDeletionOf = firstDeletions(input.deletions)

  for (const set of sets) {
    const copies = copiesOf(input, set, firstDeletionOf)
    const last = copies === undefined ? undefined : surelyLast(copies)
    if (last === undefined) continue
    const size = Math.max(...set.torrents.map((member) => member.size))
    if ("deletion" in last.row) add(deletions, last.row.deletion, size)
    else add(torrents, last.row.torrent, size)
  }

  const held = placedOverlap(sets)
  const mightBeHeld = mayHold(sets.filter((set) => set.key === undefined), input.releases)
  for (const deletion of input.deletions) {
    if (deletions.has(deletion.candidateId)) continue
    const bytes = deletionAlone(input, deletion, held, mightBeHeld)
    if (bytes !== undefined) deletions.set(deletion.candidateId, bytes)
  }
  return { deletions, torrents }
}
