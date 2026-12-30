/**
 * Space back (GLOSSARY): when a title's room on the disk really comes back. With hardlinks, the
 * library's copy and every torrent seeding the same files (cross-seeds too) are one set of files:
 * the space comes back when the last of them goes, and only then. Pure: the caller reads the
 * services, this decides. Whatever Quai can't be sure of gives no space at all: a row says "+X GB"
 * only when its own moment is surely the last copy going.
 */
import type { TitleKind } from "@quai/api"
import type { CleanupTiming } from "../integrations/DownloadCleaner.ts"
import * as LibraryId from "../library/LibraryId.ts"

/** A title as the library holds it (`LibraryId`): a movie, a series, a season. */
export type TitleKey = LibraryId.LibraryId

/** A planned deletion, as space back needs it. */
export interface DeletionInput {
  /** Its fix id (`plannedFixId`): what space back is told by, whichever service plans it. */
  readonly id: string
  /** As its service names it: "Chainsaw Man – Le Film : L'arc de Reze". */
  readonly title: string
  /** The title it deletes whole; undefined when it isn't known, or only part of it goes. */
  readonly key: TitleKey | undefined
  /** Epoch milliseconds. */
  readonly at: number
  /** What its service says it weighs. */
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
  /** Every finished torrent; undefined when the download client couldn't be read (nothing can be sure then). */
  readonly torrents: ReadonlyArray<TorrentInput> | undefined
  /** The title whose files of now each torrent was imported as, by lowercase hash. */
  readonly titles: ReadonlyMap<string, TitleKey>
  /** The titles a torrent not surely tied to one may hold files of, by lowercase hash: it was grabbed or imported as them. */
  readonly maybe?: ReadonlyMap<string, ReadonlyArray<TitleKey>> | undefined
  /** The torrents (lowercase hashes) tied to another title than the one they were grabbed for. */
  readonly retied?: ReadonlySet<string> | undefined
  /** The releases grabbed, with their titles: what a cross-seed under another hash is matched to. */
  readonly releases: ReadonlyArray<ReleaseInput>
  /** Whether the title's files may still be in the library (true when Quai can't tell). */
  readonly inLibrary: (key: TitleKey) => boolean
  /** Whether Radarr's (movie) and Sonarr's (series) imports are hardlinks; undefined when unknown. */
  readonly hardlinks: { readonly movie: boolean | undefined; readonly series: boolean | undefined }
  /** Cleanuparr's category for torrents no hardlink holds: their files aren't in the library. */
  readonly unlinkedCategory: string | undefined
  /**
   * The torrents sharing files as Quai Home's disk shows them (GLOSSARY: copies); undefined when it
   * wasn't read. A torrent in none of them (its files not seen) is placed by its size, as before.
   */
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
}

/** Torrents the disk shows sharing files, by lowercase hash. */
export interface SharedFiles {
  readonly hashes: ReadonlyArray<string>
  /** A copy that is no torrent's holds some of their files too: the library's, or one left elsewhere. */
  readonly elsewhere: boolean
}

export interface SpaceBack {
  /** Bytes that come back when Reclaimerr deletes the candidate. */
  readonly deletions: ReadonlyMap<string, number>
  /** Bytes that come back when the download cleaner takes the torrent, by lowercase hash. */
  readonly torrents: ReadonlyMap<string, number>
  /** The torrents (lowercase hashes) that hold a deletion's files when it isn't surely their last copy, by candidate. */
  readonly held: ReadonlyMap<string, ReadonlyArray<string>>
  /**
   * The torrents (lowercase hashes) imported as another title than the one grabbed, and their
   * cross-seeds, that give nothing back: a space once worked out for them was the wrong title's.
   */
  readonly disproved: ReadonlySet<string>
}

const kindOf = (key: TitleKey): TitleKind => LibraryId.parse(key)?.kind ?? "series"

const titleOf = LibraryId.titleOf

