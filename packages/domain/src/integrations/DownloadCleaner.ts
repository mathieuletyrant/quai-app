import { type DownloadClientService, type HomeOffline, journalSourceNames } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import { plainAddress } from "../home/Instances.ts"
import { pausedByHand } from "./downloadClient.ts"
import type { ClientInstance } from "./downloadClients.ts"

/** Two ids, categories or tags are the same to Cleanuparr whatever their case. */
export const sameId = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()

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

/** The rule that takes the torrent, when Quai is sure one does: Delete, or Stop on one still seeding. */
const cleaningRule = (rules: ReadonlyArray<SeedingRule>, torrent: SeedingTorrent): SeedingRule | undefined => {
  const rule = seedingRuleOf(rules, torrent)
  if (rule === undefined || (rule.action !== "Delete" && rule.action !== "Stop")) return undefined
  if (rule.action === "Stop" && isStopped(torrent)) return undefined
  return rule
}

/** When a rule takes the torrent if it keeps seeding; undefined when it doesn't, as far as Quai can tell. */
const whenTaken = (
  rule: SeedingRule,
  torrent: SeedingTorrent,
  now: number
): Pick<SeedCleanup, "at" | "timing" | "atOnce"> | undefined => {
  const afterSeeding = (hours: number) => now + Math.max(0, hours * 3600 - torrent.seeding_time) * 1000
  const byRatio = rule.maxRatio >= 0
  const ratioReached = byRatio && torrent.ratio >= rule.maxRatio
  // Its ratio, once reached, after the minimum seed time; its maximum seed time. A limit it doesn't set has no date.
  const due = [
    ...(ratioReached ? [afterSeeding(rule.minSeedTime)] : []),
    ...(rule.maxSeedTime >= 0 ? [afterSeeding(rule.maxSeedTime)] : [])
  ]
  const at = due.length === 0 ? undefined : Math.min(...due)
  // Stopped, it gets no closer to its limits: only what's due already goes.
  if (isStopped(torrent) && (at === undefined || at > now)) return undefined
  if (at === undefined && !byRatio) return undefined
  const waits = (rule.minSeeders ?? 0) > 0 || (rule.maxInactiveDays ?? -1) >= 0
  return {
    at,
    timing: waits ? "from" : byRatio && !ratioReached ? "by" : "at",
    atOnce: rule.maxSeedTime === 0 || (rule.maxRatio === 0 && rule.minSeedTime <= 0)
  }
}

/**
 * Cleanuparr's download cleaner, by its settings: which of its clients is which of the home's, and what
 * its rules do to their torrents. Kept in memory only, never in a document: a copy would lose what it can say.
 */
export class DownloadCleaner {
  readonly settings: DownloadCleanerSettings
  /** Where Cleanuparr reaches each of its clients, by its id; read only when the settings need it. */
  readonly addresses: ReadonlyMap<string, string> | undefined

  constructor(settings: DownloadCleanerSettings, addresses?: ReadonlyMap<string, string>) {
    this.settings = settings
    this.addresses = addresses
  }

  /** Its settings, and its clients' addresses when these clients need them; none when Cleanuparr didn't answer. */
  static read(
    reads: Pick<HomeReads["Service"], "read">,
    clients: ReadonlyArray<CleanedClient>
  ): Effect.Effect<Option.Option<DownloadCleaner>, HomeOffline> {
    return Effect.gen(function*() {
      const downloadCleaner = Option.map(
        yield* reads.read(downloadCleanerRead),
        (settings) => new DownloadCleaner(settings)
      )
      if (Option.isNone(downloadCleaner) || !clients.some((client) => downloadCleaner.value.needsAddress(client))) {
        return downloadCleaner
      }
      return Option.map(yield* reads.read(clientAddressesRead), (read) =>
        new DownloadCleaner(
          downloadCleaner.value.settings,
          new Map(read.clients.flatMap((client): ReadonlyArray<[string, string]> => {
            const address = addressOf(client)
            return address === undefined ? [] : [[client.id, address]]
          }))
        ))
    })
  }

  /** Its clients of this service, enabled, as Cleanuparr names its type. */
  private ofService(service: DownloadClientService) {
    return this.settings.clients.filter((candidate) =>
      candidate.downloadClientEnabled && sameId(candidate.downloadClientTypeName, journalSourceNames[service])
    )
  }

