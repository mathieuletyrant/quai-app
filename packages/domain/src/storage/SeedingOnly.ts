/**
 * Seeding only (GLOSSARY): finished torrents whose files no title holds any more, so they only
 * seed, and their room comes back once they go. Told by the disk's copies (`Copies.ts`), not by
 * names nor sizes: a file whose every copy is a torrent's (the one grabbed, and its cross-seeds) is
 * no title's. Pure: the caller reads the download client, the queues and the disk; this decides.
 * Unsure, nothing is listed.
 */
import { say, type SeedingOnlyTitle, type SeedingTorrent } from "@quai/api"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import { type Copies, onlyTorrents } from "./Copies.ts"

export interface SeedingOnlyInput {
  /** The finished torrents on the disk, one entry per set sharing files. */
  readonly copies: ReadonlyArray<Copies>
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
    ? `${titled} · ${say({ en: `Season ${Number(season[1])}`, fr: `Saison ${Number(season[1])}` })}`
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

/** A finished torrent as the app shows it. */
export const seedingTorrent = (torrent: FinishedTorrent): SeedingTorrent => {
  const tracker = trackerHost(torrent.tracker)
  return {
    hash: hashOf(torrent),
    name: torrent.name,
    ...(torrent.category === undefined || torrent.category === "" ? {} : { category: torrent.category }),
    ratio: torrent.ratio,
    ...(tracker === undefined ? {} : { tracker }),
    seedingSeconds: torrent.seeding_time
  }
}

/** A seeding-only title as the app lists it: named after the release that says what it is. */
const itemOf = (torrents: Torrents): SeedingOnlyTitle => ({
  id: idOf(torrents),
  // The name that says what it is of: "Love.Hard.2021…" rather than its cross-seed's "Love Hard.mkv".
  title: shownTitle((torrents.find((torrent) => releaseKindOf(torrent.name) !== undefined) ?? torrents[0]!).name),
  sizeBytes: Math.max(...torrents.map((torrent) => torrent.size)),
  why: "notInLibrary",
  torrents: torrents.map(seedingTorrent)
})

/**
 * The seeding-only titles, largest first: each set of torrents sharing files whose every file is
 * theirs alone, none still in a queue, all finished a day ago or more.
 */
export const seedingOnly = (input: SeedingOnlyInput): ReadonlyArray<SeedingOnlyTitle> =>
  input.copies.flatMap((set) => {
    if (set.torrents.some((torrent) => input.queued.has(hashOf(torrent)))) return []
    if (!settled(set.torrents, input.now)) return []
    if (!onlyTorrents(set)) return []
    return [itemOf(set.torrents)]
  }).sort((left, right) => right.sizeBytes - left.sizeBytes || left.id.localeCompare(right.id))
