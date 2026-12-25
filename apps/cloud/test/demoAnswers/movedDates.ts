/**
 * Which values of an answer are dates, found by reading it three times: when recorded, an hour
 * later and a day later. A value that followed the clock is marked, and the app's demo home moves
 * it to the day it is opened. Nothing here knows a field's name: a new date is found the same way.
 */

export type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }

/** The same answer at three times. */
export interface ThreeReadings {
  readonly recorded: Json
  readonly hourLater: Json
  readonly dayLater: Json
}

const hour = 3600
const day = 86400
/** The three servers don't start on the same millisecond: a date that follows "now" is off by a little. */
const slackSeconds = 60

const units = [["seconds", 1], ["milliseconds", 1000]] as const

const near = (seconds: number, expected: number) => Math.abs(seconds - expected) <= slackSeconds

/**
 * A number that is a date, marked: `now` when it followed the clock (ten minutes ago stays ten
 * minutes ago), `day` when it only moved with the day (a release at midnight stays at midnight).
 * The hour later may be the next day already: a `day` date then moved by a day both times.
 */
const movedNumber = (recorded: number, hourLater: number, dayLater: number): Json => {
  for (const [unit, perSecond] of units) {
    const byHour = (hourLater - recorded) / perSecond
    const byDay = (dayLater - recorded) / perSecond
    if (near(byHour, hour) && near(byDay, day)) return { $moved: "now", [unit]: recorded }
    if (byDay === day && (byHour === 0 || byHour === day)) return { $moved: "day", [unit]: recorded }
  }
  return recorded
}

const dayPattern = /^\d{4}-\d{2}-\d{2}$/

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + day * 1000).toISOString().slice(0, 10)

/** A day written "2026-11-20", marked when it moved with the day. */
const movedDay = (recorded: string, hourLater: string, dayLater: string): Json => {
  const isDay = dayPattern.test(recorded) && dayLater === nextDay(recorded)
  return isDay && (hourLater === recorded || hourLater === dayLater) ? { $moved: "day", date: recorded } : recorded
}

const isList = (value: Json): value is ReadonlyArray<Json> => Array.isArray(value)

const isRecord = (value: Json): value is { readonly [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Each row with its own dates marked. Lists that differ in length are other rows: kept as recorded. */
const movedList = (recorded: ReadonlyArray<Json>, hourLater: Json, dayLater: Json): Json => {
  if (!isList(hourLater) || !isList(dayLater)) return recorded
  if (hourLater.length !== recorded.length || dayLater.length !== recorded.length) return recorded
  return recorded.map((row, index) =>
    withMovedDates({ recorded: row, hourLater: hourLater[index] ?? null, dayLater: dayLater[index] ?? null })
  )
}

const movedRecord = (recorded: { readonly [key: string]: Json }, hourLater: Json, dayLater: Json): Json => {
  if (!isRecord(hourLater) || !isRecord(dayLater)) return recorded
  return Object.fromEntries(
    Object.entries(recorded).map(([key, value]) => [
      key,
      withMovedDates({ recorded: value, hourLater: hourLater[key] ?? null, dayLater: dayLater[key] ?? null })
    ])
  )
}

/** The answer as recorded, each date in it replaced by its mark (`{ "$moved": "now", "seconds": … }`). */
export const withMovedDates = ({ dayLater, hourLater, recorded }: ThreeReadings): Json => {
  if (typeof recorded === "number") {
    return typeof hourLater === "number" && typeof dayLater === "number"
      ? movedNumber(recorded, hourLater, dayLater)
      : recorded
  }
  if (typeof recorded === "string") {
    return typeof hourLater === "string" && typeof dayLater === "string"
      ? movedDay(recorded, hourLater, dayLater)
      : recorded
  }
  if (isList(recorded)) return movedList(recorded, hourLater, dayLater)
  if (isRecord(recorded)) return movedRecord(recorded, hourLater, dayLater)
  return recorded
}