/** Whether deleting `deleted` takes the files of `files`: the same title, or a season of the series deleted. */
export const covers = (deleted: TitleKey, files: TitleKey) =>
  deleted === files || (deleted === titleOf(deleted) && titleOf(files) === deleted)

/**
 * Torrents of the same size, to the byte, hold the same files: a cross-seed of the other. Not their
 * names: cross-seed links a release under each tracker's name for it ("Love Hard.mkv",
 * "Love.Hard.2021.MULTI.1080p…").
 */
const filesOf = (torrent: TorrentInput) => String(torrent.size)

/** Torrents holding the same files, and the title they are in the library. */
export interface FileSet {
  readonly torrents: ReadonlyArray<TorrentInput>
  /** The title they are in the library as; `null` when known not to be; undefined when Quai can't place them. */
  readonly key: TitleKey | null | undefined
  /** With no `key`: the titles whose files they may be; none when nothing says. */
  readonly maybe?: ReadonlyArray<TitleKey>
  /** The disk shows a copy that is no torrent's on their files; undefined when the disk didn't tell. */
  readonly elsewhere?: boolean
}

type Placing = Pick<SpaceBackInput, "titles" | "maybe" | "unlinkedCategory">

/** The one title the torrents are tied to; when there isn't one surely, those they may be of. */
const placed = (input: Placing, members: ReadonlyArray<TorrentInput>): Pick<FileSet, "key" | "maybe"> => {
  const hashes = members.map((member) => member.hash.toLowerCase())
  const tied = new Set(hashes.flatMap((hash) => input.titles.get(hash) ?? []))
  const possibleTitles = [...new Set([...tied, ...hashes.flatMap((hash) => input.maybe?.get(hash) ?? [])])]
  return tied.size === 1 && possibleTitles.length === 1
    ? { key: possibleTitles[0] }
    : { key: undefined, maybe: possibleTitles }
}

/** The sets the disk shows: the files of one no copy holds but its torrents are in no library. */
const sharedSets = (
  input: Placing,
  byHash: ReadonlyMap<string, TorrentInput>,
  copies: ReadonlyArray<SharedFiles>
): ReadonlyArray<FileSet> =>
  copies.flatMap((shared): ReadonlyArray<FileSet> => {
    const members = shared.hashes.flatMap((hash) => byHash.get(hash.toLowerCase()) ?? [])
    if (members.length === 0) return []
    return [{
      torrents: members,
      ...(shared.elsewhere ? placed(input, members) : { key: null }),
      elsewhere: shared.elsewhere
    }]
  })

/**
 * The torrents the disk didn't show, grouped by their size. The one place a size stands for the
 * files: with the downloads not mounted in Quai Home nothing else tells a cross-seed, and taking
 * it for another file would say space comes back while it still holds it. The title itself is
 * never told by the size: only by the imports of one of them.
 */
const sizedSets = (input: Placing, torrents: ReadonlyArray<TorrentInput>): ReadonlyArray<FileSet> => {
  const sets = new Map<string, Array<TorrentInput>>()
  for (const torrent of torrents) {
    const files = filesOf(torrent)
    const set = sets.get(files)
    if (set === undefined) sets.set(files, [torrent])
    else set.push(torrent)
  }
  return [...sets.values()].map((members): FileSet => {
    const placedTitle = placed(input, members)
    if (placedTitle.key !== undefined) return { torrents: members, ...placedTitle }
    const isUnlinked = (member: TorrentInput) =>
      input.unlinkedCategory !== undefined && member.category === input.unlinkedCategory
    // Cleanuparr's check is of one torrent's files: another of that size that may be a title's stays unsure.
    const mayBeTitles = members.some((member) => {
      const hash = member.hash.toLowerCase()
      return input.titles.has(hash) || (!isUnlinked(member) && input.maybe?.has(hash) === true)
    })
    const unlinked = !mayBeTitles && members.some(isUnlinked)
    return { torrents: members, ...(unlinked ? { key: null } : placedTitle) }
  })
}

