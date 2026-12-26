import { type IndexerState, say } from "@quai/api"
import { Schema } from "effect"
import type { Raised } from "../alerts/Alerts.ts"
import type { Read } from "../home/HomeReads.ts"

// Only Prowlarr says which indexer it leaves out: Radarr 7 and Sonarr 4 no longer answer
// `/indexerstatus`, and their `/indexer` holds no status. Their own health check (Indexers
// unavailable due to failures) stays their alert.

/** One line of Prowlarr's `/indexerstatus`: an indexer it has had failures with. */
const IndexerStatus = Schema.Struct({
  indexerId: Schema.Number,
  disabledTill: Schema.optional(Schema.NullOr(Schema.String)),
  /** The first failure of the streak; a success clears it. */
  initialFailure: Schema.optional(Schema.NullOr(Schema.String))
})
export const IndexerStatuses = Schema.Array(IndexerStatus)
export type IndexerStatus = typeof IndexerStatus.Type

/**
 * One indexer of Prowlarr, with only what Quai reads of it: its name, its definition (which tracker
 * it is), its `priority` (1 first), whether it is enabled, and what kind of site it searches.
 */
const ProwlarrIndexer = Schema.Struct({
  id: Schema.Number,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  definitionName: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Schema.Number)),
  /** False: disabled, Prowlarr doesn't search it nor sync it. */
  enable: Schema.optional(Schema.Boolean),
  /** "public", "semiPrivate", "private". */
  privacy: Schema.optional(Schema.NullOr(Schema.String)),
  /** "torrent", "usenet". */
  protocol: Schema.optional(Schema.NullOr(Schema.String)),
  /** The site's addresses, the one used first: what tells the torrents grabbed from it. */
  indexerUrls: Schema.optional(Schema.NullOr(Schema.Array(Schema.String)))
})
export const ProwlarrIndexers = Schema.Array(ProwlarrIndexer)
export type ProwlarrIndexer = typeof ProwlarrIndexer.Type

/** `GET /indexerstatus`: the indexers Prowlarr leaves out after failures, and until when. */
export const prowlarrIndexerStatusRead = {
  service: "prowlarr",
  path: "/api/v1/indexerstatus",
  schema: IndexerStatuses
} as const satisfies Read<typeof IndexerStatuses.Type>

/** `GET /indexer`: Prowlarr's indexers. */
export const prowlarrIndexersRead = {
  service: "prowlarr",
  path: "/api/v1/indexer",
  schema: ProwlarrIndexers
} as const satisfies Read<typeof ProwlarrIndexers.Type>

/** What Quai read of a list: absent until read, `unreadable` when Prowlarr doesn't answer it (404, or a shape Quai can't read). */
export type Readout<A> = A | "unreadable"

/** What Prowlarr said last about its indexers. */
export interface IndexerReadings {
  readonly statuses?: Readout<ReadonlyArray<IndexerStatus>> | undefined
  readonly indexers?: Readout<ReadonlyArray<ProwlarrIndexer>> | undefined
}

/** One indexer Prowlarr leaves out now (`what`: `prowlarr-<id>`). */
export interface IndexerFailure {
  readonly what: string
  readonly name: string
}

/** The indexers Prowlarr leaves out now; `Unknown` until its lists are read, `Unreadable` when they can't be. */
export type IndexerFailures =
  | { readonly _tag: "Read"; readonly failures: ReadonlyArray<IndexerFailure> }
  | { readonly _tag: "Unknown" }
  | { readonly _tag: "Unreadable" }

const epochOf = (date: string | null | undefined): number | undefined => {
  const at = typeof date === "string" ? Date.parse(date) : Number.NaN
  return Number.isNaN(at) ? undefined : at
}

/** Until when Prowlarr leaves it out: it retries an indexer once that is past, and a success clears it. */
const leftOutUntilOf = (status: IndexerStatus | undefined, now: number): number | undefined => {
  const until = epochOf(status?.disabledTill)
  return until !== undefined && until > now ? until : undefined
}

/** An indexer's name, as Prowlarr has it. */
export const indexerName = (indexer: ProwlarrIndexer): string => indexer.name || "An indexer"

/** GLOSSARY: Indexer state. Undefined for an enabled one while Prowlarr's statuses aren't known. */
export const indexerState = (
  indexer: ProwlarrIndexer,
  statuses: ReadonlyArray<IndexerStatus> | undefined,
  now: number
): IndexerState | undefined => {
  if (indexer.enable === false) return { state: "disabled" }
  if (statuses === undefined) return undefined
  const status = statuses.find((each) => each.indexerId === indexer.id)
  const leftOutUntil = leftOutUntilOf(status, now)
  if (leftOutUntil === undefined) return { state: "works" }
  const failingSince = epochOf(status?.initialFailure)
  return { state: "failing", ...(failingSince === undefined ? {} : { failingSince }), leftOutUntil }
}

/** An indexer alert's `what`: the Prowlarr indexer's id. */
export const indexerWhat = (id: number) => `prowlarr-${id}`

export const isIndexerWhat = (what: string) => /^prowlarr-\d+$/.test(what)

/** The indexers Prowlarr leaves out now. */
export const indexerFailures = (readings: IndexerReadings, now: number): IndexerFailures => {
  const { indexers, statuses } = readings
  if (statuses === "unreadable" || indexers === "unreadable") return { _tag: "Unreadable" }
  if (statuses === undefined || indexers === undefined) return { _tag: "Unknown" }
  // From the indexers, not the statuses: one since deleted keeps its status for a while.
  const failures = indexers.flatMap((indexer): ReadonlyArray<IndexerFailure> =>
    indexerState(indexer, statuses, now)?.state === "failing"
      ? [{ what: indexerWhat(indexer.id), name: indexerName(indexer) }]
      : []
  )
  return { _tag: "Read", failures }
}

/**
 * The indexer alerts: one per indexer Prowlarr leaves out, by id. It lasts until Prowlarr uses it
 * again; Radarr's and Sonarr's own backoff, if any, is their health alert.
 */
export const indexerAlerts = (failures: ReadonlyArray<IndexerFailure>): ReadonlyArray<Raised> =>
  [...failures].sort((left, right) => left.what.localeCompare(right.what, "en", { numeric: true })).map((
    failure
  ) => ({
    what: failure.what,
    title: say({ en: `${failure.name} is failing`, fr: `${failure.name} est en échec` }),
    detail: say({ en: "Unavailable in Prowlarr", fr: "Indisponible dans Prowlarr" }),
    over: say({ en: `${failure.name} works again`, fr: `${failure.name} fonctionne de nouveau` }),
    source: "prowlarr",
    actions: ["testAgain"]
  }))
