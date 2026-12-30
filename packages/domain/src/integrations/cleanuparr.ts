import {
  type DiskHolds,
  type DownloadClientService,
  type HomeOffline,
  inLanguage,
  type JournalMetadatum,
  type JournalNote,
  journalSourceNames,
  type RemovalReason,
  saidBy,
  say,
  sayCount,
  sayNumber
} from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { Detected, RemovalTarget } from "../fixes/Detected.ts"
import * as FixId from "../fixes/FixId.ts"
import type { QueuedMedia } from "../fixes/MediaFixes.ts"
import { type CopiesLeft, type GoneItem, goneItem, outcomeMetadata, outcomeText } from "../gone/Gone.ts"
import { HomeReads, type Read, slowAnswerKeptMs } from "../home/HomeReads.ts"
import { plainAddress } from "../home/Instances.ts"
import { withMetadata } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"
import { ShownSpaceBack } from "../upcoming/ShownSpaceBack.ts"
import { cleanedCopiesLeft, cleanedSpaceBack } from "../upcoming/SpaceBack.ts"
import { epochSeconds, type QueueRecord } from "./arr.ts"
import { eventFeed, unseenSince } from "./EventFeed.ts"

/**
 * A download as Radarr and Sonarr name it, and Cleanuparr after them: an id a download client is
 * followed by (a torrent's info hash, a Usenet job's id). Never a category, a tag or a tracker, which
 * Cleanuparr's ignore list also takes and which would spare every download they cover.
 */
export const isDownloadId = (value: unknown) =>
  typeof value === "string" && value.length <= 100 &&
  Object.values(downloadClients).some((client) => client.follows(value))
import { releaseKindOf, shownTitle } from "../storage/SeedingOnly.ts"
import { pausedByHand } from "./downloadClient.ts"
import { type ClientInstance, downloadClients, seedingClientsOf, spaceClientsOf } from "./downloadClients.ts"
import { type Integration, readSnapshot, type WatchContext, watchOf } from "./Integration.ts"

/**
 * Cleanuparr (github.com/Cleanuparr/Cleanuparr, 2.11): removes stalled, slow, failed-import and
 * errored downloads from the *arr queues once they have enough strikes. Its API takes the account's
 * key as `X-Api-Key` (Settings > Account); every route but `/health` needs it.
 *
 * It feeds the To fix list (a download it removes at its next strike), the journal and Gone (what it
 * removed or cleaned, polled from its events): no flow event, no Live Activity action.
 */

const Rest = [Schema.Record(Schema.String, Schema.Unknown)] as const

/** `DownloadItemStrikesDto` (Features/Strikes/Contracts/Responses), only the fields Quai reads. */
const StruckDownload = Schema.Struct({
  /** Cleanuparr's own id of the download (a UUID): the fix id. */
  downloadItemId: Schema.String,
  /** The *arr's download id: a torrent's info hash, SABnzbd's job id. */
  downloadId: Schema.String,
  /** The release, as the download client names it. */
  title: Schema.String,
  isMarkedForRemoval: Schema.optional(Schema.Boolean),
  isRemoved: Schema.optional(Schema.Boolean),
  /** Newest first. `type`: Stalled, DownloadingMetadata, FailedImport, SlowSpeed, SlowTime, DeadTorrent, Errored. */
  strikes: Schema.Array(Schema.Struct({
    type: Schema.String,
    createdAt: Schema.String,
    /** Struck while Cleanuparr ran dry: it never counts toward a real removal. */
    isDryRun: Schema.optional(Schema.Boolean)
  }))
})
export type StruckDownload = typeof StruckDownload.Type

/** `GET /api/strikes`: the downloads with strikes, most recently struck first. 500 is its largest page. */
export const strikesRead: Read<{ readonly items: ReadonlyArray<StruckDownload> }> = {
  service: "cleanuparr",
  path: "/api/strikes?page=1&pageSize=500",
  schema: Schema.Struct({ items: Schema.Array(StruckDownload) })
}

/** A limit Cleanuparr gives as `{ maxStrikes, … }`; 0 turns the check off. */
const Limit = Schema.StructWithRest(Schema.Struct({ maxStrikes: Schema.Number }), Rest)

/**
 * `QueueCleanerConfigResponse` (Features/QueueCleaner/Contracts/Responses): the fields Quai's rules
 * read. Keep sends back what Cleanuparr answered, not this (`excluding`).
 */
const QueueCleanerSettings = Schema.StructWithRest(
  Schema.Struct({
    enabled: Schema.Boolean,
    failedImport: Limit,
    downloadingMetadataMaxStrikes: Schema.Number,
    errored: Schema.optional(Schema.NullOr(Limit)),
    /** Download ids, categories, tags or trackers the queue cleaner leaves alone. */
    ignoredDownloads: Schema.NullOr(Schema.Array(Schema.String))
  }),
  Rest
)
export type QueueCleanerSettings = typeof QueueCleanerSettings.Type

/** The queue cleaner's settings: the strike limits, and what it leaves alone. */
export const settingsRead: Read<QueueCleanerSettings> = {
  service: "cleanuparr",
  path: "/api/configuration/queue_cleaner",
  schema: QueueCleanerSettings,
  keptMs: slowAnswerKeptMs
}

/** `StallRuleResponse` and `SlowRuleResponse`: which downloads a rule covers, and its limit. */
const QueueRules = Schema.Array(Schema.Struct({
  enabled: Schema.Boolean,
  maxStrikes: Schema.Number,
  minCompletionPercentage: Schema.Number,
  maxCompletionPercentage: Schema.Number
}))
export type QueueRules = typeof QueueRules.Type

