/**
 * The home's days against the runtime's own answer (`Intl.DateTimeFormat`, asked each time): on any
 * zone and instant, and second by second around each offset change of the zones that change oddly.
 */
import { describe, expect, it } from "@effect/vitest"
import { dayOf, dayRange, instantOf, isTimeZone, minuteOfDay, nextDay } from "@quai/domain/home/Day.ts"
import { Schema } from "effect"

const everyZone = Intl.supportedValuesOf("timeZone")
const dayMs = 24 * 3600_000

const formatters = new Map<string, Intl.DateTimeFormat>()
/** The zone's wall clock at that instant, as the runtime formats it. */
const wallOf = (ms: number, zone: string) => {
  const formatter = formatters.get(zone) ?? new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  })
  formatters.set(zone, formatter)
  const parts = Object.fromEntries(formatter.formatToParts(new Date(ms)).map((part) => [part.type, part.value]))
  return {
    day: `${parts["year"]}-${parts["month"]}-${parts["day"]}`,
    minute: Number(parts["hour"]) * 60 + Number(parts["minute"]),
    utc: Date.UTC(
      Number(parts["year"]),
      Number(parts["month"]) - 1,
      Number(parts["day"]),
      Number(parts["hour"]),
      Number(parts["minute"]),
      Number(parts["second"])
    )
  }
}
const offsetOf = (ms: number, zone: string) => wallOf(ms, zone).utc - ms

/** Every instant a zone changes its offset at between two years, to the second, found a day at a time. */
const changesOf = (zone: string, fromYear: number, untilYear: number): ReadonlyArray<number> => {
  const changes: Array<number> = []
  let previous = offsetOf(Date.UTC(fromYear, 0, 1), zone)
  for (let midnight = Date.UTC(fromYear, 0, 2); midnight <= Date.UTC(untilYear, 0, 1); midnight += dayMs) {
    const current = offsetOf(midnight, zone)
    if (current === previous) continue
    let still = midnight - dayMs
    let changed = midnight
    while (changed - still > 1000) {
      const middle = Math.floor((still + changed) / 2000) * 1000
      if (offsetOf(middle, zone) === previous) still = middle
      else changed = middle
    }
    changes.push(changed)
    previous = current
  }
  return changes
}

const Zone = Schema.Literals(everyZone)
const instantBetween = (fromYear: number, untilYear: number) =>
  Schema.Int.check(Schema.isBetween({ minimum: Date.UTC(fromYear, 0, 1), maximum: Date.UTC(untilYear, 0, 1) - 1 }))

describe("the home's day, against the runtime", () => {
  it.prop(
    "any instant's day and minute are the runtime's, in any zone",
    { zone: Zone, ms: instantBetween(1970, 2100) },
    ({ zone, ms }) => {
      const wall = wallOf(ms, zone)
      expect([dayOf(ms, zone), minuteOfDay(ms, zone)]).toEqual([wall.day, wall.minute])
    },
    { arbitrary: { runs: 2000 } }
  )

  it.prop(
    "instants the offsets aren't remembered for (local mean times, after 2100) are the runtime's too",
    { zone: Zone, before: instantBetween(1850, 1970), after: instantBetween(2100, 2200) },
    ({ zone, before, after }) => {
      for (const ms of [before, after]) {
        const wall = wallOf(ms, zone)
        expect([dayOf(ms, zone), minuteOfDay(ms, zone)]).toEqual([wall.day, wall.minute])
      }
    },
    { arbitrary: { runs: 500 } }
  )

  // Newfoundland changed a minute past midnight until 2011, Casey and Gaza a minute past the hour, Lord Howe
  // by half an hour, Troll by two hours, Apia skipped a whole day (2011-12-30), Kiritimati two thirds of one.
  const oddZones = [
    "America/St_Johns",
    "Antarctica/Casey",
    "Antarctica/Troll",
    "Asia/Gaza",
    "Australia/Lord_Howe",
    "Pacific/Apia",
    "Pacific/Kiritimati",
    "Pacific/Chatham",
    "Africa/Casablanca",
    "Europe/Paris"
  ].filter((zone) => everyZone.includes(zone))

  it.each(oddZones)("%s: the seconds around each of its offset changes, 1970 to 2100", (zone) => {
    const changes = changesOf(zone, 1970, 2100)
    for (const change of changes) {
      for (const around of [-3600_000, -60_000, -1000, 0, 1000, 60_000, 3600_000]) {
        const ms = change + around
        const wall = wallOf(ms, zone)
        expect([ms, dayOf(ms, zone), minuteOfDay(ms, zone)]).toEqual([ms, wall.day, wall.minute])
      }
    }
    expect(changes.length).toBeGreaterThan(0)
  })

  it("a zone the runtime doesn't know still throws, each time", () => {
    expect(() => dayOf(0, "Mars/Olympus")).toThrow(RangeError)
    expect(() => dayOf(Date.UTC(2026, 0, 1), "Mars/Olympus")).toThrow(RangeError)
    expect(() => dayOf(Date.UTC(2026, 0, 1), "Mars/Olympus")).toThrow(RangeError)
  })

  it("an instant that isn't one throws", () => {
    expect(() => dayOf(Number.NaN, "UTC")).toThrow(RangeError)
  })
})

