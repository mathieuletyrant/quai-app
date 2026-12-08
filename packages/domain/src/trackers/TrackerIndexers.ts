import type { HomeOffline, TrackerId } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import { type HomeDocuments, toOffline } from "../home/HomeLink.ts"
import type { HomeReads } from "../home/HomeReads.ts"
import { type ProwlarrIndexer, prowlarrIndexersRead } from "../integrations/indexerAlert.ts"
import { trackerOfDefinition } from "./All.ts"

// What Quai disabled, kept at home: `trackers/disabled/<tracker>` ({ at }). Only a tracker Quai
// disabled is a Ratio back: one disabled by hand stays as the user left it.

const disabledPrefix = "trackers/disabled/"
const disabledKey = (tracker: TrackerId) => `${disabledPrefix}${tracker}`
const decodeDisabled = Schema.decodeUnknownOption(Schema.Struct({ at: Schema.Finite }))

/** The trackers Quai disabled, and when (epoch milliseconds). */
export const disabledByQuai = (documents: HomeDocuments["Service"]) =>
  Effect.map(
    Effect.mapError(documents.list(disabledPrefix), toOffline),
    (found) =>
      new Map(found.flatMap((document) =>
        Option.toArray(
          Option.map(
            decodeDisabled(document.value),
            ({ at }): [TrackerId, number] => [document.key.slice(disabledPrefix.length), at]
          )
        )
      ))
  )

/** Prowlarr's indexers, None when Quai Home doesn't reach Prowlarr or it didn't answer. */
export const prowlarrIndexers = (reads: HomeReads["Service"]) =>
  Effect.map(
    reads.all({ prowlarr: prowlarrIndexersRead }),
    ({ values }) => values.prowlarr
  )

/** The tracker's indexer in Prowlarr: the first one its adapter recognizes. */
export const indexerOf = (tracker: TrackerId, indexers: ReadonlyArray<ProwlarrIndexer>): ProwlarrIndexer | undefined =>
  indexers.find((indexer) =>
    indexer.definitionName != null && trackerOfDefinition(indexer.definitionName)?.id === tracker
  )

const decodeObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))

/** Prowlarr's indexer as it answered, with only `enable` changed: every other field goes back as it came. */
export const withEnable = (answered: string, enable: boolean): Option.Option<Record<string, unknown>> =>
  Option.map(decodeObject(answered), (indexer) => ({ ...indexer, enable }))

/**
 * Enables or disables the tracker's indexer in Prowlarr: read whole, `enable` changed, written back,
 * then Prowlarr's sync to Radarr and Sonarr. What Quai disabled is remembered (Ratio back), and
 * forgotten once enabled again, however it was. `refused` says why it couldn't.
 */
export const setIndexerEnabled = <E>(
  services: { readonly reads: HomeReads["Service"]; readonly documents: HomeDocuments["Service"] },
  tracker: TrackerId,
  enable: boolean,
  refused: (message: string) => E
): Effect.Effect<void, E | HomeOffline> =>
  Effect.gen(function*() {
    const { documents, reads } = services
    const indexers = yield* prowlarrIndexers(reads)
    if (Option.isNone(indexers)) return yield* Effect.fail(refused("Prowlarr didn't answer"))
    const indexer = indexerOf(tracker, indexers.value)
    if (indexer === undefined) return yield* Effect.fail(refused("Prowlarr has no indexer for this tracker"))
    const path = `/api/v1/indexer/${indexer.id}`
    const answered = yield* reads.write({ service: "prowlarr", method: "GET", path }, refused)
    const body = withEnable(answered, enable)
    if (Option.isNone(body)) return yield* Effect.fail(refused("Prowlarr answered something Quai can't read"))
    yield* reads.write({ service: "prowlarr", method: "PUT", path, body: body.value }, refused)
    // Remembered as soon as Prowlarr took it: a sync that fails after leaves the indexer disabled,
    // and without this Quai would take it for one disabled by hand (no Ratio back).
    const at = yield* Clock.currentTimeMillis
    yield* Effect.mapError(
      enable ? documents.delete(disabledKey(tracker)) : documents.put(disabledKey(tracker), { at }),
      toOffline
    )
    yield* reads.write(
      { service: "prowlarr", method: "POST", path: "/api/v1/command", body: { name: "ApplicationIndexerSync" } },
      refused
    )
  })
