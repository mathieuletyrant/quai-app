import type { ServiceControl } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import * as ControlId from "../services/ControlId.ts"
import { readJson } from "./Integration.ts"

// Prowlarr's indexers, for the Services screen: each one's switch (its own `enable`), and the
// pause Prowlarr puts on one after failures (`/api/v1/indexerstatus`).

const Indexer = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  enable: Schema.Boolean
})
export type Indexer = typeof Indexer.Type

export const indexersRead: Read<ReadonlyArray<Indexer>> = {
  service: "prowlarr",
  path: "/api/v1/indexer",
  schema: Schema.Array(Indexer)
}

const IndexerStatus = Schema.Struct({
  indexerId: Schema.Number,
  /** Prowlarr's backoff after failures: the indexer searches again from then. */
  disabledTill: Schema.optional(Schema.NullOr(Schema.String))
})
export type IndexerStatus = typeof IndexerStatus.Type

/** The indexers Prowlarr paused after failures. Only those: one never failing has no status. */
export const indexerStatusRead: Read<ReadonlyArray<IndexerStatus>> = {
  service: "prowlarr",
  path: "/api/v1/indexerstatus",
  schema: Schema.Array(IndexerStatus)
}

/** When Prowlarr's pause on an indexer ends, while it is still to come. */
export const pausedUntil = (status: IndexerStatus | undefined, now: number): number | undefined => {
  const till = status?.disabledTill
  if (till === undefined || till === null) return undefined
  const at = Date.parse(till)
  return Number.isNaN(at) || at <= now ? undefined : at
}

/** Turned on and not paused by Prowlarr: Radarr and Sonarr's searches reach it. */
const searching = (control: ServiceControl) => control.on && control.noteUntil === undefined

/**
 * Each indexer's switch, by name. One not searching (turned off, or paused after failures) shows on
 * the Services screen; all of them are on Prowlarr's page.
 */
export const indexerControls = (
  indexers: ReadonlyArray<Indexer>,
  statuses: ReadonlyArray<IndexerStatus>,
  now: number
): ReadonlyArray<ServiceControl> => {
  const statusOf = new Map(statuses.map((status) => [status.indexerId, status]))
  return [...indexers]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((indexer) => {
      const until = pausedUntil(statusOf.get(indexer.id), now)
      return {
        id: ControlId.indexer(indexer.id),
        label: indexer.name,
        on: indexer.enable,
        ...(until === undefined ? {} : { note: "Paused after failures", noteUntil: until }),
        onScreen: !indexer.enable || until !== undefined
      }
    })
}

/** The Services screen's figures: "3 of 5 indexers searching". */
export const indexersSummary = (controls: ReadonlyArray<ServiceControl>) => {
  if (controls.length === 0) return "No indexers"
  const count = controls.filter(searching).length
  return `${count} of ${controls.length} ${controls.length === 1 ? "indexer" : "indexers"} searching`
}

const IndexerDocument = Schema.Record(Schema.String, Schema.Unknown)

/**
 * Turns one indexer on or off: Prowlarr takes the whole indexer back, so it is read again (not
 * from a kept answer), its `enable` changed and the rest sent as it came. Gives its name, for the
 * journal; nothing is sent when it already is as asked.
 */
export const setIndexer = <E>(
  reads: HomeReads["Service"],
  indexerId: number,
  on: boolean,
  refused: (message: string) => E
) =>
  Effect.gen(function*() {
    const path = `/api/v1/indexer/${indexerId}`
    const body = yield* reads.write({ service: "prowlarr", method: "GET", path }, refused)
    const document = readJson(IndexerDocument, body)
    if (Option.isNone(document)) return yield* Effect.fail(refused("Prowlarr's indexer can't be read"))
    const name = typeof document.value["name"] === "string" ? document.value["name"] : `Indexer ${indexerId}`
    if (document.value["enable"] === on) return name
    yield* reads.write({ service: "prowlarr", method: "PUT", path, body: { ...document.value, enable: on } }, refused)
    return name
  })
