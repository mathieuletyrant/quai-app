import { inLanguage, type UpcomingItem } from "@quai/api"
import type { Detected } from "../fixes/Detected.ts"
import { dayOf, instantOf } from "../home/Day.ts"
import type { SeedCleanup } from "../integrations/DownloadCleaner.ts"
import type { DayRelease } from "../releases/ReleaseDays.ts"

/**
 * Upcoming's rows (packages/api `Upcoming.ts`), made from what the services plan. Pure: each
 * function takes what was read, the service puts the rows together.
 */

// Releases: the monitored episodes and movies without a file, by day.

/** "S01E07" and "S01E08" → "S01E07–E08"; another season: "S01E10–S02E01". */
export const episodeRange = (codes: ReadonlyArray<string>): string | undefined => {
  if (codes.length === 0) return undefined
  const sorted = [...codes].sort()
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!
  if (first === last) return first
  return first.slice(0, 3) === last.slice(0, 3) ? `${first}–${last.slice(3)}` : `${first}–${last}`
}

/** The titles out on some days: a series' episodes of one day together, a movie alone. */
export const releaseRows = (
  dated: ReadonlyArray<{ readonly release: DayRelease; readonly day: string }>
): ReadonlyArray<{
  readonly day: string
  readonly first: DayRelease
  /** The episodes, as one: "S01E07", "S01E07–E08". */
  readonly episode?: string
}> => {
  const rows = new Map<string, { readonly day: string; readonly releases: [DayRelease, ...Array<DayRelease>] }>()
  for (const { release, day } of dated) {
    const key = release.kind === "episode" ? `${release.libraryId}@${day}` : release.id
    const row = rows.get(key)
    if (row === undefined) rows.set(key, { day, releases: [release] })
    else row.releases.push(release)
  }
  return [...rows.values()].map(({ day, releases }) => {
    const episode = episodeRange(releases.flatMap((release) => release.episode === undefined ? [] : [release.episode]))
    return { day, first: releases[0], ...(episode === undefined ? {} : { episode }) }
  })
}

/**
 * The releases still to come, as Upcoming rows: a title without its file, an episode at its air
 * time (a series' episodes of one day are one row, at the first one's time), a movie on its day.
 */
export const releaseItems = (
  dated: ReadonlyArray<{ readonly release: DayRelease; readonly day: string }>,
  zone: string
): ReadonlyArray<UpcomingItem> =>
  releaseRows(dated.filter(({ release }) => release.status !== "available")).map((
    { day, episode, first }
  ): UpcomingItem => ({
    id: `release-${first.id.replace(":", "-")}`,
    kind: "releaseDay",
    service: first.kind === "episode" ? "sonarr" : "radarr",
    title: first.title,
    ...(episode === undefined ? {} : { episode }),
    ...(first.posterUrl === undefined ? {} : { posterUrl: first.posterUrl }),
    libraryId: first.libraryId,
    at: first.airsAt ?? instantOf(day, "00:00", zone) / 1000,
    timed: first.airsAt !== undefined,
    earliest: false
  }))

// What goes.

/**
 * When a planned deletion or a stuck removal shows, in epoch seconds: a date already past means the
 * service does it at its next run, so it shows now. Space back orders the same moments with it.
 */
export const dueAt = (atSeconds: number, now: number): number => Math.max(atSeconds, Math.floor(now / 1000))

/**
 * What a deletion's or a removal's row opens: its title's page, when found, and To fix while it
 * shows the fix (`listed`: on its list, or let go). Of a kind the home doesn't watch, or ignored
 * for now, it still happens, but To fix doesn't show it.
 */
const opens = (found: Detected, listed: ReadonlySet<string>) => {
  const libraryId = found.target.kind === "deletion" || found.target.kind === "removal"
    ? found.target.libraryId
    : undefined
  return {
    ...(libraryId === undefined ? {} : { libraryId }),
    ...(listed.has(found.fix.id) ? { fixId: found.fix.id } : {})
  }
}