export const stallRulesRead: Read<QueueRules> = {
  service: "cleanuparr",
  path: "/api/queue-rules/stall",
  schema: QueueRules,
  keptMs: slowAnswerKeptMs
}
export const slowRulesRead: Read<QueueRules> = {
  service: "cleanuparr",
  path: "/api/queue-rules/slow",
  schema: QueueRules,
  keptMs: slowAnswerKeptMs
}

/** `JobInfo`: when the queue cleaner runs next (none when it isn't scheduled). */
export const queueCleanerJobRead: Read<{ readonly nextRunTime?: string | null | undefined }> = {
  service: "cleanuparr",
  path: "/api/jobs/QueueCleaner",
  schema: Schema.Struct({ nextRunTime: Schema.optional(Schema.NullOr(Schema.String)) })
}

/** `EventListItem` of a `QueueItemDeleted` event (Features/Events/Contracts/Responses). */
const RemovalEvent = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.String,
  itemTitle: Schema.optional(Schema.NullOr(Schema.String)),
  itemHash: Schema.optional(Schema.NullOr(Schema.String)),
  /** `DeleteReason`: Stalled, FailedImport, DownloadingMetadata, SlowSpeed, SlowTime, AllFilesSkipped… */
  deleteReason: Schema.optional(Schema.NullOr(Schema.String)),
  removeFromClient: Schema.optional(Schema.NullOr(Schema.Boolean)),
  isDryRun: Schema.optional(Schema.Boolean)
})
export type RemovalEvent = typeof RemovalEvent.Type

/** The last downloads Cleanuparr removed from a queue, newest first. */
export const removalsRead: Read<{ readonly items: ReadonlyArray<RemovalEvent> }> = {
  service: "cleanuparr",
  path: "/api/events?page=1&pageSize=50&eventType=QueueItemDeleted",
  schema: Schema.Struct({ items: Schema.Array(RemovalEvent) })
}

/** `EventListItem` of a `DownloadCleaned` event: a finished torrent the download cleaner took out of the client. */
const CleanedEvent = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.String,
  itemTitle: Schema.optional(Schema.NullOr(Schema.String)),
  itemHash: Schema.optional(Schema.NullOr(Schema.String)),
  /** `CleanReason`: MaxRatioReached, MaxSeedTimeReached. */
  cleanReason: Schema.optional(Schema.NullOr(Schema.String)),
  /**
   * The category it was in when cleaned: the unlinked one for a torrent moved there in the same run
   * (`TorrentDownloadService.CleanDownloadsAsync` publishes `torrent.Category`, as just changed).
   */
  cleanedCategory: Schema.optional(Schema.NullOr(Schema.String)),
  /** Which of its download clients it was in, by the id its settings give it. */
  downloadClientId: Schema.optional(Schema.NullOr(Schema.String)),
  seedRatio: Schema.optional(Schema.NullOr(Schema.Number)),
  seedingTimeHours: Schema.optional(Schema.NullOr(Schema.Number)),
  isDryRun: Schema.optional(Schema.Boolean)
})
export type CleanedEvent = typeof CleanedEvent.Type

/** The last torrents the download cleaner took out of the client, newest first. */
export const cleanedRead: Read<{ readonly items: ReadonlyArray<CleanedEvent> }> = {
  service: "cleanuparr",
  path: "/api/events?page=1&pageSize=50&eventType=DownloadCleaned",
  schema: Schema.Struct({ items: Schema.Array(CleanedEvent) })
}

// The To fix list: what Cleanuparr removes at its next strike.

/** What Cleanuparr counts for each kind of strike, and why that removes a download, in words. */
const strikeKinds: Record<string, { readonly reason: RemovalReason; readonly words: string }> = {
  Stalled: {
    reason: "stalled",
    words: say("cleanuparr.strikeStalled")
  },
  SlowSpeed: { reason: "slow", words: say("cleanuparr.strikeSlowSpeed") },
  SlowTime: {
    reason: "slow",
    words: say("cleanuparr.strikeSlowTime")
  },
  FailedImport: {
    reason: "failedImport",
    words: say("cleanuparr.strikeFailedImport")
  },
  DownloadingMetadata: {
    reason: "downloadingMetadata",
    words: say("cleanuparr.strikeDownloadingMetadata")
  },
  Errored: {
    reason: "errored",
    words: say("cleanuparr.strikeErrored")
  }
}

/** How far a download got, from its queue row: Cleanuparr's rules cover a range of it. */
export const completion = (records: ReadonlyArray<QueueRecord>): number | undefined => {
  const record = records[0]
  if (record?.size === undefined || record.sizeleft === undefined || record.size <= 0) return undefined
  return Math.min(100, Math.max(0, (1 - record.sizeleft / record.size) * 100))
}

/** A rule's range, as `QueueRule.MatchesCompletionPercentage` reads it: above its minimum (0 included), up to its maximum. */
const covers = (rule: QueueRules[number], percent: number) =>
  rule.maxCompletionPercentage >= rule.minCompletionPercentage &&
  (rule.minCompletionPercentage === 0 ? percent >= 0 : percent > rule.minCompletionPercentage) &&
  percent <= rule.maxCompletionPercentage

/**
 * The strikes that remove a download for a stall or a slow rule: the enabled rules covering how far
 * it got (any, when that's unknown), the lowest of their limits. Cleanuparr also picks by private
 * or public torrent and by upgrade, which Quai can't see: the lowest is the soonest it can go.
 */
export const ruleLimit = (rules: QueueRules, percent: number | undefined): number => {
  const limits = rules.filter((rule) =>
    rule.enabled && rule.maxStrikes > 0 && (percent === undefined || covers(rule, percent))
  ).map((rule) => rule.maxStrikes)
  return limits.length === 0 ? 0 : Math.min(...limits)
}

