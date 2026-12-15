import {
  type AlertSettings,
  HomeOffline,
  type Storage as StorageAnswer,
  type StorageDisk,
  type StoragePeriod
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { Alerts } from "../alerts/Alerts.ts"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { isDownloadClient } from "../integrations/downloadClients.ts"
import { DiskReadings, marksDisk, periodStart, resolution, shownMark, type StoredMark } from "./DiskReadings.ts"
import { freeShare, type MediaDisk, readMediaDisks } from "./MediaDisks.ts"

/** A disk as the Storage screen shows it: now, the period's readings and marks. */
interface DiskNow extends MediaDisk {
  /** Read now; else its last reading stands in. */
  readonly current: boolean
}

/** The home's disk low threshold for this disk, in free bytes, while the home watches it. */
export const lowBelowBytes = (disk: MediaDisk, alerts: Pick<AlertSettings, "diskLow">) =>
  alerts.diskLow.enabled ? disk.totalBytes * alerts.diskLow.belowPercent / 100 : undefined

/** Under the home's disk low threshold, while the home watches it. */
export const isLow = (disk: MediaDisk, alerts: Pick<AlertSettings, "diskLow">) => {
  const threshold = lowBelowBytes(disk, alerts)
  return threshold !== undefined && disk.freeBytes < threshold
}

/**
 * A disk read now ends its readings with now: the readings are hourly, and a change within the hour
 * (Free up space, a deletion) shows on the chart as it does in the free space above it.
 */
export const endingNow = (
  readings: ReadonlyArray<StorageDisk["readings"][number]>,
  disk: Pick<DiskNow, "freeBytes" | "current">,
  now: number
): StorageDisk["readings"] => {
  if (!disk.current) return [...readings]
  const last = readings.at(-1)
  return last !== undefined && last.at >= now ? [...readings] : [...readings, { at: now, freeBytes: disk.freeBytes }]
}

/** One disk over the period: its readings at the period's resolution, its marks newest first. */
export const storageDisk = (
  disk: MediaDisk,
  input: {
    readonly readings: StorageDisk["readings"]
    readonly marks: ReadonlyArray<StoredMark>
    readonly from: number
    readonly low: boolean
    readonly lowBelowBytes?: number | undefined
  }
): StorageDisk => {
  const own = input.marks.filter((mark) => marksDisk(mark, disk))
  return {
    id: disk.id,
    name: disk.name,
    holds: disk.holds,
    freeBytes: disk.freeBytes,
    totalBytes: disk.totalBytes,
    low: input.low,
    ...(input.lowBelowBytes === undefined ? {} : { lowBelowBytes: input.lowBelowBytes }),
    readings: input.readings,
    marks: own.filter((mark) => mark.at >= input.from).map(shownMark),
    allMarks: own.length
  }
}

/** Which marks the app can read: Free up space's only when it asks for them. */
export interface MarksAsked {
  readonly freeUpSpaceMarks: boolean
}

/** The marks an app can read: an app from before Free up space fails on a mark of a download client's. */
export const marksAsked = (marks: ReadonlyArray<StoredMark>, asked: MarksAsked): ReadonlyArray<StoredMark> =>
  asked.freeUpSpaceMarks ? marks : marks.filter((mark) => !isDownloadClient(mark.service))

/**
 * The Storage screen (GLOSSARY: disk readings): the media disks now, read through Quai Home, with
 * their kept readings and marks. A disk its service didn't answer for shows its last reading.
 */
export class Storage extends Context.Service<Storage, {
  /** A disk is low by the asking iPhone's disk low setting. */
  readonly read: (period: StoragePeriod, asked: MarksAsked) => Effect.Effect<StorageAnswer, HomeOffline>
}>()("quai/Storage") {
  static readonly layer = Layer.effect(
    Storage,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const kept = yield* DiskReadings
      const alerts = yield* Alerts
      const time = yield* HomeTime

      /**
       * The disks read now; while a service didn't answer, those kept that weren't read, at their
       * last reading. With every service answering, a kept disk not read now is gone.
       */
      const disksNow = (now: ReadonlyArray<MediaDisk>, someUnread: boolean) =>
        Effect.gen(function*() {
          if (!someUnread) return now.map((disk): DiskNow => ({ ...disk, current: true }))
          const seen = new Set(now.map((disk) => disk.id))
          const missing = (yield* kept.disks).filter((disk) => !seen.has(disk.id))
          const last = yield* Effect.forEach(missing, (disk) =>
            Effect.map(kept.readings(disk.id, Number.NEGATIVE_INFINITY), (readings) => {
              const reading = readings.at(-1)
              return reading === undefined ? [] : [{ ...disk, freeBytes: reading.freeBytes, current: false }]
            }))
          return [...now.map((disk): DiskNow => ({ ...disk, current: true })), ...last.flat()]
        })

      const read = (period: StoragePeriod, asked: MarksAsked) =>
        Effect.gen(function*() {
          const home = yield* link.home
          if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
          const { disks: read, unavailable } = yield* readMediaDisks(reads, home.value)
          const now = yield* Clock.currentTimeMillis
          const from = periodStart(period, now)
          const settings = yield* alerts.settings
          const timeZone = yield* time.zone
          const marks = marksAsked(yield* kept.marks, asked)
          const disks = yield* disksNow(read, unavailable.length > 0)
          const shown = yield* Effect.forEach(disks, (disk) =>
            Effect.map(kept.readings(disk.id, from), (readings) =>
              storageDisk(disk, {
                readings: resolution(endingNow(readings, disk, now), period, timeZone),
                marks,
                from,
                low: disk.current && isLow(disk, settings),
                lowBelowBytes: lowBelowBytes(disk, settings)
              })))
          return {
            period,
            disks: [...shown].sort((left, right) =>
              freeShare(left) - freeShare(right)
            ),
            unavailable
          }
        })

      return { read }
    })
  )
}