describe("the home's day, its invariants", () => {
  const Day = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 47_000 }))
  const dayNamed = (index: number) => new Date(index * dayMs).toISOString().slice(0, 10)

  it.prop(
    "a day's range holds exactly the instants of that day",
    { zone: Zone, index: Day },
    ({ zone, index }) => {
      const day = dayNamed(index)
      const { start, end } = dayRange(day, zone)
      // A zone that skips the day (Apia, 2011-12-30) has no instant in it: its range is empty.
      if (start === end) {
        expect(dayOf(start, zone)).not.toBe(day)
        return
      }
      expect([dayOf(start, zone), dayOf(end - 1, zone), dayOf(end, zone)]).toEqual([day, day, nextDay(day)])
      expect(dayOf(start - 1, zone)).not.toBe(day)
    },
    { arbitrary: { runs: 1000 } }
  )

  const Minute = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1439 }))
  const timeOf = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
  /** The instants that read as this local time, first to last: under each offset the zone has around it. */
  const readingAs = (day: string, minute: number, zone: string) => {
    const wall = Date.parse(`${day}T00:00:00Z`) + minute * 60_000
    const offsets = new Set([-26, -13, 0, 13, 26].map((hours) => offsetOf(wall + hours * 3600_000, zone)))
    return [...offsets].map((offset) => wall - offset).filter((ms) => wallOf(ms, zone).utc === wall).sort((
      left,
      right
    ) => left - right)
  }

  it.prop(
    "a local time is the first instant that reads as it; one a jump skips is the jump's length later",
    { zone: Zone, index: Day, minute: Minute },
    ({ zone, index, minute }) => {
      const day = dayNamed(index)
      const instant = instantOf(day, timeOf(minute), zone)
      const reading = readingAs(day, minute, zone)
      if (reading.length > 0) {
        expect(instant).toBe(reading[0])
        return
      }
      // Skipped: the clock read `jump` more when it came, at the first instant after the jump or past it.
      const jump = offsetOf(instant, zone) - offsetOf(instant - dayMs, zone)
      expect(jump).toBeGreaterThan(0)
      const wall = wallOf(instant, zone)
      expect(wall.utc - (Date.parse(`${day}T00:00:00Z`) + minute * 60_000)).toBe(jump)
    },
    { arbitrary: { runs: 2000 } }
  )

  // Found by the properties above: a skipped time came an hour earlier wherever the zone is behind UTC.
  it("a time a DST jump skips comes later, west of UTC as east of it", () => {
    const iso = (ms: number) => new Date(ms).toISOString()
    expect(iso(instantOf("2026-03-08", "02:30", "America/New_York"))).toBe("2026-03-08T07:30:00.000Z")
    expect(iso(instantOf("2026-03-29", "02:30", "Europe/Paris"))).toBe("2026-03-29T01:30:00.000Z")
    // Chile's clocks jump at midnight: the day starts at 01:00, and the day before keeps its last hour.
    const jumped = dayRange("2026-09-06", "America/Santiago")
    expect([iso(jumped.start), (jumped.end - jumped.start) / 3600_000]).toEqual(["2026-09-06T04:00:00.000Z", 23])
    expect(iso(dayRange("2026-09-05", "America/Santiago").end)).toBe("2026-09-06T04:00:00.000Z")
  })

  it("a time that comes twice is its first, west of UTC as east of it", () => {
    const iso = (ms: number) => new Date(ms).toISOString()
    expect(iso(instantOf("2026-10-25", "02:30", "Europe/Paris"))).toBe("2026-10-25T00:30:00.000Z")
    expect(iso(instantOf("2026-11-01", "01:30", "America/New_York"))).toBe("2026-11-01T05:30:00.000Z")
    // Cuba's clocks go back to midnight: the day starts at the first one.
    expect(iso(dayRange("2026-11-01", "America/Havana").start)).toBe("2026-11-01T04:00:00.000Z")
  })
})

describe("isTimeZone", () => {
  it("knows the runtime's zones, asked again and again (every iPhone at each heartbeat)", () => {
    for (let ask = 0; ask < 3; ask++) {
      expect(isTimeZone("Europe/Paris")).toBe(true)
      expect(isTimeZone("Mars/Olympus_Mons")).toBe(false)
      expect(isTimeZone("")).toBe(false)
    }
  })
})