/** A download in Radarr's or Sonarr's queue, by its download id; undefined when neither has it. */
export type QueuedDownload = (
  downloadId: string
) => { readonly media: QueuedMedia; readonly records: ReadonlyArray<QueueRecord> } | undefined

/** The downloads of the queues read, by download id (any case): each named by its adapter, from all its rows. */
export const queuedByDownload = (
  queues: ReadonlyArray<
    {
      readonly queued: (records: ReadonlyArray<QueueRecord>) => QueuedMedia
      readonly records: ReadonlyArray<QueueRecord>
    }
  >
): QueuedDownload => {
  const found = new Map<string, { readonly media: QueuedMedia; readonly records: ReadonlyArray<QueueRecord> }>()
  for (const { queued, records } of queues) {
    const grouped = new Map<string, Array<QueueRecord>>()
    for (const record of records) {
      const id = record.downloadId?.toLowerCase()
      if (id !== undefined && id !== "") grouped.set(id, [...grouped.get(id) ?? [], record])
    }
    for (const [id, rows] of grouped) found.set(id, { media: queued(rows), records: rows })
  }
  return (downloadId) => found.get(downloadId.toLowerCase())
}

/** What the queue cleaner works with, read beforehand. */
export interface RemovalInput {
  readonly downloads: ReadonlyArray<StruckDownload>
  readonly settings: QueueCleanerSettings
  readonly stallRules: QueueRules
  readonly slowRules: QueueRules
  /** Epoch seconds of its next run, when scheduled. */
  readonly nextRunAt: number | undefined
  readonly queued: QueuedDownload
}

const sameId = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()

/** Whether the queue cleaner leaves this download alone (its own ignore list, by download id). */
export const isIgnored = (settings: QueueCleanerSettings, downloadId: string) =>
  (settings.ignoredDownloads ?? []).some((entry) => sameId(entry, downloadId))

/** The downloads that may be planned for removal: struck, not removed yet, not left alone, while the queue cleaner runs. */
export const struckDownloads = (input: Pick<RemovalInput, "downloads" | "settings">): ReadonlyArray<StruckDownload> =>
  input.settings.enabled
    ? input.downloads.filter((download) =>
      download.isRemoved !== true && !isIgnored(input.settings, download.downloadId) &&
      download.strikes.some((strike) => strike.isDryRun !== true)
    )
    : []

/**
 * The downloads Cleanuparr removes from a queue at its next strike: still in Radarr's or Sonarr's
 * queue, one strike short of a limit (or at it, marked for removal), soonest first. Cleanuparr
 * strikes once per run while the download stays stalled, slow or blocked, and removes it on the
 * strike that reaches the limit; a download that recovers loses its strikes instead (when its rule
 * says so), and goes from the list.
 */
export const stuckRemovals = (input: RemovalInput): ReadonlyArray<Detected<RemovalTarget>> =>
  struckDownloads(input).flatMap((download): ReadonlyArray<Detected<RemovalTarget>> => {
    const found = input.queued(download.downloadId)
    if (found === undefined) return []
    const percent = completion(found.records)
    const limitOf = (type: string): number =>
      type === "Stalled"
        ? ruleLimit(input.stallRules, percent)
        : type === "SlowSpeed" || type === "SlowTime"
        ? ruleLimit(input.slowRules, percent)
        : type === "FailedImport"
        ? input.settings.failedImport.maxStrikes
        : type === "DownloadingMetadata"
        ? input.settings.downloadingMetadataMaxStrikes
        : type === "Errored"
        ? input.settings.errored?.maxStrikes ?? 0
        : 0
    const counted = new Map<string, Array<typeof download.strikes[number]>>()
    for (const strike of download.strikes) {
      if (strike.isDryRun === true || strikeKinds[strike.type] === undefined) continue
      counted.set(strike.type, [...counted.get(strike.type) ?? [], strike])
    }
    const due = [...counted].flatMap(([type, strikes]) => {
      const limit = limitOf(type)
      const left = limit - strikes.length
      const planned = limit > 0 && (left === 1 || (left <= 0 && download.isMarkedForRemoval === true))
      return planned ? [{ type, strikes, limit, left }] : []
    }).sort((left, right) => left.left - right.left)
    const first = due[0]
    if (first === undefined) return []
    const kind = strikeKinds[first.type]!
    const since = Math.min(...first.strikes.map((strike) => epochSeconds(strike.createdAt) ?? Infinity))
    const { media } = found
    return [{
      fix: {
        id: FixId.removal(download.downloadItemId),
        kind: "stuckRemoval",
        service: "cleanuparr",
        title: media.title,
        ...(media.year === undefined ? {} : { year: media.year }),
        ...(media.posterUrl === undefined ? {} : { posterUrl: media.posterUrl }),
        reason: kind.reason === "failedImport" ? media.messages[0] ?? kind.words : kind.words,
        ...(Number.isFinite(since) ? { since } : {}),
        // Keep adds the download id to the ignore list: only a torrent hash or a SABnzbd job.
        actions: isDownloadId(download.downloadId) ? ["keep", "letGo"] : ["letGo"],
        removal: {
          release: download.title,
          reason: kind.reason,
          strikes: first.strikes.length,
          maxStrikes: first.limit,
          ...(input.nextRunAt === undefined ? {} : { removesAt: input.nextRunAt })
        }
      },
      target: {
        kind: "removal",
        downloadItemId: download.downloadItemId,
        downloadId: download.downloadId,
        ...(media.libraryId === undefined ? {} : { libraryId: media.libraryId })
      }
    }]
  }).sort((left, right) => strikesLeft(left) - strikesLeft(right))

