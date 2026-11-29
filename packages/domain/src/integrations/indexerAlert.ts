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

/** One indexer of an *arr, with only the setting that says where it comes from (`baseUrl`). */
const ArrIndexer = Schema.Struct({
  id: Schema.Number,
  name: Schema.optional(Schema.NullOr(Schema.String)),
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

/** `GET /indexer`: their names, and on Radarr and Sonarr which Prowlarr indexer each one is. */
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

/** One indexer failing in one *arr, as the Prowlarr indexer it is. */
export interface MirroredFailure {
  readonly prowlarrId: number
  readonly name: string
  readonly service: ArrService
}

/**
 * Which of an *arr's failing indexers are Prowlarr's (`mirrored`), and whether it has failing ones of
 * its own; `unknown` until its lists are read, `unreadable` when they can't be.
 */
export type IndexerFailures =
  | { readonly _tag: "Read"; readonly own: boolean; readonly mirrored: ReadonlyArray<MirroredFailure> }
  | { readonly _tag: "Unknown" }
  | { readonly _tag: "Unreadable" }

/** Left out now: an *arr retries an indexer once its `disabledTill` is past, and a success clears it. */
const isFailing = (status: IndexerStatus, now: number) =>
  typeof status.disabledTill === "string" && Date.parse(status.disabledTill) > now

/**
 * The Prowlarr indexer an indexer of Radarr or Sonarr is: Prowlarr syncs each as a Torznab or
 * Newznab indexer whose `baseUrl` ends with its own id (`http://prowlarr:9696/12/`).
 */
export const prowlarrIdOf = (indexer: ArrIndexer, prowlarrIds: ReadonlySet<number>): number | undefined => {
  const baseUrl = indexer.fields?.find((field) => field.name === "baseUrl")?.value
  const id = typeof baseUrl === "string" ? /\/(\d+)\/?$/.exec(baseUrl)?.[1] : undefined
  return id !== undefined && prowlarrIds.has(Number(id)) ? Number(id) : undefined
}

/** Prowlarr names a synced indexer `C411 (Prowlarr)`: its own name, when Prowlarr's list doesn't give it. */
const bareName = (name: string) => name.replace(/ \(Prowlarr\)$/, "")

const listsOf = (service: ArrService, readings: IndexerReadings) => {
  const lists = [readings.statuses.get(service), readings.indexers.get(service), readings.indexers.get("prowlarr")]
  if (lists.includes("unreadable")) return "unreadable" as const
  const [statuses, indexers, prowlarrIndexers] = lists
  if (statuses === undefined || indexers === undefined || prowlarrIndexers === undefined) return undefined
  return {
    statuses: statuses as ReadonlyArray<IndexerStatus>,
    indexers: indexers as ReadonlyArray<ArrIndexer>,
    prowlarrIndexers: prowlarrIndexers as ReadonlyArray<ArrIndexer>
  }
}

/** The indexers one *arr leaves out now, told apart: Prowlarr's, or its own. */
export const indexerFailures = (service: ArrService, readings: IndexerReadings, now: number): IndexerFailures => {
  const lists = listsOf(service, readings)
  if (lists === "unreadable") return { _tag: "Unreadable" }
  if (lists === undefined) return { _tag: "Unknown" }
  const prowlarrNames = new Map(lists.prowlarrIndexers.map((indexer) => [indexer.id, indexer.name ?? ""]))
  const prowlarrIds = new Set(prowlarrNames.keys())
  const byId = new Map(lists.indexers.map((indexer) => [indexer.id, indexer]))
  let own = false
  const mirrored: Array<MirroredFailure> = []
  for (const status of lists.statuses) {
    const indexer = byId.get(status.indexerId)
    // An indexer since deleted keeps its status for a while: nothing to say about it.
    if (indexer === undefined || !isFailing(status, now)) continue
    const prowlarrId = service === "prowlarr" ? indexer.id : prowlarrIdOf(indexer, prowlarrIds)
    if (prowlarrId === undefined) own = true
    else {
      const name = prowlarrNames.get(prowlarrId) || bareName(indexer.name ?? "") || `Indexer ${prowlarrId}`
      mirrored.push({ prowlarrId, name, service })
    }
  }
  return { _tag: "Read", own, mirrored }
}

/** The *arrs in the order they're named: Prowlarr, where the indexer is, first. */
const order: ReadonlyArray<ArrService> = ["prowlarr", "radarr", "sonarr"]

/** "Radarr", "Radarr and Sonarr", "Prowlarr, Radarr and Sonarr". */
const listed = (services: ReadonlyArray<ArrService>) => {
  const names = services.map((service) => journalSourceNames[service])
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

/** What tells an indexer alert apart in Prowlarr's scope: the Prowlarr indexer's id. */
export const indexerWhat = (prowlarrId: number) => `indexer:${prowlarrId}`

export const isIndexerWhat = (what: string) => /^indexer:\d+$/.test(what)

/** Its text: where it fails. Prowlarr reaching it while the others can't is their own backoff, or their way to Prowlarr. */
const detailOf = (services: ReadonlyArray<ArrService>) =>
  services.includes("prowlarr")
    ? `Unavailable in ${listed(services)}`
    : `${listed(services)} can't reach it through Prowlarr`

/**
 * The indexer alerts: one per Prowlarr indexer failing, whichever *arrs report it. It lasts as long
 * as one of them leaves it out: Radarr and Sonarr keep their own backoff after Prowlarr recovers.
 */
export const indexerAlerts = (failures: ReadonlyArray<MirroredFailure>): ReadonlyArray<Raised> => {
  const byIndexer = new Map<number, { name: string; services: Set<ArrService> }>()
  for (const failure of failures) {
    const entry = byIndexer.get(failure.prowlarrId) ?? { name: failure.name, services: new Set<ArrService>() }
    if (failure.service === "prowlarr") entry.name = failure.name
    entry.services.add(failure.service)
    byIndexer.set(failure.prowlarrId, entry)
  }
  return [...byIndexer].sort(([left], [right]) => left - right).map(([prowlarrId, entry]) => ({
    what: indexerWhat(prowlarrId),
    title: `${entry.name} is failing`,
    detail: detailOf(order.filter((service) => entry.services.has(service))),
    over: `${entry.name} works again`,
    actions: ["testAgain"]
  }))
}
