/**
 * Seeding only (GLOSSARY): finished torrents whose files no title in Radarr or Sonarr holds any
 * more, so they only seed, and their room comes back once they go. Free up space lists them. Pure:
 * the caller reads the services, this decides. Only what Quai is sure of is listed: a torrent it
 * can't tie to a title, or whose title may still be in the library, isn't.
 */
import type { SeedingOnlyReason, SeedingOnlyTitle } from "@quai/api"
import type { FinishedTorrent } from "../integrations/qbittorrent.ts"
import type { RadarrMovie } from "../integrations/radarr.ts"
import type { SonarrSeries } from "../integrations/sonarr.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { fileSets, type ReleaseInput, releaseNameOf, type TitleKey, tokensOf } from "../upcoming/SpaceBack.ts"

export interface SeedingOnlyInput {
  /** Every finished torrent. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  /** The title each download was grabbed for, by lowercase hash. */
  readonly grabs: ReadonlyMap<string, TitleKey>
  /** The releases grabbed, with their titles: what a cross-seed under another hash is matched to. */
  readonly releases: ReadonlyArray<ReleaseInput>
  /** Whether the title's files may still be in the library (true when Quai can't tell). */
  readonly inLibrary: (key: TitleKey) => boolean
  /** Radarr's movies; undefined when not read: no movie can then be judged. */
  readonly movies: ReadonlyArray<RadarrMovie> | undefined
  /** Sonarr's series; undefined when not read: no series can then be judged. */
  readonly series: ReadonlyArray<SonarrSeries> | undefined
  /** The bytes of their largest file, by torrent size, for the torrents whose files were read (`filesToRead`). */
  readonly largestFiles: ReadonlyMap<number, number>
  /** Cleanuparr's category for torrents no hardlink holds. */
  readonly unlinkedCategory: string | undefined
  /** Epoch milliseconds. */
  readonly now: number
}

/**
 * A torrent finished this recently isn't listed: Radarr or Sonarr may not have imported it yet, its
 * title still without a file, nor Cleanuparr looked at its hardlinks.
 */
export const importWindowMs = 24 * 3600_000

/** What a release is of, by its name: a series' season or episode, else a movie when it names a year. */
export const releaseKindOf = (name: string): "movie" | "series" | undefined => {
  if (/(?:^|[^a-z0-9])(?:s\d{1,2}(?:e\d{1,3})*|season|saison)(?=[^a-z0-9]|$)/i.test(name)) return "series"
  return /(?:^|[^0-9])(?:19|20)\d\d(?=[^0-9]|$)/.test(name) ? "movie" : undefined
}

/** Words a release may leave out of a title. */
const minorWords = new Set([
  "the",
  "a",
  "an",
  "of",
  "and",
  "le",
  "la",
  "les",
  "l",
  "un",
  "une",
  "des",
  "de",
  "du",
  "et"
])

/**
 * A title's words a release names it by: without a trailing "(US)" or "(2024)", nor its minor
 * words, unless that's all it has. Empty when the title has no latin letters or digits.
 */
const namingWords = (title: string): ReadonlyArray<string> => {
  const tokens = tokensOf(title.replace(/\s*\([^)]*\)\s*$/, ""))
  const telling = tokens.filter((word) => !minorWords.has(word))
  return telling.length > 0 ? telling : tokens
}