  /** The client's service alone doesn't say which of its clients it is: the home or Cleanuparr has several. */
  private needsAddress(client: CleanedClient) {
    const candidates = this.ofService(client.service).length
    return candidates > 1 || (candidates === 1 && !client.alone)
  }

  /**
   * What Cleanuparr has set for a download client of the home: the only one of its service on both sides, else
   * the one Cleanuparr reaches at the same address. None when no address is the same: its rules may be another's.
   */
  settingsOf(client: CleanedClient) {
    const candidates = this.ofService(client.service)
    if (!this.needsAddress(client)) return candidates[0]
    const address = withoutRpcPath(client.service, client.address)
    if (address === undefined) return undefined
    return candidates.find((candidate) =>
      candidate.downloadClientId !== undefined &&
      withoutRpcPath(client.service, this.addresses?.get(candidate.downloadClientId)) === address
    )
  }

  /**
   * It leaves alone what its ignored list names: a hash, a category or, in qBittorrent, a tag (it
   * doesn't look at Transmission's labels).
   */
  private ignores(torrent: SeedingTorrent, service: DownloadClientService) {
    return (this.settings.ignoredDownloads ?? []).some((entry) =>
      sameId(entry, torrent.hash) || sameId(entry, torrent.category ?? "") ||
      (service === "qbittorrent" && tagsOf(torrent).some((tag) => sameId(tag, entry)))
    )
  }

  /**
   * When it takes each finished torrent (`ShouldCleanDownload`): once its ratio is reached (after the
   * minimum seed time), or its maximum seed time, at the first run after that. A torrent it leaves
   * alone (ignored, no rule Quai can be sure of, Stop on a stopped one, a stopped one not due yet, in
   * Transmission one paused by hand) isn't listed. The date assumes the torrent keeps seeding.
   */
  seedCleanups<T extends SeedingTorrent>({ client, nextRunAt, now, torrents }: {
    /** The download client the torrents are in: Cleanuparr's rules are read for it. */
    readonly client: CleanedClient
    readonly torrents: ReadonlyArray<T>
    /** Epoch milliseconds of its next run, when scheduled. */
    readonly nextRunAt: number | undefined
    readonly now: number
  }): ReadonlyArray<SeedCleanup<T>> {
    const clientSettings = this.settings.enabled ? this.settingsOf(client) : undefined
    if (clientSettings === undefined) return []
    const firstRun = (at: number) => nextRunAt !== undefined && at <= nextRunAt ? nextRunAt : Math.max(at, now)
    return torrents.flatMap((torrent): ReadonlyArray<SeedCleanup<T>> => {
      if (torrent.progress < 1 || torrent.state === pausedByHand || this.ignores(torrent, client.service)) return []
      const rule = cleaningRule(clientSettings.seedingRules, torrent)
      const cleanupMoment = rule && whenTaken(rule, torrent, now)
      if (rule === undefined || cleanupMoment === undefined) return []
      return [{
        torrent,
        rule,
        ...cleanupMoment,
        at: cleanupMoment.at === undefined ? undefined : firstRun(cleanupMoment.at),
        freesFiles: rule.action === "Delete" && rule.deleteSourceFiles
      }]
    })
  }

  /** The category it gives torrents no hardlink holds, when it does: their files aren't in the library. */
  unlinkedCategory(client: CleanedClient): string | undefined {
    const config = this.settingsOf(client)?.unlinkedConfig
    return config?.enabled === true ? config.targetCategory : undefined
  }

  /**
   * Whether a torrent cleaned in `category` had its files to itself and took them with it: the
   * category is the one Cleanuparr gives torrents no hardlink holds, in one of the home's clients, and
   * every seeding rule that covers it deletes with the source files (which rule took it isn't said).
   */
  cleanedAlone(clients: ReadonlyArray<CleanedClient>, category: string | null | undefined): boolean {
    if (!category) return false
    return clients.some((client) => {
      if (!sameId(this.unlinkedCategory(client) ?? "", category)) return false
      const rules = (this.settingsOf(client)?.seedingRules ?? []).filter((rule) =>
        rule.categories.some((covered) => sameId(covered, category))
      )
      return rules.length > 0 && rules.every((rule) => rule.action === "Delete" && rule.deleteSourceFiles)
    })
  }
}