/**
 * The torrents grouped by the files they share, each set with the title it is in the library: as
 * the disk shows them when it was read, by their size otherwise.
 */
const fileSets = (
  input: Placing & Pick<SpaceBackInput, "copies">,
  torrents: ReadonlyArray<TorrentInput>
): ReadonlyArray<FileSet> => {
  const byHash = new Map(torrents.map((torrent) => [torrent.hash.toLowerCase(), torrent]))
  const shared = sharedSets(input, byHash, input.copies ?? [])
  const seenTorrents = new Set(shared.flatMap((set) => set.torrents))
  return [...shared, ...sizedSets(input, torrents.filter((torrent) => !seenTorrents.has(torrent)))]
}

/** One copy of the files going: the earliest and latest it can, and the row that says so. */
interface Going {
  readonly row: { readonly deletion: string } | { readonly torrent: string }
  readonly earliest: number
  readonly latest: number
}

/** When a torrent's files go with its cleanup: never (Infinity) when they stay, or when Quai can't bound it. */
export const filesGoAt = (cleanup: TorrentInput["cleanup"]): number =>
  cleanup === undefined || !cleanup.freesFiles || cleanup.at === undefined || cleanup.timing === "from"
    ? Infinity
    : cleanup.at

/** A torrent as one copy of its files going. */
export const torrentGoing = (torrent: TorrentInput): Going => {
  const latest = filesGoAt(torrent.cleanup)
  return {
    row: { torrent: torrent.hash.toLowerCase() },
    earliest: latest === Infinity || torrent.cleanup?.timing === "at" ? latest : -Infinity,
    latest
  }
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
  // one row named the same whatever order the client lists the torrents in.
  const lastCopy = copies.reduce((latest, copy) => goesAfter(copy, latest) ? copy : latest)
  if (copies.length === 1) return lastCopy
  return copies.every((copy) => copy === lastCopy || copy.latest <= lastCopy.earliest) ? lastCopy : undefined
}

/**
 * Shares within which a torrent's size is a release's: a cross-seed holds the very same bytes, but
 * some indexers round the size they list.
 */
const sameReleaseShare = 0.001

/** The words of a title or a release name, lowercase, without accents. */
const tokensOf = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== "")

/** A release or torrent name as both spell it: a single-file torrent adds the file's extension. */
const releaseNameOf = (name: string) => tokensOf(name.replace(/\.(mkv|mp4|m4v|avi|ts)$/i, "")).join(".")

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
    const titleReleases = byTitle.get(title)
    if (titleReleases === undefined) byTitle.set(title, [release])
    else titleReleases.push(release)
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
    const firstDeletion = first.get(deletion.key)
    if (firstDeletion === undefined || deletion.at < firstDeletion.deletion.at) {
      first.set(deletion.key, { deletion, index })
    }
  })
  return (key: TitleKey): DeletionInput | undefined =>
    coveringKeys(key)
      .flatMap((covering) => first.get(covering) ?? [])
      .sort((left, right) => left.deletion.at - right.deletion.at || left.index - right.index)[0]?.deletion
}

/** Whether a set placed in the library, or that may be, may share files with `key`, one covering the other: indexed once, then looked up. */
const placedOverlap = (sets: ReadonlyArray<FileSet>) => {
  const placed = new Set<TitleKey>()
  const titles = new Set<TitleKey>()
  for (const key of sets.flatMap((set) => set.key === undefined ? set.maybe ?? [] : set.key ?? [])) {
    placed.add(key)
    titles.add(titleOf(key))
  }
  // A set of the title or of its series covers it; a whole title covers the sets of its seasons.
  return (key: TitleKey) => placed.has(key) || placed.has(titleOf(key)) || (key === titleOf(key) && titles.has(key))
}