/** Apostrophes, typed or typographic: a release spells "Don't" "Dont", "L'Odyssée" "L.Odyssee" or "LOdyssee". */
const apostrophes = /['\u2019\u02bc]/g

/** The library's titles, each as the words a release may name it by: its apostrophes split or dropped. */
const libraryNames = (input: Pick<SeedingOnlyInput, "movies" | "series">) =>
  [
    ...(input.movies ?? []).flatMap((movie) => [movie.title, movie.originalTitle ?? ""]),
    ...(input.series ?? []).map((show) => show.title)
  ].flatMap((title) => [title, title.replace(apostrophes, "")]).map(namingWords).filter((words) => words.length > 0)

/** The movie files' names (as releases) and sizes: a torrent holding one is the library's. */
const movieFiles = (movies: ReadonlyArray<RadarrMovie>) => {
  const names = new Set<string>()
  const sizes = new Set<number>()
  for (const movie of movies) {
    const file = movie.movieFile
    if (file?.relativePath !== undefined) names.add(releaseNameOf(file.relativePath.split("/").at(-1)!))
    if (file?.size !== undefined && file.size > 0) sizes.add(file.size)
  }
  return { names, sizes }
}

type Torrents = ReadonlyArray<FinishedTorrent>

/**
 * Whether a title is surely out of the library: listed without a file, and not monitored. One
 * Radarr or Sonarr still monitors will download or import it again.
 */
const goneFrom = (input: SeedingOnlyInput) => (key: TitleKey): boolean => {
  if (input.inLibrary(key)) return false
  const parsed = LibraryId.parse(key)
  const listed = parsed?.kind === "movie"
    ? input.movies?.find((movie) => movie.id === parsed.id)
    : input.series?.find((show) => show.id === parsed?.id)
  return listed?.monitored === false
}

/**
 * Why a set of torrents holding the same files only seeds, or undefined when Quai can't be sure:
 * Cleanuparr found them unlinked; their title (grabbed, or a release grabbed under one of their
 * names) is in the library without a file, no longer monitored; or, tied to no title, they are a
 * movie or series release that no title of the library may be (no title named in any of their
 * names, no movie file of one of their names or of their size).
 */
const reasonOf = (
  input: SeedingOnlyInput,
  set: { readonly torrents: Torrents; readonly key: TitleKey | null | undefined },
  library: { readonly names: ReadonlyArray<ReadonlyArray<string>>; readonly files: ReturnType<typeof movieFiles> }
): SeedingOnlyReason | undefined => {
  if (set.key === null) return "unlinked"
  const gone = goneFrom(input)
  if (set.key !== undefined) return gone(set.key) ? "noFile" : undefined
  // Grabbed for more than one title: Quai can't place it.
  if (set.torrents.some((torrent) => input.grabs.has(torrent.hash.toLowerCase()))) return undefined
  // A cross-seed may be named otherwise ("Love Hard.mkv"): each of their names is weighed.
  const names = set.torrents.map((torrent) => torrent.name)
  const releases = new Set(names.map(releaseNameOf))
  const grabbed = input.releases.filter((candidate) => releases.has(releaseNameOf(candidate.name)))
  if (grabbed.length > 0) return grabbed.every((candidate) => gone(candidate.key)) ? "noFile" : undefined
  const kinds = new Set(names.flatMap((name) => releaseKindOf(name) ?? []))
  // Not a movie or series release, both, or the service that would hold it wasn't read.
  const kind = kinds.size === 1 ? [...kinds][0] : undefined
  if (kind === undefined || (kind === "movie" ? input.movies : input.series) === undefined) return undefined
  const sizes = set.torrents.flatMap((torrent) => {
    const largest = input.largestFiles.get(torrent.size)
    return largest === undefined ? [torrent.size] : [torrent.size, largest]
  })
  if (
    [...releases].some((release) => library.files.names.has(release)) ||
    sizes.some((size) => library.files.sizes.has(size))
  ) {
    return undefined
  }
  const named = names.some((name) => {
    const words = new Set(tokensOf(name))
    return library.names.some((title) => title.every((word) => words.has(word)))
  })
  return named ? undefined : "notInLibrary"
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

/** The set's id: its smallest hash, lowercase, whatever order qBittorrent lists them in. */
const idOf = (torrents: Torrents) => torrents.map((torrent) => torrent.hash.toLowerCase()).sort()[0]!

/** The seeding-only titles, largest first; one item per set of torrents holding the same files. */
export const seedingOnly = (
  input: SeedingOnlyInput
): ReadonlyArray<SeedingOnlyTitle> => {
  const byHash = new Map(input.torrents.map((torrent) => [torrent.hash.toLowerCase(), torrent]))
  const sets = fileSets(
    input,
    input.torrents.map((torrent) => ({
      hash: torrent.hash,
      name: torrent.name,
      size: torrent.size,
      category: torrent.category,
      cleanup: undefined,
      largestFile: input.largestFiles.get(torrent.size)
    }))
  )
  const library = { names: libraryNames(input), files: movieFiles(input.movies ?? []) }
  return sets.flatMap((set) => {
    const torrents = set.torrents.map((member) => byHash.get(member.hash.toLowerCase())!)
    const finished = Math.max(...torrents.map((torrent) => torrent.completion_on ?? 0)) * 1000
    if (finished > 0 && input.now - finished < importWindowMs) return []
    const why = reasonOf(input, { torrents, key: set.key }, library)
    if (why === undefined) return []
    const item: SeedingOnlyTitle = {
      id: idOf(torrents),
      // The name that says what it is of: "Love.Hard.2021…" rather than its cross-seed's "Love Hard.mkv".
      title: shownTitle((torrents.find((torrent) => releaseKindOf(torrent.name) !== undefined) ?? torrents[0]!).name),
      sizeBytes: Math.max(...torrents.map((torrent) => torrent.size)),
      why,
      torrents: torrents.map((torrent) => {
        const tracker = trackerHost(torrent.tracker)
        return {
          hash: torrent.hash.toLowerCase(),
          name: torrent.name,
          ...(torrent.category === undefined || torrent.category === "" ? {} : { category: torrent.category }),
          ratio: torrent.ratio,
          ...(tracker === undefined ? {} : { tracker })
        }
      })
    }
    return [item]
  }).sort((left, right) => right.sizeBytes - left.sizeBytes || left.id.localeCompare(right.id))
}
