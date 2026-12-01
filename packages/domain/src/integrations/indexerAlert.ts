import { journalSourceNames } from "@quai/api"
import { Schema } from "effect"
import type { Raised } from "../alerts/Alerts.ts"
import type { Read } from "../home/HomeReads.ts"
import type { ArrService } from "./arrHealth.ts"

/** One line of `/indexerstatus`: an indexer the *arr has had failures with. */
const IndexerStatus = Schema.Struct({
  indexerId: Schema.Number,
  disabledTill: Schema.optional(Schema.NullOr(Schema.String))
})
export const IndexerStatuses = Schema.Array(IndexerStatus)
export type IndexerStatus = typeof IndexerStatus.Type

/**
 * One indexer of an *arr, with only what says which indexer it is (`baseUrl` among its settings,
 * Prowlarr's `definitionName`), its `priority` (1 first) and whether it is enabled.
 */
const ArrIndexer = Schema.Struct({
  id: Schema.Number,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  implementation: Schema.optional(Schema.NullOr(Schema.String)),
  definitionName: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Schema.Number)),
  /** False: disabled, Radarr and Sonarr don't search it. */
  enable: Schema.optional(Schema.Boolean),
  fields: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.optional(Schema.Unknown) })))
})
export const ArrIndexers = Schema.Array(ArrIndexer)
export type ArrIndexer = typeof ArrIndexer.Type

const apiBase: Record<ArrService, string> = { radarr: "/api/v3", sonarr: "/api/v3", prowlarr: "/api/v1" }

/** `GET /indexerstatus`: the indexers each *arr leaves out after failures, and until when. */
export const indexerStatusReads = {
  radarr: { service: "radarr", path: `${apiBase.radarr}/indexerstatus`, schema: IndexerStatuses },
  sonarr: { service: "sonarr", path: `${apiBase.sonarr}/indexerstatus`, schema: IndexerStatuses },
  prowlarr: { service: "prowlarr", path: `${apiBase.prowlarr}/indexerstatus`, schema: IndexerStatuses }
} as const satisfies Record<ArrService, Read<typeof IndexerStatuses.Type>>

/** `GET /indexer`: their names, and where each one searches (on Radarr and Sonarr, which Prowlarr indexer it is). */
export const indexerReads = {
  radarr: { service: "radarr", path: `${apiBase.radarr}/indexer`, schema: ArrIndexers },
  sonarr: { service: "sonarr", path: `${apiBase.sonarr}/indexer`, schema: ArrIndexers },
  prowlarr: { service: "prowlarr", path: `${apiBase.prowlarr}/indexer`, schema: ArrIndexers }
} as const satisfies Record<ArrService, Read<typeof ArrIndexers.Type>>

/** What Quai read of a list: absent until read, `unreadable` when the *arr doesn't answer it (404, or a shape Quai can't read). */
export type Readout<A> = A | "unreadable"

/** What each *arr said last about its indexers. */
export interface IndexerReadings {
  readonly statuses: ReadonlyMap<ArrService, Readout<ReadonlyArray<IndexerStatus>>>
  readonly indexers: ReadonlyMap<ArrService, Readout<ReadonlyArray<ArrIndexer>>>
}

/** One indexer failing in one *arr, as the indexer it is across the *arrs (`what`). */
export interface IndexerFailure {
  readonly what: string
  /** A Prowlarr indexer: Prowlarr's, or synced from it. */
  readonly fromProwlarr: boolean
  readonly name: string
  readonly service: ArrService
}

/** The indexers an *arr leaves out now; `Unknown` until its lists are read, `Unreadable` when they can't be. */
export type IndexerFailures =
  | { readonly _tag: "Read"; readonly failures: ReadonlyArray<IndexerFailure> }
  | { readonly _tag: "Unknown" }
  | { readonly _tag: "Unreadable" }

/** Left out now: an *arr retries an indexer once its `disabledTill` is past, and a success clears it. */
const isFailing = (status: IndexerStatus, now: number) =>
  typeof status.disabledTill === "string" && Date.parse(status.disabledTill) > now

const fieldOf = (indexer: ArrIndexer, name: string) => {
  const value = indexer.fields?.find((field) => field.name === name)?.value
  return typeof value === "string" ? value : undefined
}

/**
 * The Prowlarr indexer an indexer of Radarr or Sonarr is: Prowlarr syncs each as a Torznab or
 * Newznab indexer whose `baseUrl` ends with its own id (`http://prowlarr:9696/12/`).
 */
export const prowlarrIdOf = (indexer: ArrIndexer, prowlarrIds: ReadonlySet<number>): number | undefined => {
  const id = /\/(\d+)\/?$/.exec(fieldOf(indexer, "baseUrl") ?? "")?.[1]
  return id !== undefined && prowlarrIds.has(Number(id)) ? Number(id) : undefined
}