const strikesLeft = (detected: Detected<RemovalTarget>) =>
  (detected.fix.removal?.maxStrikes ?? 0) - (detected.fix.removal?.strikes ?? 0)

const decodeAnswered = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
const isStrings = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

/**
 * Keep, Cleanuparr's only write: the queue cleaner's settings exactly as it answered them (the body
 * of `settingsRead`'s GET), with the download added to the ignore list. Nothing else is touched,
 * since Quai Home lets the write through only if nothing else changed. None for an answer that
 * isn't settings with a list (null is an empty one).
 */
export const excluding = (answered: string, downloadId: string): Option.Option<Record<string, unknown>> =>
  Option.flatMap(decodeAnswered(answered), (settings) => {
    const ignored = settings.ignoredDownloads === null ? [] : settings.ignoredDownloads
    return isStrings(ignored) ? Option.some({ ...settings, ignoredDownloads: [...ignored, downloadId] }) : Option.none()
  })

// Upcoming: what Cleanuparr's download cleaner takes out of the download client once it seeded enough.

/** `SeedingRuleResponse` (Features/DownloadCleaner/Contracts/Responses): when a finished torrent goes. */
const SeedingRule = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  categories: Schema.Array(Schema.String),
  trackerPatterns: Schema.optional(Schema.Array(Schema.String)),
  tagsAny: Schema.optional(Schema.Array(Schema.String)),
  tagsAll: Schema.optional(Schema.Array(Schema.String)),
  /** Rules are tried from the lowest number: the first that matches is the torrent's. */
  priority: Schema.Number,
  /** Public, Private or Both. */
  privacyType: Schema.String,
  /** -1 turns the ratio check off. */
  maxRatio: Schema.Number,
  /** Hours the ratio check waits for. */
  minSeedTime: Schema.Number,
  /** Hours; -1 turns the seed time check off, 0 takes the torrent at once. */
  maxSeedTime: Schema.Number,
  minSeeders: Schema.optional(Schema.NullOr(Schema.Number)),
  maxInactiveDays: Schema.optional(Schema.NullOr(Schema.Number)),
  deleteSourceFiles: Schema.Boolean,
  /** Delete, or Stop (the torrent stays in the client, paused). */
  action: Schema.String
})
export type SeedingRule = typeof SeedingRule.Type

/** `GET /api/configuration/download_cleaner`: the fields Quai reads, no secret in them. */
export const DownloadCleanerSettings = Schema.Struct({
  enabled: Schema.Boolean,
  /** Download ids, categories or tags the download cleaner leaves alone. */
  ignoredDownloads: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  clients: Schema.Array(Schema.Struct({
    downloadClientId: Schema.optional(Schema.String),
    downloadClientName: Schema.String,
    downloadClientEnabled: Schema.Boolean,
    /** "qBittorrent", "Transmission"… */
    downloadClientTypeName: Schema.String,
    seedingRules: Schema.Array(SeedingRule),
    /** Torrents no hardlink holds go to `targetCategory`: their files aren't in the library. */
    unlinkedConfig: Schema.optional(Schema.NullOr(Schema.Struct({
      enabled: Schema.Boolean,
      targetCategory: Schema.String
    })))
  }))
})
export type DownloadCleanerSettings = typeof DownloadCleanerSettings.Type

const downloadCleanerRead: Read<DownloadCleanerSettings> = {
  service: "cleanuparr",
  path: "/api/configuration/download_cleaner",
  schema: DownloadCleanerSettings
}

/**
 * `GET /api/configuration/download_client`: where Cleanuparr reaches each of its download clients. Its
 * answer holds their logins too: only the address is decoded, the rest goes no further.
 */
const ClientAddresses = Schema.Struct({
  clients: Schema.Array(Schema.Struct({
    id: Schema.String,
    host: Schema.optional(Schema.NullOr(Schema.String)),
    urlBase: Schema.optional(Schema.NullOr(Schema.String))
  }))
})
const clientAddressesRead: Read<typeof ClientAddresses.Type> = {
  service: "cleanuparr",
  path: "/api/configuration/download_client",
  schema: ClientAddresses
}

/** Where Cleanuparr reaches a client, as Quai Home's own addresses are written (`plainAddress`). */
const addressOf = ({ host, urlBase }: (typeof ClientAddresses.Type)["clients"][number]) => {
  const base = (urlBase ?? "").replace(/^\/+|\/+$/g, "")
  return host ? plainAddress(base === "" ? host : `${host.replace(/\/+$/, "")}/${base}`) : undefined
}

/** The download cleaner's settings, with the address of each client's by its id when they were needed. */
export interface Cleaning extends DownloadCleanerSettings {
  readonly addresses?: ReadonlyMap<string, string>
}

/** A download client as the download cleaner's are matched with it. */
export type CleanedClient = Pick<ClientInstance, "service" | "address" | "alone">

/** `JobInfo`: when the download cleaner runs next. */
export const downloadCleanerJobRead: Read<{ readonly nextRunTime?: string | null | undefined }> = {
  service: "cleanuparr",
  path: "/api/jobs/DownloadCleaner",
  schema: Schema.Struct({ nextRunTime: Schema.optional(Schema.NullOr(Schema.String)) })
}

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
  readonly rule: SeedingRule
  /** Epoch milliseconds it goes; undefined when only a ratio takes it (no date can be known). */
  readonly at: number | undefined
  readonly timing: CleanupTiming
  /** The rule takes it at once, at the next run: nothing to plan. */
  readonly atOnce: boolean
  /** Its files go with it (Delete, with the source files); otherwise they stay on the disk. */
  readonly freesFiles: boolean
}

