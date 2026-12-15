/**
 * Seeding only (GLOSSARY): finished torrents whose files no title holds any more, so they only
 * seed, and their room comes back once they go. Told by the disk, not by names nor sizes: Radarr
 * and Sonarr import a download as a hardlink, one more link to the very file the torrent seeds. A
 * file whose every link is a torrent's (the one grabbed, and its cross-seeds) is no title's. Pure:
 * the caller reads the download client, the queues and the disk; this decides. Unsure, nothing is listed.
 */
import type { SeedingOnlyTitle } from "@quai/api"
import type { DiskFile } from "../home/HomeLink.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"

/** A torrent's file on the disk; undefined when Quai Home can't see it. */
export type SeededFile = DiskFile | undefined

export interface SeedingOnlyInput {
  /** Every finished torrent. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  /** Each torrent's files on the disk, by lowercase hash; a torrent missing: its files weren't read. */
  readonly files: ReadonlyMap<string, ReadonlyArray<SeededFile>>
  /** The downloads still in Radarr's or Sonarr's queue, by lowercase hash: an import may wait on them. */
  readonly queued: ReadonlySet<string>
  /** Epoch milliseconds. */
  readonly now: number
}

/**
 * A torrent finished this recently isn't listed: Radarr or Sonarr may not have imported it yet, its
 * file still without the library's link.
 */
export const importWindowMs = 24 * 3600_000

/** What a release is of, by its name: a series' season or episode, else a movie when it names a year. */
export const releaseKindOf = (name: string): "movie" | "series" | undefined => {
  if (/(?:^|[^a-z0-9])(?:s\d{1,2}(?:e\d{1,3})*|season|saison)(?=[^a-z0-9]|$)/i.test(name)) return "series"
  return /(?:^|[^0-9])(?:19|20)\d\d(?=[^0-9]|$)/.test(name) ? "movie" : undefined
}

type Torrents = ReadonlyArray<FinishedTorrent>
const hashOf = (torrent: FinishedTorrent) => torrent.hash.toLowerCase()

/** The torrents whose every file Quai Home sees, with those files. One it can't see is never listed. */
const seenTorrents = (input: SeedingOnlyInput) =>
  input.torrents.flatMap((torrent) => {
    const files = input.files.get(hashOf(torrent))
    if (files === undefined || files.length === 0 || files.some((file) => file === undefined)) return []
    return [{ torrent, files: files as ReadonlyArray<DiskFile> }]
  })

type Seen = ReturnType<typeof seenTorrents>[number]

/**
 * Whether a file is the torrents' alone: each of its links is a path a torrent has for it. Two
 * torrents on the same path (a cross-seed seeding the very files) are one link.
 */
const onlySeeded = (seen: ReadonlyArray<Seen>) => {
  const paths = new Map<string, Set<string>>()
  for (const { files } of seen) {
    for (const file of files) {
      const known = paths.get(file.id)
      if (known === undefined) paths.set(file.id, new Set([file.realPath]))
      else known.add(file.realPath)
    }
  }
  return (file: DiskFile) => file.links <= (paths.get(file.id)?.size ?? 0)
}

/** The torrents grouped by the files they share: one grabbed, and its cross-seeds linked to its files. */
const crossSeeded = (seen: ReadonlyArray<Seen>): ReadonlyArray<ReadonlyArray<Seen>> => {
  const groupOf = new Map<string, Array<Seen>>()
  const groups = new Set<Array<Seen>>()
  for (const member of seen) {
    // Every group this torrent shares a file with becomes one, with it.
    const joined = new Set(member.files.flatMap((file) => {
      const group = groupOf.get(file.id)
      return group === undefined ? [] : [group]
    }))
    const group = [member, ...[...joined].flat()]
    for (const old of joined) groups.delete(old)
    groups.add(group)
    for (const { files } of group) for (const file of files) groupOf.set(file.id, group)
  }
  // In the order the client lists them, whatever order they joined in.
  const order = new Map(seen.map((member, index) => [member, index]))
  return [...groups].map((group) => group.sort((left, right) => order.get(left)! - order.get(right)!))
}

/** Finished more than `importWindowMs` ago, every one of them: Radarr or Sonarr had their time to import. */
const settled = (torrents: Torrents, now: number) => {
  const finished = Math.max(...torrents.map((torrent) => torrent.completion_on ?? 0)) * 1000
  return finished <= 0 || now - finished >= importWindowMs
}

