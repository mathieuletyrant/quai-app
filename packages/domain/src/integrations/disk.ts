import { type DiskSpace, type LibraryService, say, sayNumber } from "@quai/api"
import { Effect, Option } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { Watch } from "../home/HomeLink.ts"
import { DiskReadings } from "../storage/DiskReadings.ts"
import { diskReads, type DiskView, freeShare, type MediaDisk, mediaDisks } from "../storage/MediaDisks.ts"
import { type Integration, readSnapshot, type Snapshot, type WatchContext, watchOf } from "./Integration.ts"

/** How often Quai Home reads the disks while the alert is on. */
export const diskEverySeconds = 600

/** How often otherwise: the disk readings are hourly. */
export const readingEverySeconds = 3600

const services = ["radarr", "sonarr"] as const satisfies ReadonlyArray<LibraryService>

export const mountsWatchId = (service: LibraryService) => `disk:${service}:space`
export const rootsWatchId = (service: LibraryService) => `disk:${service}:roots`

export const freePercent = (disk: DiskSpace) => freeShare(disk) * 100

/** "87 GB free (4%)", in decimal units like the iPhone's. */
export const diskDetail = (disk: DiskSpace) => {
  const gigabytes = disk.freeBytes / 1e9
  const terabytes = sayNumber(gigabytes / 1000, 1)
  const free = gigabytes >= 1000
    ? say({ en: `${terabytes} TB`, fr: `${terabytes}\u00a0To` })
    : say({ en: `${Math.round(gigabytes)} GB`, fr: `${Math.round(gigabytes)}\u00a0Go` })
  const percent = Math.floor(freePercent(disk))
  return say({ en: `${free} free (${percent}%)`, fr: `${free} libres (${percent}\u00a0%)` })
}

/**
 * The disk low alert's scope and words for one disk. A home with one media disk keeps the scope
 * the alert always had (`disk`), so an alert going on stays the same one; with several, each disk
 * is its own, named by what it holds.
 */
const alertOf = (disk: MediaDisk, alone: boolean) =>
  alone
    ? {
      scope: "disk",
      title: say({ en: "The media disk is running low", fr: "Le disque des médias est presque plein" }),
      over: say({ en: "The media disk has room again", fr: "Le disque des médias a de nouveau de la place" })
    }
    : {
      scope: `disk:${disk.id}`,
      title: say({
        en: `The ${disk.name} disk is running low`,
        fr: `Le disque ${disk.name} est presque plein`
      }),
      over: say({
        en: `The ${disk.name} disk has room again`,
        fr: `Le disque ${disk.name} a de nouveau de la place`
      })
    }

/**
 * One disk's reading as a condition: its free share, which each iPhone compares with its own
 * threshold (low under it, over once `diskBackAbovePoints` above it).
 */
export const diskState = (disk: MediaDisk, alone = true): AlertState => {
  const { over, scope, title } = alertOf(disk, alone)
  return alertState("diskLow", scope, [{
    what: "low",
    title,
    detail: diskDetail(disk),
    over,
    measure: { _tag: "FreePercent", percent: freePercent(disk) }
  }])
}

/** The conditions of the disks read now. */
export const diskStates = (disks: ReadonlyArray<MediaDisk>) => disks.map((disk) => diskState(disk, disks.length === 1))

/** The watches for one service: its disks, faster while the alert is on, and its root folders. */
const watchesOf = (service: LibraryService, context: WatchContext): ReadonlyArray<Watch> => {
  const every = context.alerts.diskLow.enabled ? diskEverySeconds : readingEverySeconds
  const reads = diskReads[service]
  return [
    watchOf(mountsWatchId(service), reads.mounts, every),
    watchOf(rootsWatchId(service), reads.roots, readingEverySeconds)
  ]
}

/**
 * The media disks: Radarr's and Sonarr's disk lists and root folders, read every hour (every 10
 * minutes while the disk low alert is on). Each reading is kept (`DiskReadings`) and, with the
 * alert on, says whether a disk runs low.
 */
export const disk = Effect.gen(function*() {
  const readings = yield* DiskReadings
  /** The last answer to each watch: a reading of one service completes the other's. */
  const mounts = new Map<LibraryService, DiskView["mounts"]>()
  const roots = new Map<LibraryService, NonNullable<DiskView["roots"]>>()

  const views = (context: WatchContext): ReadonlyArray<DiskView> =>
    services.flatMap((service) => {
      const seen = mounts.get(service)
      if (seen === undefined || !context.services.includes(service)) return []
      const folders = roots.get(service)
      return [{ service, mounts: seen, ...(folders === undefined ? {} : { roots: folders }) }]
    })

  /** Keeps what the snapshot says; false when it isn't one of the disk watches or can't be read. */
  const remember = (snapshot: Snapshot) =>
    Effect.gen(function*() {
      for (const service of services) {
        if (snapshot.watch.id === mountsWatchId(service)) {
          const value = yield* readSnapshot(diskReads[service].mounts, snapshot)
          if (Option.isSome(value)) mounts.set(service, value.value)
          return Option.isSome(value)
        }
        if (snapshot.watch.id === rootsWatchId(service)) {
          const value = yield* readSnapshot(diskReads[service].roots, snapshot)
          if (Option.isSome(value)) roots.set(service, value.value)
          return Option.isSome(value)
        }
      }
      return false
    })

  const integration: Integration = {
    service: "quai",
    alertWatcher: {
      watches: (context) =>
        services.filter((service) => context.services.includes(service)).flatMap((service) =>
          watchesOf(service, context)
        ),
      read: (snapshot, context) =>
        Effect.gen(function*() {
          if (!(yield* remember(snapshot))) return []
          const disks = mediaDisks(views(context))
          yield* readings.record(disks)
          return context.alerts.diskLow.enabled ? diskStates(disks) : []
        })
    },
    actions: {}
  }
  return integration
})