/** Whether the library's copy of a set's files is a hardlink; undefined when Quai can't be sure. */
const hardlinkedIn = (input: Pick<SpaceBackInput, "hardlinks">, set: FileSet): boolean | undefined => {
  if (set.key === null) return false
  // A copy the disk shows is a hardlink, whatever the setting says of the imports to come.
  if (set.elsewhere === true) return true
  // Not surely which title's: enough when every title it may be is imported the same way.
  const titles = set.key === undefined ? set.maybe ?? [] : [set.key]
  const ways = new Set(titles.map((title) => input.hardlinks[kindOf(title)]))
  return ways.size === 1 ? [...ways][0] : undefined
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
  const hardlinked = hardlinkedIn(input, set)
  if (hardlinked === undefined) return undefined
  const torrents = set.torrents.map(torrentGoing)
  if (!hardlinked || set.key === null) return torrents
  if (set.key === undefined) return undefined
  const deletion = firstDeletionOf(set.key)
  if (deletion !== undefined) {
    return [...torrents, { row: { deletion: deletion.id }, earliest: deletion.at, latest: deletion.at }]
  }
  // The copy the disk shows stays with no deletion to take it, even if the library lost the title.
  return set.elsewhere === true || input.inLibrary(set.key) ? undefined : torrents
}

/** Who holds a title's files, as far as the torrents tell. */
interface Holds {
  /** A set placed on the title's files, or on those of one covering it; or that may be. */
  readonly placed: (key: TitleKey) => boolean
  /** A set the disk shows linked to them, whatever the import setting says now. */
  readonly linked: (key: TitleKey) => boolean
  /** A torrent Quai couldn't place may hold them (`mayHold`). */
  readonly might: (deletion: DeletionInput) => boolean
}

const holdsOf = (sets: ReadonlyArray<FileSet>, releases: ReadonlyArray<ReleaseInput>): Holds => ({
  placed: placedOverlap(sets),
  linked: placedOverlap(sets.filter((set) => set.elsewhere === true)),
  // One known to be some title's, if not surely which, is told by those titles: its name says no more.
  might: mayHold(sets.filter((set) => set.key === undefined && (set.maybe ?? []).length === 0), releases)
})

/**
 * The space a deletion gives back by itself, when no set's last copy accounted for it: files
 * imported without hardlinks go by themselves (unless the disk shows torrents linked to them);
 * hardlinked files only when no torrent holds them, or might.
 */
const deletionAlone = (input: SpaceBackInput, deletion: DeletionInput, holds: Holds): number | undefined => {
  const key = deletion.key
  if (key === undefined || deletion.sizeBytes === undefined) return undefined
  if (input.hardlinks[kindOf(key)] === false && !holds.linked(key)) return deletion.sizeBytes
  return holds.placed(key) || holds.might(deletion) ? undefined : deletion.sizeBytes
}

/** The deletion among a set's copies that isn't surely the last of them to go: its torrents outlive it, or may. */
const outlivedDeletion = (copies: ReadonlyArray<Going> | undefined, lastCopy: Going | undefined) => {
  const row = copies?.flatMap((copy) => "deletion" in copy.row ? [copy.row] : [])[0]
  return row === undefined || lastCopy?.row === row ? undefined : row.deletion
}

/**
 * Each set's space, on the row of the copy that surely goes last, and the torrents of the sets a
 * deletion doesn't surely outlast.
 */
const lastCopies = (input: SpaceBackInput, sets: ReadonlyArray<FileSet>) => {
  const deletions = new Map<string, number>()
  const torrents = new Map<string, number>()
  const heldBy = new Map<string, ReadonlyArray<string>>()
  const firstDeletionOf = firstDeletions(input.deletions)
  for (const set of sets) {
    const copies = copiesOf(input, set, firstDeletionOf)
    const lastCopy = copies === undefined ? undefined : surelyLast(copies)
    const outlived = outlivedDeletion(copies, lastCopy)
    if (outlived !== undefined) {
      heldBy.set(outlived, [
        ...(heldBy.get(outlived) ?? []),
        ...set.torrents.map((member) => member.hash.toLowerCase())
      ])
    }
    if (lastCopy === undefined) continue
    const size = Math.max(...set.torrents.map((member) => member.size))
    if ("deletion" in lastCopy.row) add(deletions, lastCopy.row.deletion, size)
    else add(torrents, lastCopy.row.torrent, size)
  }
  return { deletions, torrents, held: heldBy }
}