/**
 * "About Time (2013)", "Severance · Season 1", "Tracker (2024) · S04E03": what a release is of, from
 * its name; the name itself when it doesn't say.
 */
export const shownTitle = (release: string): string => {
  const name = release.replace(/\.(mkv|mp4|m4v|avi|ts)$/i, "").replace(/[._]+/g, " ").trim()
  const season = /(?:^|\s)s(\d{1,2})((?:e\d{1,3})*)(?=\s|$)/i.exec(name)
  // Not its first word: a title may be a year ("1917.2019.1080p").
  const year = [...name.matchAll(/(?:^|[\s(])((?:19|20)\d\d)(?=[\s)]|$)/g)].find((match) => match.index > 0) ?? null
  const end = Math.min(season?.index ?? Infinity, year?.index ?? Infinity)
  const head = Number.isFinite(end) ? name.slice(0, end).replace(/[\s(-]+$/, "").trim() : ""
  if (head === "") return release
  const titled = year !== null && year.index === end ? `${head} (${year[1]})` : head
  if (season === null) return titled
  const episodes = season[2]!.toUpperCase()
  return episodes === ""
    ? `${titled} · Season ${Number(season[1])}`
    : `${titled} · S${season[1]!.padStart(2, "0")}${episodes}`
}

/**
 * What a title's poster is looked up by: a movie or a series (by its release's name), the name it is
 * shown by without its season or year, and the year when it says one. Undefined when its release
 * says neither.
 */
export const posterLookup = (
  item: Pick<SeedingOnlyTitle, "title" | "torrents">
): { readonly kind: "movie" | "series"; readonly term: string; readonly year: number | undefined } | undefined => {
  const kind = item.torrents.map((torrent) => releaseKindOf(torrent.name)).find((found) => found !== undefined)
  if (kind === undefined) return undefined
  const head = item.title.split(" · ")[0]!
  const year = /\s\(((?:19|20)\d\d)\)$/.exec(head)
  const term = year === null ? head : head.slice(0, year.index)
  return term === "" ? undefined : { kind, term, year: year === null ? undefined : Number(year[1]) }
}

/** "c411.org" from its announce URL (its passkey left out); undefined when none works. */
export const trackerHost = (announce: string | undefined): string | undefined => {
  if (announce === undefined || announce === "") return undefined
  try {
    const host = new URL(announce).hostname
    return host === "" ? undefined : host
  } catch {
    return undefined
  }
}

/** The set's id: its smallest hash, lowercase, whatever order the client lists them in. */
const idOf = (torrents: Torrents) => torrents.map(hashOf).sort()[0]!

/** A seeding-only title as the app lists it: named after the release that says what it is. */
const itemOf = (torrents: Torrents): SeedingOnlyTitle => ({
  id: idOf(torrents),
  // The name that says what it is of: "Love.Hard.2021…" rather than its cross-seed's "Love Hard.mkv".
  title: shownTitle((torrents.find((torrent) => releaseKindOf(torrent.name) !== undefined) ?? torrents[0]!).name),
  sizeBytes: Math.max(...torrents.map((torrent) => torrent.size)),
  why: "notInLibrary",
  torrents: torrents.map((torrent) => {
    const tracker = trackerHost(torrent.tracker)
    return {
      hash: hashOf(torrent),
      name: torrent.name,
      ...(torrent.category === undefined || torrent.category === "" ? {} : { category: torrent.category }),
      ratio: torrent.ratio,
      ...(tracker === undefined ? {} : { tracker }),
      seedingSeconds: torrent.seeding_time
    }
  })
})

/**
 * The seeding-only titles, largest first: each set of torrents sharing files whose every file is
 * theirs alone, none still in a queue, all finished a day ago or more.
 */
export const seedingOnly = (input: SeedingOnlyInput): ReadonlyArray<SeedingOnlyTitle> => {
  const seen = seenTorrents(input)
  const theirsAlone = onlySeeded(seen)
  return crossSeeded(seen).flatMap((group) => {
    const torrents = group.map((member) => member.torrent)
    if (torrents.some((torrent) => input.queued.has(hashOf(torrent)))) return []
    if (!settled(torrents, input.now)) return []
    if (!group.every((member) => member.files.every(theirsAlone))) return []
    return [itemOf(torrents)]
  }).sort((left, right) => right.sizeBytes - left.sizeBytes || left.id.localeCompare(right.id))
}