const tagsOf = (torrent: SeedingTorrent) =>
  (torrent.tags ?? "").split(",").map((tag) => tag.trim()).filter((tag) => tag !== "")

/** Whether a rule covers the torrent: true, false, or undefined when Quai can't tell (trackers, privacy unknown). */
const ruleCovers = (rule: SeedingRule, torrent: SeedingTorrent, tags: ReadonlyArray<string>): boolean | undefined => {
  if (!rule.categories.some((category) => sameId(category, torrent.category ?? ""))) return false
  if ((rule.tagsAny ?? []).length > 0 && !rule.tagsAny!.some((wanted) => tags.some((tag) => sameId(tag, wanted)))) {
    return false
  }
  if ((rule.tagsAll ?? []).length > 0 && !rule.tagsAll!.every((wanted) => tags.some((tag) => sameId(tag, wanted)))) {
    return false
  }
  // Quai doesn't read the trackers.
  if ((rule.trackerPatterns ?? []).length > 0) return undefined
  if (rule.privacyType === "Both") return true
  if (torrent.private === undefined || torrent.private === null) return undefined
  return rule.privacyType === "Public" ? !torrent.private : torrent.private
}

/**
 * The rule Cleanuparr applies to the torrent (`SeedingRuleEvaluator`): the first by priority that
 * covers it. None when no rule does, or when one before it may: Quai can't tell which applies.
 */
export const seedingRuleOf = (rules: ReadonlyArray<SeedingRule>, torrent: SeedingTorrent): SeedingRule | undefined => {
  const tags = tagsOf(torrent)
  for (const rule of [...rules].sort((left, right) => left.priority - right.priority)) {
    const covered = ruleCovers(rule, torrent, tags)
    if (covered === undefined) return undefined
    if (covered) return rule
  }
  return undefined
}

/** A client counts seeding time, and the ratio grows, only while the torrent seeds. */
const isStopped = (torrent: SeedingTorrent) => /^(paused|stopped)/i.test(torrent.state)

/** The download cleaner's clients of this service, enabled, as Cleanuparr names its type. */
const ofService = (settings: DownloadCleanerSettings, service: DownloadClientService) =>
  settings.clients.filter((candidate) =>
    candidate.downloadClientEnabled && sameId(candidate.downloadClientTypeName, journalSourceNames[service])
  )

/**
 * The path each program adds by itself, or has written in its address: Cleanuparr's Transmission is
 * `/transmission` and its rTorrent `/RPC2`, where Quai's address goes without.
 */
const rpcPaths: Partial<Record<DownloadClientService, RegExp>> = {
  transmission: /(\/transmission)?(\/rpc)?$/,
  rtorrent: /\/RPC2$/i
}

/** An address of a client, less the path of its RPC that only one of the two programs may write. */
const withoutRpcPath = (service: DownloadClientService, address: string | undefined) => {
  const path = rpcPaths[service]
  return path === undefined ? address : address?.replace(path, "")
}

/** Its service alone doesn't say which of the download cleaner's clients it is: the home or Cleanuparr has several. */
const needsAddress = (settings: DownloadCleanerSettings, client: CleanedClient) => {
  const candidates = ofService(settings, client.service).length
  return candidates > 1 || (candidates === 1 && !client.alone)
}

/**
 * A download client of the home in the download cleaner's settings: the only one of its service on
 * both sides, else the one Cleanuparr reaches at the same address. None when no address is the same: its
 * rules may be another's.
 */
const cleanedClient = (settings: Cleaning, client: CleanedClient) => {
  const candidates = ofService(settings, client.service)
  if (!needsAddress(settings, client)) return candidates[0]
  const address = withoutRpcPath(client.service, client.address)
  if (address === undefined) return undefined
  return candidates.find((candidate) =>
    candidate.downloadClientId !== undefined &&
    withoutRpcPath(client.service, settings.addresses?.get(candidate.downloadClientId)) === address
  )
}

/** The download cleaner's settings, and its clients' addresses when these need them; none when Cleanuparr didn't answer. */
export const readCleaning = (
  reads: Pick<HomeReads["Service"], "read">,
  clients: ReadonlyArray<CleanedClient>
): Effect.Effect<Option.Option<Cleaning>, HomeOffline> =>
  Effect.gen(function*() {
    const settings = yield* reads.read(downloadCleanerRead)
    if (Option.isNone(settings) || !clients.some((client) => needsAddress(settings.value, client))) return settings
    return Option.map(yield* reads.read(clientAddressesRead), (read) => ({
      ...settings.value,
      addresses: new Map(read.clients.flatMap((client): ReadonlyArray<[string, string]> => {
        const address = addressOf(client)
        return address === undefined ? [] : [[client.id, address]]
      }))
    }))
  })

/**
 * The download cleaner leaves alone what its ignored list names: a hash, a category or, in
 * qBittorrent, a tag (it doesn't look at Transmission's labels).
 */
const isIgnoredByDownloadCleaner = (
  ignored: ReadonlyArray<string>,
  torrent: SeedingTorrent,
  client: DownloadClientService
) =>
  ignored.some((entry) =>
    sameId(entry, torrent.hash) || sameId(entry, torrent.category ?? "") ||
    (client === "qbittorrent" && tagsOf(torrent).some((tag) => sameId(tag, entry)))
  )

