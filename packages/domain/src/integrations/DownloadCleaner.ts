import type { HomeOffline, UpcomingService } from "@quai/api"
import type { Effect, Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import type { ClientInstance } from "./downloadClients.ts"

/** A download client as the download cleaner's are matched with it. */
export type CleanedClient = Pick<ClientInstance, "service" | "address" | "alone">

/** A finished torrent as the download cleaner looks at it (`FinishedTorrent`, whatever the download client). */
export interface SeedingTorrent {
  readonly hash: string
  readonly name: string
  readonly category?: string | undefined
  readonly tags?: string | undefined
  readonly progress: number
  readonly ratio: number
  /** Seconds it has seeded. */
  readonly seeding_time: number
  /** From a private tracker; qBittorrent says it since 5. */
  readonly private?: boolean | null | undefined
  readonly state: string
}

/**
 * When the download cleaner takes a torrent: `at` that moment; `by` then at the latest (a ratio
 * may take it sooner); `from` then at the earliest (it waits for seeders or inactivity too, maybe
 * forever).
 */
export type CleanupTiming = "at" | "by" | "from"

/** When the download cleaner takes a torrent, and what that does to its files. */
export interface SeedCleanup<T extends SeedingTorrent = SeedingTorrent> {
  readonly torrent: T
  /** The service whose download cleaner takes it. */
  readonly service: UpcomingService
  /** Epoch milliseconds it goes; undefined when only a ratio takes it (no date can be known). */
  readonly at: number | undefined
  readonly timing: CleanupTiming
  /** Taken at once, at the next run: nothing to plan. */
  readonly atOnce: boolean
  /** Its files go with it (Delete, with the source files); otherwise they stay on the disk. */
  readonly freesFiles: boolean
}

/**
 * A home's download cleaner as last read: what it does to the torrents of the home's download clients. Kept in
 * memory only, never in a document: a copy would lose what it can say.
 */
export interface DownloadCleaner {
  readonly service: UpcomingService
  /**
   * When it takes each finished torrent, if the torrent keeps seeding. One it leaves alone, or that Quai can't be
   * sure it takes, isn't listed.
   */
  readonly seedCleanups: <T extends SeedingTorrent>(finishedTorrents: {
    /** The download client the torrents are in. */
    readonly client: CleanedClient
    readonly torrents: ReadonlyArray<T>
    /** Epoch milliseconds of its next run, when scheduled. */
    readonly nextRunAt: number | undefined
    readonly now: number
  }) => ReadonlyArray<SeedCleanup<T>>
  /** The category it gives a client's torrents outside the library, when it does. */
  readonly unlinkedCategory: (client: CleanedClient) => string | undefined
  /**
   * Whether a torrent it cleaned in `category`, in one of these clients, surely had its files to itself and took
   * them with it.
   */
  readonly cleanedAlone: (clients: ReadonlyArray<CleanedClient>, category: string | null | undefined) => boolean
}

/**
 * How a service's download cleaner is read. Adding a service is writing this for it and listing it in
 * `downloadCleaners.ts`; Upcoming and its space back follow.
 */
export interface DownloadCleanerReader {
  readonly service: UpcomingService
  /** What it does to these clients' torrents; None when the service didn't answer. */
  readonly read: (
    reads: Pick<HomeReads["Service"], "read">,
    clients: ReadonlyArray<CleanedClient>
  ) => Effect.Effect<Option.Option<DownloadCleaner>, HomeOffline>
  /** Epoch milliseconds of its next run, undefined when none is scheduled; None when the service didn't answer. */
  readonly nextRunAt: (
    reads: Pick<HomeReads["Service"], "read">
  ) => Effect.Effect<Option.Option<number | undefined>, HomeOffline>
}