/** The planned deletions; one whose date passed goes at its next run, shown now. */
export const plannedDeletionItems = (
  detected: ReadonlyArray<Detected>,
  now: number,
  frees: ReadonlyMap<string, number>,
  listed: ReadonlySet<string>
): ReadonlyArray<UpcomingItem> =>
  detected.flatMap((found): ReadonlyArray<UpcomingItem> => {
    if (found.fix.deletion === undefined || found.target.kind !== "deletion") return []
    const freesBytes = frees.get(found.fix.id)
    return [{
      id: found.fix.id,
      kind: "plannedDeletion",
      service: found.target.service,
      title: found.fix.title,
      ...(found.fix.posterUrl === undefined ? {} : { posterUrl: found.fix.posterUrl }),
      at: dueAt(found.fix.deletion.deletesAt, now),
      timed: found.fix.deletion.exact,
      earliest: !found.fix.deletion.exact,
      ...(freesBytes === undefined ? {} : { freesBytes }),
      ...opens(found, listed)
    }]
  })

/** Cleanuparr's stuck removals: at its next queue cleaning, if the download is still stuck then. */
export const stuckRemovalItems = (
  detected: ReadonlyArray<Detected>,
  now: number,
  listed: ReadonlySet<string>
): ReadonlyArray<UpcomingItem> =>
  detected.flatMap((found): ReadonlyArray<UpcomingItem> =>
    found.fix.removal === undefined ? [] : [{
      id: found.fix.id,
      kind: "stuckRemoval",
      service: "cleanuparr",
      title: found.fix.title,
      ...(found.fix.posterUrl === undefined ? {} : { posterUrl: found.fix.posterUrl }),
      // A run Cleanuparr was due for already: the next one, soon.
      at: dueAt(found.fix.removal.removesAt ?? 0, now),
      timed: found.fix.removal.removesAt !== undefined && found.fix.removal.removesAt * 1000 >= now,
      earliest: true,
      ...opens(found, listed)
    }]
  )

/** The Monday of the home's week a day is in ("2026-11-30" for "2026-12-03"). */
export const mondayOf = (day: string): string => {
  const [year, month, dayOfMonth] = day.split("-").map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth))
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

const torrents = (count: number) => count === 1 ? "1 torrent" : `${count} torrents`

/**
 * The download cleaner's seed cleanups, one row per week of the home (Monday to Sunday), those it
 * takes at once left out (nothing to plan). Torrents only a ratio takes have no date: one row, last.
 */
export const seedItems = (
  cleanups: ReadonlyArray<SeedCleanup>,
  zone: string,
  frees: ReadonlyMap<string, number>
): ReadonlyArray<UpcomingItem> => {
  // A torrent several clients have gives its space back once, with the last of its cleanups.
  const lastOf = new Map<string, SeedCleanup>()
  for (const cleanup of cleanups) {
    const hash = cleanup.torrent.hash.toLowerCase()
    if ((lastOf.get(hash)?.at ?? -Infinity) <= (cleanup.at ?? Infinity)) lastOf.set(hash, cleanup)
  }
  const freedBy = (cleanup: SeedCleanup) => {
    const hash = cleanup.torrent.hash.toLowerCase()
    return lastOf.get(hash) === cleanup ? frees.get(hash) ?? 0 : 0
  }
  const weeks = new Map<string, Array<SeedCleanup>>()
  for (const cleanup of cleanups) {
    if (cleanup.atOnce) continue
    const key = cleanup.at === undefined ? "ratio" : mondayOf(dayOf(cleanup.at, zone))
    const week = weeks.get(key)
    if (week === undefined) weeks.set(key, [cleanup])
    else week.push(cleanup)
  }
  return [...weeks].map(([week, members]): UpcomingItem => {
    const dates = members.flatMap((member) => member.at === undefined ? [] : [member.at])
    const freed = members.reduce((sum, member) => sum + freedBy(member), 0)
    return {
      id: `seed-${week}`,
      kind: "seedCleanup",
      service: "cleanuparr",
      title: torrents(members.length),
      ...(dates.length === 0
        ? {}
        : { at: Math.floor(Math.min(...dates) / 1000), until: Math.floor(Math.max(...dates) / 1000) }),
      timed: false,
      earliest: members.some((member) => member.timing === "from"),
      count: members.length,
      ...(freed > 0 ? { freesBytes: freed } : {})
    }
  })
}

/** By date, a movie (its day's midnight) before the episodes of its day; undated last. */
export const byDate = (left: UpcomingItem, right: UpcomingItem) =>
  (left.at ?? Infinity) - (right.at ?? Infinity) ||
  inLanguage(left.title, "en").localeCompare(inLanguage(right.title, "en"))