/** FNV-1a, 32 bits, in hex: a short id for what can't go in an alert's id (a URL). */
const shortHash = (text: string) => {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

/**
 * What tells an indexer apart across the *arrs: the Prowlarr indexer's id (`prowlarr-12`), else
 * where it searches (Radarr and Sonarr set up with the same tracker or Jackett feed share a
 * `baseUrl`), else its kind and name.
 */
export const indexerWhat = (
  service: ArrService,
  indexer: ArrIndexer,
  prowlarrIds: ReadonlySet<number> | undefined
): { readonly what: string; readonly fromProwlarr: boolean } => {
  const prowlarrId = service === "prowlarr"
    ? indexer.id
    : prowlarrIds === undefined
    ? undefined
    : prowlarrIdOf(indexer, prowlarrIds)
  if (prowlarrId !== undefined) return { what: `prowlarr-${prowlarrId}`, fromProwlarr: true }
  const baseUrl = fieldOf(indexer, "baseUrl")?.trim().toLowerCase().replace(/\/+$/, "")
  const where = baseUrl === undefined || baseUrl === ""
    ? `${indexer.implementation ?? ""}|${indexer.name ?? ""}`
    : baseUrl
  return { what: `shared-${shortHash(where)}`, fromProwlarr: false }
}

export const isIndexerWhat = (what: string) => /^(prowlarr-\d+|shared-[0-9a-f]{8})$/.test(what)

export const isProwlarrIndexer = (what: string) => what.startsWith("prowlarr-")

/** Prowlarr names a synced indexer `C411 (Prowlarr)`: its own name, when Prowlarr's list doesn't give it. */
const bareName = (name: string) => name.replace(/ \(Prowlarr\)$/, "")

/** The lists an *arr's failures are told from: its statuses and indexers, and Prowlarr's indexers when reached. */
const listsOf = (service: ArrService, readings: IndexerReadings, withProwlarr: boolean) => {
  const prowlarrList = withProwlarr ? readings.indexers.get("prowlarr") : []
  const lists = [readings.statuses.get(service), readings.indexers.get(service), prowlarrList]
  if (lists.includes("unreadable")) return "unreadable" as const
  const [statuses, indexers, prowlarrIndexers] = lists
  if (statuses === undefined || indexers === undefined || prowlarrIndexers === undefined) return undefined
  return {
    statuses: statuses as ReadonlyArray<IndexerStatus>,
    indexers: indexers as ReadonlyArray<ArrIndexer>,
    prowlarrIndexers: withProwlarr ? prowlarrIndexers as ReadonlyArray<ArrIndexer> : undefined
  }
}

/** The indexers one *arr leaves out now, each as the indexer it is across the *arrs. */
export const indexerFailures = (
  service: ArrService,
  readings: IndexerReadings,
  context: { readonly now: number; readonly withProwlarr: boolean }
): IndexerFailures => {
  const lists = listsOf(service, readings, context.withProwlarr)
  if (lists === "unreadable") return { _tag: "Unreadable" }
  if (lists === undefined) return { _tag: "Unknown" }
  const prowlarrNames = new Map(
    lists.prowlarrIndexers?.map((indexer) => [`prowlarr-${indexer.id}`, indexer.name ?? ""])
  )
  const prowlarrIds = lists.prowlarrIndexers && new Set(lists.prowlarrIndexers.map((indexer) => indexer.id))
  const byId = new Map(lists.indexers.map((indexer) => [indexer.id, indexer]))
  const failures = lists.statuses.flatMap((status): ReadonlyArray<IndexerFailure> => {
    const indexer = byId.get(status.indexerId)
    // An indexer since deleted keeps its status for a while: nothing to say about it.
    if (indexer === undefined || !isFailing(status, context.now)) return []
    const { fromProwlarr, what } = indexerWhat(service, indexer, prowlarrIds)
    const name = prowlarrNames.get(what) || bareName(indexer.name ?? "") || "An indexer"
    return [{ what, fromProwlarr, name, service }]
  })
  return { _tag: "Read", failures }
}

/** The *arrs in the order they're named: Prowlarr, where its indexers are, first. */
const order: ReadonlyArray<ArrService> = ["prowlarr", "radarr", "sonarr"]

/** "Radarr", "Radarr and Sonarr", "Prowlarr, Radarr and Sonarr". */
const listed = (services: ReadonlyArray<ArrService>) => {
  const names = services.map((service) => journalSourceNames[service])
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

/** Where it fails. A Prowlarr indexer Prowlarr reaches while the others can't: their own backoff, or their way to Prowlarr. */
const detailOf = (services: ReadonlyArray<ArrService>, fromProwlarr: boolean) =>
  fromProwlarr && !services.includes("prowlarr")
    ? `${listed(services)} can't reach it through Prowlarr`
    : `Unavailable in ${listed(services)}`

interface Grouped {
  name: string
  readonly fromProwlarr: boolean
  readonly services: Set<ArrService>
}

const groupedBy = (failures: ReadonlyArray<IndexerFailure>) => {
  const byIndexer = new Map<string, Grouped>()
  for (const failure of failures) {
    const entry = byIndexer.get(failure.what) ??
      { name: failure.name, fromProwlarr: failure.fromProwlarr, services: new Set<ArrService>() }
    if (failure.service === "prowlarr") entry.name = failure.name
    entry.services.add(failure.service)
    byIndexer.set(failure.what, entry)
  }
  return byIndexer
}

/**
 * The indexer alerts: one per indexer failing, whichever *arrs report it, about Prowlarr when it's
 * Prowlarr's, else the first *arr reporting it. It lasts as long as one of them leaves it out:
 * Radarr and Sonarr keep their own backoff after Prowlarr recovers.
 */
export const indexerAlerts = (failures: ReadonlyArray<IndexerFailure>): ReadonlyArray<Raised> =>
  [...groupedBy(failures)].sort(([left], [right]) => left.localeCompare(right, "en", { numeric: true })).map((
    [what, entry]
  ) => {
    const services = order.filter((service) => entry.services.has(service))
    return {
      what,
      title: `${entry.name} is failing`,
      detail: detailOf(services, entry.fromProwlarr),
      over: `${entry.name} works again`,
      source: entry.fromProwlarr ? "prowlarr" : services[0] ?? "radarr",
      actions: ["testAgain"]
    }
  })