/** The torrents of the sets tied to another title than the one grabbed, without those that give space back. */
const disprovedOf = (input: SpaceBackInput, sets: ReadonlyArray<FileSet>, torrents: ReadonlyMap<string, number>) =>
  new Set(sets.flatMap((set) => {
    const hashes = set.torrents.map((member) => member.hash.toLowerCase())
    return typeof set.key === "string" && hashes.some((hash) => input.retied?.has(hash))
      ? hashes.filter((hash) => !torrents.has(hash))
      : []
  }))

/**
 * The space each planned deletion and seed cleanup gives back, only when sure: on the row of the
 * copy that surely goes last, the size of the files. Files imported without hardlinks are each
 * their own space. A torrent Quai can't place that may hold a title's files (`mayHold`) keeps its
 * hardlinked deletion from freeing anything by itself.
 */
export const spaceBack = (input: SpaceBackInput): SpaceBack => {
  if (input.torrents === undefined) {
    return { deletions: new Map(), torrents: new Map(), held: new Map(), disproved: new Set() }
  }
  const sets = fileSets(input, input.torrents)
  const { deletions, held, torrents } = lastCopies(input, sets)
  const holds = holdsOf(sets, input.releases)
  for (const deletion of input.deletions) {
    if (deletions.has(deletion.id)) continue
    const bytes = deletionAlone(input, deletion, holds)
    if (bytes !== undefined) deletions.set(deletion.id, bytes)
  }
  return { deletions, torrents, held, disproved: disprovedOf(input, sets, torrents) }
}

/** A finished torrent as its download client last listed it: what a seed cleanup carried out is decided on. */
export interface SeenSeed {
  readonly size: number
  /** The space back Upcoming was last sure its seed cleanup gives; undefined when it never was. */
  readonly frees: number | undefined
  /** In its download client at the last read. */
  readonly present: boolean
  /**
   * The most download clients (instances, GLOSSARY) that had it at once since it is listed, when several
   * did: a look between its cleanup out of one and the event saying so must not take it for gone.
   */
  readonly clients?: number
  /**
   * The torrents sharing its files, itself among them, by lowercase hash, as Quai Home's disk last
   * showed them (GLOSSARY: copies); absent when the disk didn't show its files.
   */
  readonly shares?: ReadonlyArray<string>
  /** With `shares`: no copy but those torrents' held the files then. */
  readonly alone?: boolean
}

/** A torrent the download cleaner took out of its client. */
export interface CleanedSeed {
  readonly hash: string
  /**
   * The download cleaner found no hardlink holding its files (its unlinked category) and took them
   * with it: they were the torrents' alone.
   */
  readonly alone: boolean
}

/**
 * The torrents cleaned (lowercase hashes) that surely no download client has any more: in none at the
 * last read, or cleaned as many times as clients had it at once (`SeenSeed.clients`).
 */
const goneFrom = (
  cleaned: ReadonlyArray<CleanedSeed>,
  seenSeeds: ReadonlyMap<string, SeenSeed>
): ReadonlySet<string> => {
  const times = new Map<string, number>()
  for (const { hash } of cleaned) times.set(hash.toLowerCase(), (times.get(hash.toLowerCase()) ?? 0) + 1)
  return new Set([...times].flatMap(([hash, count]) => {
    const seed = seenSeeds.get(hash)
    return seed?.present === false || count >= (seed?.clients ?? 1) ? [hash] : []
  }))
}

/** The torrents cleaned together that held the same files, what they weigh, and whether another torrent still holds them. */
interface CleanedSet {
  readonly hashes: Array<string>
  size: number
  held: boolean
}

