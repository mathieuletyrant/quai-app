import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { LibraryService } from "./Library.ts"
import { Service } from "./Service.ts"

/** The stretch of time the Storage screen shows: hourly readings on 7 and 30 days, daily beyond. */
export const StoragePeriod = Schema.Literals(["7d", "30d", "1y", "all"]).annotate({ identifier: "StoragePeriod" })
export type StoragePeriod = typeof StoragePeriod.Type

/** What a media disk holds: Radarr's root folders (movies), Sonarr's (shows). */
export const DiskHolds = Schema.Literals(["movies", "shows"]).annotate({ identifier: "DiskHolds" })
export type DiskHolds = typeof DiskHolds.Type

/** One disk reading: the disk's free space at that hour. */
export const DiskReading = Schema.Struct({
  /** Epoch milliseconds. */
  at: Schema.Finite,
  freeBytes: Schema.Finite
}).annotate({ identifier: "DiskReading" })
export type DiskReading = typeof DiskReading.Type

/**
 * A disk mark's kind: a title's files imported (*arrived*), or something Upcoming showed as going,
 * done, or a title Free up space removed (*gone*).
 */
export const DiskMarkKind = Schema.Literals(["arrived", "gone"]).annotate({ identifier: "DiskMarkKind" })
export type DiskMarkKind = typeof DiskMarkKind.Type

/** The services a disk mark comes from. */
export const DiskMarkService = Service.pick([
  "radarr",
  "sonarr",
  "reclaimerr",
  "cleanuparr",
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent"
]).annotate({
  identifier: "DiskMarkService"
})
export type DiskMarkService = typeof DiskMarkService.Type

/** Something that happened, placed on a disk's readings (GLOSSARY: disk mark). */
export const DiskMark = Schema.Struct({
  /** Stable across reads, to select it. */
  id: Schema.String,
  /** Epoch milliseconds: an arrived mark is dated by its first import that day. */
  at: Schema.Finite,
  kind: DiskMarkKind,
  service: DiskMarkService,
  /** "Severance S02", "Dune: Part Two". */
  title: Schema.String,
  /** What happened, in words: "8 episodes imported", "Seed cleanup"; its size is `bytes`. */
  detail: Schema.String,
  /** What it took (arrived) or gave back for sure (gone); absent when Quai can't say. */
  bytes: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "DiskMark" })
export type DiskMark = typeof DiskMark.Type

/** One media disk on the Storage screen, over the period asked. */
export const StorageDisk = Schema.Struct({
  id: Schema.String,
  /** What it holds, in words: "Movies", "Shows", "Movies · Shows". */
  name: Schema.String,
  holds: Schema.Array(DiskHolds),
  freeBytes: Schema.Finite,
  totalBytes: Schema.Finite,
  /** Under the disk low alert's threshold (the alert on). */
  low: Schema.Boolean,
  /** The disk low alert's threshold, in free bytes; absent while the home doesn't watch disk low. */
  lowBelowBytes: Schema.optionalKey(Schema.Finite),
  /**
   * Oldest first: hourly on 7 and 30 days, one a day (its last) beyond. A disk read now ends with
   * now: `freeBytes` above, so the chart's last point is never an hour behind.
   */
  readings: Schema.Array(DiskReading),
  /** The period's marks, newest first. */
  marks: Schema.Array(DiskMark),
  /** Every mark the disk has, whatever the period. */
  allMarks: Schema.Finite
}).annotate({ identifier: "StorageDisk" })
export type StorageDisk = typeof StorageDisk.Type

export const Storage = Schema.Struct({
  period: StoragePeriod,
  /** Fullest first (the smallest share free). */
  disks: Schema.Array(StorageDisk),
  /** Services Quai Home reaches that couldn't be read this time: their disks show their last reading. */
  unavailable: Schema.Array(LibraryService)
}).annotate({ identifier: "Storage" })
export type Storage = typeof Storage.Type

/**
 * Why Quai is sure a title's torrents only seed (GLOSSARY: seeding only). Quai Home sends
 * `notInLibrary`: no file of theirs has a link but the torrents'. `unlinked` and `noFile` came from
 * older ones (Cleanuparr's unlinked category, a title listed without a file).
 */
export const SeedingOnlyReason = Schema.Literals(["unlinked", "noFile", "notInLibrary"]).annotate({
  identifier: "SeedingOnlyReason"
})
export type SeedingOnlyReason = typeof SeedingOnlyReason.Type

/** One torrent of a seeding-only title. */
export const SeedingTorrent = Schema.Struct({
  hash: Schema.String,
  /** As the download client names it: the release. */
  name: Schema.String,
  category: Schema.optionalKey(Schema.String),
  ratio: Schema.Finite,
  /** The host of the tracker it seeds to ("c411.org"); absent while no tracker works for it. */
  tracker: Schema.optionalKey(Schema.String),
  /** Its seed time (GLOSSARY): the seconds it has seeded, as the download client counts them, its pauses left out. Only when asked. */
  seedingSeconds: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "SeedingTorrent" })
export type SeedingTorrent = typeof SeedingTorrent.Type

