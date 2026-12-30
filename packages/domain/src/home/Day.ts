/**
 * Days and times in the home's time zone, from epoch milliseconds. Pure: the clock is the
 * caller's (`Clock`), the zone an IANA name.
 */

/** The zones the runtime was found to know: asked of every iPhone at each heartbeat. */
const knownZones = new Set<string>()

/** Whether the runtime knows this time zone. */
export const isTimeZone = (zone: string): boolean => {
  if (knownZones.has(zone)) return true
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
  } catch {
    return false
  }
  // A few hundred zones exist, but any letter case of one is accepted: bounded all the same.
  if (knownZones.size >= 1000) knownZones.clear()
  knownZones.add(zone)
  return true
}

const formatters = new Map<string, Intl.DateTimeFormat>()
const formatter = (zone: string) => {
  let cached = formatters.get(zone)
  if (cached === undefined) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    })
    formatters.set(zone, cached)
  }
  return cached
}

interface Parts {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

/** How far ahead of UTC the zone is at that instant, in milliseconds, as the runtime says: exact, a few microseconds. */
const formattedOffset = (ms: number, zone: string): number => {
  const parts = Object.fromEntries(formatter(zone).formatToParts(new Date(ms)).map((part) => [part.type, part.value]))
  const wall = Date.UTC(
    Number(parts["year"]),
    Number(parts["month"]) - 1,
    Number(parts["day"]),
    Number(parts["hour"]),
    Number(parts["minute"]),
    Number(parts["second"])
  )
  return wall - Math.floor(ms / 1000) * 1000
}

const dayMs = 24 * 3600_000

/**
 * The instants a zone's offsets are remembered for. Between 1970 and 2100 no zone changes its
 * offset twice in a UTC day (every offset change of the 418 zones of Node 26's ICU, read one by one), so
 * the offsets at a day's two midnights and the instant of the one change between them say it all:
 * `test/home/day.test.ts` holds the answers to the runtime's own. Local mean times before 1970 and
 * anything later go to the runtime each time.
 */
const rememberedFrom = Date.UTC(1970, 0, 1)
const rememberedUntil = Date.UTC(2100, 0, 1)
/** A zone forgets its days past this many: 50 years of them. */
const maxRememberedDays = 18_250

/** What is remembered of a zone: its offset at each UTC midnight asked for, and when it changes in a day it does. */
interface ZoneOffsets {
  readonly atMidnight: Map<number, number>
  readonly changesAt: Map<number, number>
}
const zones = new Map<string, ZoneOffsets>()

const midnightOffset = (zoneOffsets: ZoneOffsets, zone: string, day: number): number => {
  let offset = zoneOffsets.atMidnight.get(day)
  if (offset === undefined) {
    offset = formattedOffset(day * dayMs, zone)
    if (zoneOffsets.atMidnight.size >= maxRememberedDays) zoneOffsets.atMidnight.clear()
    zoneOffsets.atMidnight.set(day, offset)
  }
  return offset
}

/** The instant the zone leaves `offsetBefore` in that day, to the second. */
const changeIn = (zoneOffsets: ZoneOffsets, zone: string, day: number, offsetBefore: number): number => {
  const remembered = zoneOffsets.changesAt.get(day)
  if (remembered !== undefined) return remembered
  let unchangedAt = day * dayMs
  let changed = unchangedAt + dayMs
  while (changed - unchangedAt > 1000) {
    const middle = Math.floor((unchangedAt + changed) / 2000) * 1000
    if (formattedOffset(middle, zone) === offsetBefore) unchangedAt = middle
    else changed = middle
  }
  zoneOffsets.changesAt.set(day, changed)
  return changed
}

/** How far ahead of UTC the zone is at that instant, in milliseconds. */
const offsetAt = (ms: number, zone: string): number => {
  if (!(ms >= rememberedFrom && ms < rememberedUntil)) return formattedOffset(ms, zone)
  const zoneOffsets = zones.get(zone) ?? { atMidnight: new Map(), changesAt: new Map() }
  const day = Math.floor(ms / dayMs)
  const offsetBefore = midnightOffset(zoneOffsets, zone, day)
  const offsetAfter = midnightOffset(zoneOffsets, zone, day + 1)
  // Kept once the runtime answered: a zone it doesn't know threw above.
  zones.set(zone, zoneOffsets)
  return offsetBefore === offsetAfter || ms < changeIn(zoneOffsets, zone, day, offsetBefore)
    ? offsetBefore
    : offsetAfter
}

const partsOf = (ms: number, zone: string): Parts => {
  const local = new Date(Math.floor(ms / 1000) * 1000 + offsetAt(ms, zone))
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    second: local.getUTCSeconds()
  }
}

const pad = (value: number) => value.toString().padStart(2, "0")

/** The local day at that instant: "2026-11-20". */
export const dayOf = (ms: number, zone: string): string => {
  const parts = partsOf(ms, zone)
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

/**
 * The hour an instant is in, by its start: what a read since some time ago asks. An answer is kept by its
 * path, which holds that instant: one moving at each read would never be.
 */
export const hourOf = (ms: number): number => Math.floor(ms / 3600_000) * 3600_000

/** Minutes past local midnight at that instant. */
export const minuteOfDay = (ms: number, zone: string): number => {
  const parts = partsOf(ms, zone)
  return parts.hour * 60 + parts.minute
}

/**
 * The instant a local time ("18:00") of a day happens. A time a DST jump skips comes as much later
 * (02:30 is 03:30; a midnight skipped, as in Chile, is 01:00), a time that comes twice is its first.
 */
export const instantOf = (day: string, time: string, zone: string): number => {
  const [year, month, dayOfMonth] = day.split("-").map(Number) as [number, number, number]
  const [hh, mm] = time.split(":").map(Number) as [number, number]
  const wall = Date.UTC(year, month - 1, dayOfMonth, hh, mm)
  // No zone is a day from UTC nor changes twice in two: the offset in force is one of these.
  const offsetBefore = offsetAt(wall - dayMs, zone)
  const offsetAfter = offsetAt(wall + dayMs, zone)
  const onlyAfter = offsetAt(wall - offsetAfter, zone) === offsetAfter &&
    offsetAt(wall - offsetBefore, zone) !== offsetBefore
  return wall - (onlyAfter ? offsetAfter : offsetBefore)
}

/** The next day: "2026-11-21". */
export const nextDay = (day: string): string => {
  const [year, month, dayOfMonth] = day.split("-").map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, dayOfMonth + 1)).toISOString().slice(0, 10)
}

/** The day's instants: from local midnight to the next one. */
export const dayRange = (day: string, zone: string): { readonly start: number; readonly end: number } => ({
  start: instantOf(day, "00:00", zone),
  end: instantOf(nextDay(day), "00:00", zone)
})