/**
 * The torrents cleaned, by the files they held: those the disk showed sharing files, else those of
 * one size, to the byte. A set is still held while another torrent on its files (the disk's, or of
 * that size) is in its client. Never listed: left out.
 */
const cleanedSets = (goneHashes: ReadonlySet<string>, seenSeeds: ReadonlyMap<string, SeenSeed>) => {
  const stays = (hash: string) => seenSeeds.get(hash)?.present === true && !goneHashes.has(hash)
  const sizesHeld = new Set([...seenSeeds].flatMap(([hash, seed]) => stays(hash) ? [seed.size] : []))
  const sets = new Map<string, CleanedSet>()
  for (const hash of goneHashes) {
    const seed = seenSeeds.get(hash)
    if (seed === undefined || seed.size <= 0) continue
    const shares = seed.shares
    const key = shares === undefined ? `size ${seed.size}` : `files ${[...shares].sort()[0]}`
    const set = sets.get(key) ??
      { hashes: [], size: 0, held: shares === undefined ? sizesHeld.has(seed.size) : shares.some(stays) }
    set.hashes.push(hash)
    set.size = Math.max(set.size, seed.size)
    sets.set(key, set)
  }
  return [...sets.values()]
}

/**
 * The space the seed cleanups just carried out gave back, by lowercase hash, only when sure. The
 * torrents cleaned together that held the same files (as the disk showed them, else of one size to
 * the byte) give their space back once: on the one Upcoming said goes last, else on the first when
 * their files were theirs alone, as the download cleaner found or as the disk last showed. None for
 * a torrent never listed (its size isn't known), nor while another torrent holding the same files
 * is still in its client.
 */
export const cleanedSpaceBack = (
  cleaned: ReadonlyArray<CleanedSeed>,
  seenSeeds: ReadonlyMap<string, SeenSeed>
): ReadonlyMap<string, number> => {
  const bytesBack = new Map<string, number>()
  const foundAlone = new Map(cleaned.map((seed) => [seed.hash.toLowerCase(), seed.alone]))
  const alone = (hash: string) => foundAlone.get(hash) === true || seenSeeds.get(hash)?.alone === true
  for (const set of cleanedSets(goneFrom(cleaned, seenSeeds), seenSeeds)) {
    if (set.held) continue
    // One row for the set, however many of its torrents Upcoming once said go last (the last copy
    // may move between two working outs, and what it was sure of is kept).
    const plannedHash = set.hashes.find((hash) => (seenSeeds.get(hash)?.frees ?? 0) > 0)
    if (plannedHash !== undefined) bytesBack.set(plannedHash, seenSeeds.get(plannedHash)!.frees!)
    else if (set.hashes.every(alone)) bytesBack.set(set.hashes[0]!, set.size)
  }
  return bytesBack
}

/**
 * Why a torrent just cleaned gave no space back, when the disk last showed it (by lowercase hash):
 * the torrents sharing its files still in their client, else a copy that was no torrent's, unless
 * the download cleaner found none as it cleaned. Nothing for one the disk didn't show.
 */
export const cleanedCopiesLeft = (
  cleaned: ReadonlyArray<CleanedSeed>,
  seenSeeds: ReadonlyMap<string, SeenSeed>
): ReadonlyMap<string, { readonly torrents: number } | { readonly elsewhere: true }> => {
  const copiesLeft = new Map<string, { readonly torrents: number } | { readonly elsewhere: true }>()
  const goneHashes = goneFrom(cleaned, seenSeeds)
  for (const seed of cleaned) {
    const hash = seed.hash.toLowerCase()
    const lastSeen = seenSeeds.get(hash)
    if (lastSeen?.shares === undefined) continue
    const seeding = lastSeen.shares.filter((other) =>
      seenSeeds.get(other)?.present === true && !goneHashes.has(other)
    ).length
    if (seeding > 0) copiesLeft.set(hash, { torrents: seeding })
    else if (lastSeen.alone === false && !seed.alone) copiesLeft.set(hash, { elsewhere: true })
  }
  return copiesLeft
}
