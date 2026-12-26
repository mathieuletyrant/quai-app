import { type JournalEntry, journalMatches, type JournalQuery, type JournalSource, journalSourceNames } from "@quai/api"
import { tell, tellCount, tellDate } from "../../text.ts"
import type { IconName, Tone } from "../../ui"

/** What the Journal page shows: some sources (none is all), a level and up, a title, words. */
export interface JournalFilters {
  readonly sources: ReadonlyArray<JournalSource>
  readonly level: "info" | "warn" | "error"
  readonly subject: { readonly key: string; readonly title: string } | null
  readonly search: string
}

export const noFilters: JournalFilters = { sources: [], level: "info", subject: null, search: "" }

/** The history route's query for these filters, from `before` on. */
export const historyQuery = (filters: JournalFilters, before?: string) => ({
  ...(before === undefined ? {} : { before }),
  ...(filters.sources.length === 0 ? {} : { source: filters.sources.join(",") }),
  ...(filters.level === "info" ? {} : { level: filters.level }),
  ...(filters.subject === null ? {} : { subject: filters.subject.key }),
  ...(filters.search.trim() === "" ? {} : { search: filters.search.trim() })
})

/** The same filters, as the journal's own matcher reads them, for the lines that come in live. */
const asQuery = (filters: JournalFilters): Omit<JournalQuery, "before" | "limit"> => ({
  sources: filters.sources,
  level: filters.level,
  ...(filters.subject === null ? {} : { subject: filters.subject.key }),
  search: filters.search
})

/**
 * The lines to show: the live ones newer than the history's newest that pass the filters (none past
 * `frozenAt` while paused), then the history pages; newest first, each line once.
 */
export const visibleLines = (
  live: ReadonlyArray<JournalEntry>,
  history: ReadonlyArray<JournalEntry>,
  filters: JournalFilters,
  frozenAt: string | null
) => {
  const newest = history[0]?.id ?? ""
  const query = asQuery(filters)
  const seen = new Set<string>()
  const fresh: Array<JournalEntry> = []
  let held = 0
  for (const entry of live) {
    if (entry.id <= newest || !journalMatches(entry, query)) continue
    if (frozenAt !== null && entry.id > frozenAt) {
      held++
      continue
    }
    fresh.push(entry)
  }
  const lines = [...fresh, ...history]
    .sort((left, right) => left.id < right.id ? 1 : left.id > right.id ? -1 : 0)
    .filter((entry) => !seen.has(entry.id) && seen.add(entry.id))
  return { lines, held }
}

const dayMs = 24 * 3600_000
const startOfDay = (at: number) => {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** "Today", "Yesterday", "Wed, Nov 18" ("mer. 18 nov." in French), in the browser's time zone. */
export const dayLabel = (at: number, now: number) => {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / dayMs)
  if (days === 0) return tell({ en: "Today", fr: "Aujourd'hui" })
  if (days === 1) return tell({ en: "Yesterday", fr: "Hier" })
  return tellDate(at, { weekday: "short", month: "short", day: "numeric" })
}

/** "21:05:12": on 24 hours in both languages, so the times line up down the journal. */
export const timeLabel = (at: number) =>
  tellDate(at, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })

/** Lines grouped by day, in the order they come. */
export const byDay = (lines: ReadonlyArray<JournalEntry>, now: number) => {
  const days: Array<{ label: string; lines: Array<JournalEntry> }> = []
  for (const line of lines) {
    const label = dayLabel(line.at, now)
    const last = days.at(-1)
    if (last?.label === label) last.lines.push(line)
    else days.push({ label, lines: [line] })
  }
  return days
}

export const levelTone: Record<JournalEntry["level"], Tone> = { info: "neutral", warn: "warn", error: "danger" }

export const sourceIcon: Record<JournalSource, IconName> = {
  radarr: "film",
  sonarr: "tv",
  prowlarr: "search",
  gluetun: "shield",
  qbittorrent: "download",
  transmission: "download",
  deluge: "download",
  rtorrent: "download",
  jellyfin: "play",
  plex: "play",
  silo: "play",
  seerr: "person",
  reclaimerr: "trash",
  maintainerr: "trash",
  cleanuparr: "broom",
  bazarr: "captions",
  spotarr: "search",
  apple: "phone",
  home: "home",
  cloud: "cloud"
}

export const sourceName = (source: JournalSource) => journalSourceNames[source]

/** "All sources", "Radarr", "Radarr, Sonarr", "4 sources". */
export const sourcesLabel = (sources: ReadonlyArray<JournalSource>) =>
  sources.length === 0
    ? tell({ en: "All sources", fr: "Toutes les sources" })
    : sources.length <= 2
    ? sources.map(sourceName).join(", ")
    : tell({ en: `${sources.length} sources`, fr: `${sources.length}\u00a0sources` })

/** "12 new lines". */
export const heldLabel = (held: number) =>
  tellCount(held, {
    en: [`${held} new line`, `${held} new lines`],
    fr: [`${held}\u00a0nouvelle ligne`, `${held}\u00a0nouvelles lignes`]
  })