/** The rule that takes the torrent, when Quai is sure one does: Delete, or Stop on one still seeding. */
const cleaningRule = (rules: ReadonlyArray<SeedingRule>, torrent: SeedingTorrent): SeedingRule | undefined => {
  const rule = seedingRuleOf(rules, torrent)
  if (rule === undefined || (rule.action !== "Delete" && rule.action !== "Stop")) return undefined
  if (rule.action === "Stop" && isStopped(torrent)) return undefined
  return rule
}

/**
 * When the torrent reaches the rule's limits if it keeps seeding: its ratio (once reached, after the
 * minimum seed time) and its maximum seed time. A limit the rule doesn't set has no date.
 */
const limitsDue = (rule: SeedingRule, torrent: SeedingTorrent, now: number) => {
  const byRatio = rule.maxRatio >= 0
  const ratioReached = byRatio && torrent.ratio >= rule.maxRatio
  const afterSeeding = (hours: number) => now + Math.max(0, hours * 3600 - torrent.seeding_time) * 1000
  const ratioDue = ratioReached ? afterSeeding(rule.minSeedTime) : undefined
  const timeDue = rule.maxSeedTime >= 0 ? afterSeeding(rule.maxSeedTime) : undefined
  const due = [ratioDue, timeDue].filter((instant): instant is number => instant !== undefined)
  return { byRatio, ratioReached, due }
}

/** "from" when the rule also waits on seeders or inactivity, "by" while the ratio isn't reached, else "at". */
const cleanupTiming = (rule: SeedingRule, byRatio: boolean, ratioReached: boolean): CleanupTiming => {
  const waits = (rule.minSeeders ?? 0) > 0 || (rule.maxInactiveDays ?? -1) >= 0
  return waits ? "from" : byRatio && !ratioReached ? "by" : "at"
}

const takesAtOnce = (rule: SeedingRule) => rule.maxSeedTime === 0 || (rule.maxRatio === 0 && rule.minSeedTime <= 0)

/**
 * When Cleanuparr's download cleaner takes each finished torrent (`ShouldCleanDownload`): once its
 * ratio is reached (after the minimum seed time), or its maximum seed time, at the first run after
 * that. A torrent it leaves alone (ignored, no rule Quai can be sure of, Stop on a stopped one, a
 * stopped one not due yet, in Transmission one paused by hand) isn't listed. The date assumes the
 * torrent keeps seeding.
 */
export const seedCleanups = <T extends SeedingTorrent>(input: {
  /** The download client the torrents are in: Cleanuparr's rules are read for it. */
  readonly client: CleanedClient
  readonly settings: Cleaning
  readonly torrents: ReadonlyArray<T>
  /** Epoch milliseconds of the download cleaner's next run, when scheduled. */
  readonly nextRunAt: number | undefined
  readonly now: number
}): ReadonlyArray<SeedCleanup<T>> => {
  if (!input.settings.enabled) return []
  const client = cleanedClient(input.settings, input.client)
  if (client === undefined) return []
  const ignored = input.settings.ignoredDownloads ?? []
  const firstRun = (at: number) =>
    input.nextRunAt !== undefined && at <= input.nextRunAt ? input.nextRunAt : Math.max(at, input.now)
  return input.torrents.flatMap((torrent): ReadonlyArray<SeedCleanup<T>> => {
    if (torrent.progress < 1 || torrent.state === pausedByHand) return []
    if (isIgnoredByDownloadCleaner(ignored, torrent, input.client.service)) return []
    const rule = cleaningRule(client.seedingRules, torrent)
    if (rule === undefined) return []
    const { byRatio, ratioReached, due } = limitsDue(rule, torrent, input.now)
    // Stopped, it gets no closer to its limits: only what's due already goes.
    if (isStopped(torrent) && !due.some((instant) => instant <= input.now)) return []
    if (due.length === 0 && !byRatio) return []
    return [{
      torrent,
      rule,
      at: due.length === 0 ? undefined : firstRun(Math.min(...due)),
      timing: cleanupTiming(rule, byRatio, ratioReached),
      atOnce: takesAtOnce(rule),
      freesFiles: rule.action === "Delete" && rule.deleteSourceFiles
    }]
  })
}

/** The category Cleanuparr gives torrents no hardlink holds, when it does: their files aren't in the library. */
export const unlinkedCategory = (
  settings: Cleaning,
  client: CleanedClient
): string | undefined => {
  const config = cleanedClient(settings, client)?.unlinkedConfig
  return config?.enabled === true ? config.targetCategory : undefined
}

/**
 * Whether a torrent cleaned in `category` had its files to itself and took them with it: the
 * category is the one Cleanuparr gives torrents no hardlink holds, in one of the home's clients, and
 * every seeding rule that covers it deletes with the source files (which rule took it isn't said).
 */
export const cleanedAlone = (
  settings: Cleaning,
  clients: ReadonlyArray<CleanedClient>,
  category: string | null | undefined
): boolean => {
  if (!category) return false
  return clients.some((cleaned) => {
    const client = cleanedClient(settings, cleaned)
    if (client === undefined || !sameId(unlinkedCategory(settings, cleaned) ?? "", category)) return false
    const rules = client.seedingRules.filter((rule) => rule.categories.some((covered) => sameId(covered, category)))
    return rules.length > 0 && rules.every((rule) => rule.action === "Delete" && rule.deleteSourceFiles)
  })
}

// The journal: what Cleanuparr removed.