/** A title no longer in the library whose torrents (one, and its cross-seeds) still hold its files. */
export const SeedingOnlyTitle = Schema.Struct({
  /** Stable while its torrents last: what Remove names. */
  id: Schema.String,
  /** From the release's name: "About Time (2013)", "Severance · Season 1". */
  title: Schema.String,
  /** The poster's public URL (TMDB, TheTVDB), as Radarr or Sonarr find the title by name; only when asked. */
  posterUrl: Schema.optionalKey(Schema.String),
  /** Its files' bytes: what comes back once its torrents go, with their files. */
  sizeBytes: Schema.Finite,
  why: SeedingOnlyReason,
  /** Holding the same files: the torrent and its cross-seeds. */
  torrents: Schema.Array(SeedingTorrent)
}).annotate({ identifier: "SeedingOnlyTitle" })
export type SeedingOnlyTitle = typeof SeedingOnlyTitle.Type

/** The services Free up space reads. */
export const SeedingOnlyService = Service.pick([
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent",
  "radarr",
  "sonarr",
  "cleanuparr"
])
  .annotate({
    identifier: "SeedingOnlyService"
  })
export type SeedingOnlyService = typeof SeedingOnlyService.Type

/** Since when (epoch seconds) a service Free up space reads hasn't answered. */
export const SeedingOnlyUnavailableSince = Schema.Struct({ service: SeedingOnlyService, since: Schema.Finite })
  .annotate({ identifier: "SeedingOnlyUnavailableSince" })

/** Free up space's list: the seeding-only titles, largest first. */
export const SeedingOnly = Schema.Struct({
  items: Schema.Array(SeedingOnlyTitle),
  /** Every item's size: what comes back if all go. */
  sizeBytes: Schema.Finite,
  /**
   * Services Quai Home reaches that didn't answer the last working out. Radarr's or Sonarr's queue
   * missing, Quai can't be sure: the titles are those of the working out before (none right after a
   * removal). Without a download client, nothing is listed.
   */
  unavailable: Schema.Array(SeedingOnlyService),
  /** Since when (epoch seconds) each service of `unavailable` hasn't answered. Only when asked. */
  unavailableSince: Schema.optionalKey(Schema.Array(SeedingOnlyUnavailableSince)),
  /**
   * Epoch milliseconds: when Quai Home worked the list out, every 15 minutes or on a pull (its
   * check). Only when asked.
   */
  checkedAt: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "SeedingOnly" })
export type SeedingOnly = typeof SeedingOnly.Type

export const RemoveSeedingOnly = Schema.Struct({
  /** Items of the list (`SeedingOnlyTitle.id`): each goes whole, its torrents and their files. */
  ids: Schema.Array(Schema.String).check(Schema.isMinLength(1))
}).annotate({ identifier: "RemoveSeedingOnly" })
export type RemoveSeedingOnly = typeof RemoveSeedingOnly.Type

/** What Remove took out of the download client. */
export const SpaceFreed = Schema.Struct({
  torrents: Schema.Int,
  /** The space back. */
  sizeBytes: Schema.Finite
}).annotate({ identifier: "SpaceFreed" })
export type SpaceFreed = typeof SpaceFreed.Type

/** The download client didn't take the torrents out, or wasn't reached: the message says why. */
export class FreeUpSpaceFailed extends Schema.TaggedError<FreeUpSpaceFailed>()("FreeUpSpaceFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/** The media disks' free space over time and what happened to it, for the app's Storage screen. */
export class StorageGroup extends HttpApiGroup.make("storage")
  .add(
    HttpApiEndpoint.get("storage", "/storage", {
      query: {
        period: Schema.optionalKey(StoragePeriod),
        /** Free up space's marks too. An app from before them can't read their service: without this, they aren't sent. */
        marks: Schema.optionalKey(Schema.Literal("withFreeUpSpace"))
      },
      success: Storage
    })
      .annotate(OpenApi.Identifier, "getStorage")
      .middleware(DeviceAuth),
    // Free up space: the titles whose torrents only seed, and taking them out of the download client.
    HttpApiEndpoint.get("seedingOnly", "/storage/seeding-only", {
      query: {
        /** Each title's poster too. An app from before them can't read the field: without this, it isn't sent. */
        with: Schema.optionalKey(Schema.Literal("posters")),
        /** Worked out now, as on a pull: otherwise the list Quai Home worked out, up to 15 minutes old. */
        read: Schema.optionalKey(Schema.Literal("now")),
        /** When the list was worked out too (`checkedAt`). An app from before it can't read the field: without this, it isn't sent. */
        checked: Schema.optionalKey(Schema.Literal("at")),
        /** Since when a service that didn't answer is silent (`unavailableSince`): the same. */
        unavailable: Schema.optionalKey(Schema.Literal("since")),
        /** Each torrent's seed time too (`seedingSeconds`). An app from before it can't read the field: without this, it isn't sent. */
        seed: Schema.optionalKey(Schema.Literal("time"))
      },
      success: SeedingOnly
    })
      .annotate(OpenApi.Identifier, "getSeedingOnly")
      .middleware(DeviceAuth),
    HttpApiEndpoint.post("removeSeedingOnly", "/storage/seeding-only/remove", {
      payload: RemoveSeedingOnly,
      success: SpaceFreed,
      // Not found: an id no longer listed (its torrents went, or its title came back).
      error: [FreeUpSpaceFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "removeSeedingOnly")
      .middleware(DeviceAuth)
  )
  .middleware(HomeRequired)
  .prefix("/api")
{}