/** Why Cleanuparr removed a download (`DeleteReason`), in words. */
const removedBecause: Record<string, string> = {
  Stalled: say("cleanuparr.becauseStalled"),
  FailedImport: say("cleanuparr.becauseFailedImport"),
  DownloadingMetadata: say("cleanuparr.becauseDownloadingMetadata"),
  SlowSpeed: say("cleanuparr.becauseSlowSpeed"),
  SlowTime: say("cleanuparr.becauseSlowTime"),
  AllFilesSkipped: say("cleanuparr.becauseAllFilesSkipped"),
  AllFilesSkippedByQBit: say("cleanuparr.becauseAllFilesSkippedByQBit"),
  AllFilesBlocked: say("cleanuparr.becauseAllFilesBlocked"),
  AtLeastOneFileBlocked: say("cleanuparr.becauseAtLeastOneFileBlocked"),
  DownloadFailed: say("cleanuparr.becauseDownloadFailed"),
  Errored: say("cleanuparr.becauseErrored")
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** A reason as a metadata's value, its first letter a capital in each language. */
const capitalized = (why: string) => saidBy((language) => capital(inLanguage(why, language)))

const aDownload = say("cleanuparr.aDownloadHeadline")
const aTorrent = say("cleanuparr.aTorrentHeadline")

/** "Cleanuparr removed Dune.Part.Two.2024.1080p-FLUX from the queue (stalled), and from the download client". */
export const removalNote = (event: RemovalEvent): JournalNote => {
  const title = event.itemTitle ?? say("cleanuparr.aDownload")
  const why = removedBecause[event.deleteReason ?? ""]
  const because = why === undefined ? "" : ` (${why})`
  const also = event.removeFromClient === true
    ? say("cleanuparr.alsoFromClient")
    : ""
  return {
    level: "info",
    source: "cleanuparr",
    kind: "cleanuparr.removed",
    text: say("cleanuparr.removed", { title, because, also }),
    headline: event.itemTitle ? shownTitle(event.itemTitle) : aDownload,
    subline: say("cleanuparr.removedFromQueue"),
    ...withMetadata([
      ...(why === undefined ? [] : [{ label: say("cleanuparr.reason"), value: capitalized(why) }]),
      ...(event.removeFromClient === true
        ? [{
          label: say("cleanuparr.also"),
          value: say("cleanuparr.fromClient")
        }]
        : []),
      ...releaseMetadata(event.itemTitle)
    ]),
    ...(event.itemTitle ? { title: event.itemTitle } : {})
  }
}

/** "Cleanuparr took Dune.Part.Two.2024.1080p-FLUX out of the download client after seeding (ratio 2.1, 14 days) · 6 GB back". */
export const cleanedNote = (event: CleanedEvent, spaceBack?: number, left?: CopiesLeft): JournalNote => {
  const title = event.itemTitle ?? say("cleanuparr.aTorrent")
  const seeded = seededMetadata(event)
  const seededText = seeded.length === 0
    ? ""
    : ` (${seeded.map(({ label, value }) => label === ratioLabel ? `ratio ${value}` : value).join(", ")})`
  const outcome = outcomeText(spaceBack, left)
  return {
    level: "info",
    source: "cleanuparr",
    kind: "cleanuparr.cleaned",
    text: say("cleanuparr.cleaned", { title, seeded: seededText, outcome }),
    headline: event.itemTitle ? shownTitle(event.itemTitle) : aTorrent,
    subline: say("cleanuparr.seedCleanup"),
    ...withMetadata([...seeded, ...outcomeMetadata(spaceBack, left), ...releaseMetadata(event.itemTitle)]),
    ...(event.itemTitle ? { title: event.itemTitle } : {})
  }
}

const releaseMetadata = (release: string | null | undefined): ReadonlyArray<JournalMetadatum> =>
  release ? [{ label: "Release", value: release }] : []

/** A word Radarr and Sonarr keep in French: the same in both languages, so it tells the ratio from the seed time. */
const ratioLabel = "Ratio"

/** `Ratio` · `2.1`, `Seeded` · `14 days`: what it seeded, as far as Cleanuparr says. */
const seededMetadata = (event: CleanedEvent): ReadonlyArray<JournalMetadatum> => [
  ...(event.seedRatio === undefined || event.seedRatio === null
    ? []
    : [{ label: ratioLabel, value: sayNumber(event.seedRatio, 1) }]),
  ...(event.seedingTimeHours === undefined || event.seedingTimeHours === null
    ? []
    : [{ label: say("cleanuparr.seeded"), value: seedingTimeText(event.seedingTimeHours) }])
]

const seedingTimeText = (hours: number) => {
  const rounded = Math.round(hours)
  // English says "hours" whatever the count, as it always did.
  if (hours < 48) return sayCount("cleanuparr.seededHours", rounded)
  const days = Math.round(hours / 24)
  return sayCount("cleanuparr.seededDays", days)
}

/** A removal, gone: "Old Movie (1999)", its release's title, "Cleanuparr took it out of the queue: stalled". */
export const removalGone = (event: RemovalEvent, at: number): GoneItem => {
  const why = removedBecause[event.deleteReason ?? ""]
  return goneItem({
    kind: "stuckRemoval",
    source: "cleanuparr",
    at,
    title: event.itemTitle ? shownTitle(event.itemTitle) : aDownload,
    detail: why === undefined
      ? say("cleanuparr.outOfQueue")
      : say("cleanuparr.outOfQueueBecause", { why })
  })
}

/** What a release is of, for the disks its mark goes on; undefined when its name doesn't say. */
const holdsOf = (release: string | null | undefined): DiskHolds | undefined => {
  const kind = release ? releaseKindOf(release) : undefined
  return kind === undefined ? undefined : kind === "movie" ? "movies" : "shows"
}

/**
 * A seed cleanup, gone: "Fool Night · Season 1", "Cleanuparr took it out of the download client
 * after seeding · 6 GB back" (the space only when it surely came back).
 */
export const cleanedGone = (event: CleanedEvent, at: number, spaceBack?: number, left?: CopiesLeft): GoneItem => {
  const holds = holdsOf(event.itemTitle)
  const outcome = outcomeText(spaceBack, left)
  return goneItem({
    kind: "seedCleanup",
    source: "cleanuparr",
    at,
    title: event.itemTitle ? shownTitle(event.itemTitle) : aTorrent,
    detail: say("cleanuparr.outOfClient", { outcome }),
    ...(spaceBack === undefined || spaceBack <= 0 ? {} : { spaceBack }),
    ...((spaceBack ?? 0) > 0 || left === undefined ? {} : { copiesLeft: left }),
    ...(holds === undefined ? {} : { holds })
  })
}

/** Cleanuparr's events are read this often. */
export const removalsEverySeconds = 300

export const removalsWatchId = "cleanuparr:removals"

export const cleanedWatchId = "cleanuparr:cleaned"

/** An event as its feed dates it, never a dry run. */
const dated = <E extends { readonly timestamp: string; readonly isDryRun?: boolean | undefined }>(
  events: ReadonlyArray<E>
) => events.filter((event) => event.isDryRun !== true).map((event) => ({ ...event, at: Date.parse(event.timestamp) }))

/**
 * The removals not logged yet: newer than `after` (epoch milliseconds), not seen before, never a dry
 * run. Oldest first, as they happened.
 */
export const newRemovals = (
  events: ReadonlyArray<RemovalEvent>,
  after: number,
  seen: ReadonlySet<string>
) => unseenSince(dated(events), after, seen)

/**
 * What Cleanuparr did on its own, read every 5 minutes while Quai Home reaches it: the downloads it
 * removed from a queue and the torrents it cleaned after seeding. Each is logged once in the
 * journal, and is gone (a stuck removal, a seed cleanup).
 */
export const cleanuparr = Effect.gen(function*() {
  const journal = yield* Journal
  const reads = yield* HomeReads
  const shown = yield* ShownSpaceBack
  const removals = eventFeed(journal, { source: "cleanuparr", kinds: ["cleanuparr.removed"] })
  const cleaned = eventFeed(journal, { source: "cleanuparr", kinds: ["cleanuparr.cleaned"] })

  /**
   * The space each torrent just cleaned gave back, by lowercase hash (`cleanedSpaceBack`), and the
   * copies left of those that gave none (`cleanedCopiesLeft`): from the
   * torrents Upcoming last listed and the download cleaner's rules, read now. Without its rules
   * (Cleanuparr or Quai Home not answering), only what Upcoming was sure of. With a client whose files
   * are on another server, only the torrents surely cleaned out of one at home count.
   */
  const spaceBackOf = (events: ReadonlyArray<CleanedEvent>, context: WatchContext) =>
    Effect.gen(function*() {
      const clients = spaceClientsOf(context)
      const seeding = seedingClientsOf(context)
      const settings = yield* readCleaning(reads, seeding).pipe(Effect.orElseSucceed(() => Option.none()))
      const atHome = Option.isNone(settings)
        ? []
        : clients.map((client) => cleanedClient(settings.value, client)?.downloadClientId)
      const isAtHome = ({ downloadClientId }: CleanedEvent) =>
        clients.length === seeding.length ||
        (typeof downloadClientId === "string" && atHome.includes(downloadClientId))
      const seeds = events.flatMap((event) =>
        event.itemHash && isAtHome(event)
          ? [{
            hash: event.itemHash,
            alone: Option.isSome(settings) && cleanedAlone(settings.value, clients, event.cleanedCategory)
          }]
          : []
      )
      const seen = yield* shown.seeds
      return { back: cleanedSpaceBack(seeds, seen), left: cleanedCopiesLeft(seeds, seen) }
    })

  const integration: Integration = {
    service: "cleanuparr",
    goneWatcher: {
      watches: (context) =>
        context.services.includes("cleanuparr")
          ? [
            watchOf(removalsWatchId, removalsRead, removalsEverySeconds),
            watchOf(cleanedWatchId, cleanedRead, removalsEverySeconds)
          ]
          : [],
      read: (snapshot, context) =>
        Effect.gen(function*() {
          if (snapshot.watch.id === cleanedWatchId) {
            const events = yield* readSnapshot(cleanedRead, snapshot)
            if (Option.isNone(events)) return []
            const fresh = yield* cleaned.fresh(dated(events.value.items))
            if (fresh.length === 0) return []
            const { back, left } = yield* spaceBackOf(fresh, context)
            const hashOf = (event: CleanedEvent) => event.itemHash?.toLowerCase() ?? ""
            // Cleaned out of two clients, a torrent's space came back once: on the first.
            const backOf = (event: CleanedEvent) =>
              fresh.find((other) => hashOf(other) === hashOf(event)) === event ? back.get(hashOf(event)) : undefined
            // The copies left are said only of a torrent that gave nothing back, nor shared a set that did.
            const leftOf = (event: CleanedEvent) => left.get(hashOf(event))
            yield* Effect.forEach(
              fresh,
              (event) => journal.log(cleanedNote(event, backOf(event), leftOf(event))),
              { discard: true }
            )
            return fresh.map((event) => cleanedGone(event, event.at, backOf(event), leftOf(event)))
          }
          const events = yield* readSnapshot(removalsRead, snapshot)
          if (Option.isNone(events)) return []
          const fresh = yield* removals.fresh(dated(events.value.items))
          yield* Effect.forEach(fresh, (event) => journal.log(removalNote(event)), { discard: true })
          return fresh.map((event) => removalGone(event, event.at))
        })
    },
    actions: {}
  }
  return integration
})
