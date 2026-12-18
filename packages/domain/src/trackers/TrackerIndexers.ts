import type { HomeOffline, OtherIndexer, TrackerId } from "@quai/api"
import { Clock, Data, Effect, Option, Schema } from "effect"
import { type CallRequest, type HomeDocuments, toOffline } from "../home/HomeLink.ts"
import type { HomeReads } from "../home/HomeReads.ts"
import { indexerTests, testedFirst } from "../integrations/arrHealth.ts"
import {
  indexerState,
  type IndexerStatus,
  type ProwlarrIndexer,
  prowlarrIndexersRead,
  prowlarrIndexerStatusRead
} from "../integrations/indexerAlert.ts"
import type { Journal } from "../journal/Journal.ts"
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

/**
 * Prowlarr's indexers with their statuses, each undefined when Quai Home doesn't reach Prowlarr or
 * it didn't answer.
 */
export const prowlarrIndexersAndStatuses = (reads: HomeReads["Service"]) =>
  Effect.map(
    reads.all({ indexers: prowlarrIndexersRead, statuses: prowlarrIndexerStatusRead }),
    ({ values }) => ({
      indexers: Option.getOrUndefined(values.indexers),
      statuses: Option.getOrUndefined(values.statuses)
    })
  )

const trackerOf = (indexer: ProwlarrIndexer): TrackerId | undefined =>
  indexer.definitionName == null ? undefined : trackerOfDefinition(indexer.definitionName)?.id

const kinds = ["public", "semiPrivate", "private"] as const

/** What an indexer searches: Usenet has no ratio, whatever its privacy. */
const kindOf = (indexer: ProwlarrIndexer): OtherIndexer["kind"] =>
  indexer.protocol === "usenet" ? "usenet" : kinds.find((kind) => kind === indexer.privacy)

/** Why an indexer has no ratio: nothing to say of a public one, nor of a second indexer of a tracker followed. */
const noRatio = (indexer: ProwlarrIndexer, followed: ReadonlyArray<TrackerId>): OtherIndexer["ratio"] => {
  const tracker = trackerOf(indexer)
  if (tracker !== undefined) return followed.includes(tracker) ? undefined : "noKey"
  return kindOf(indexer) === "private" ? "notSupported" : undefined
}

/**
 * GLOSSARY: Other indexers. Every indexer of Prowlarr but those whose ratio shows (`shown`, by id),
 * in its priority order.
 */
export const otherIndexers = (
  indexers: ReadonlyArray<ProwlarrIndexer>,
  statuses: ReadonlyArray<IndexerStatus> | undefined,
  context: {
    readonly shown: ReadonlyArray<number>
    readonly followed: ReadonlyArray<TrackerId>
    readonly now: number
  }
): ReadonlyArray<OtherIndexer> => {
  const rank = (indexer: ProwlarrIndexer) => indexer.priority ?? Number.MAX_SAFE_INTEGER
  return indexers.filter((indexer) => !context.shown.includes(indexer.id))
    .sort((left, right) => rank(left) - rank(right))
    .map((indexer): OtherIndexer => {
      const kind = kindOf(indexer)
      const ratio = noRatio(indexer, context.followed)
      const state = indexerState(indexer, statuses, context.now)
      return {
        id: indexer.id,
        name: indexer.name || "An indexer",
        ...(kind === undefined ? {} : { kind }),
        ...(ratio === undefined ? {} : { ratio }),
        ...(state === undefined ? {} : { indexer: state })
      }
    })
}

/** The tracker's indexer in Prowlarr: the first one its adapter recognizes. */
export const indexerOf = (tracker: TrackerId, indexers: ReadonlyArray<ProwlarrIndexer>): ProwlarrIndexer | undefined =>
  indexers.find((indexer) => trackerOf(indexer) === tracker)

const decodeObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))

/** Prowlarr's indexer as it answered, with only `enable` changed: every other field goes back as it came. */
export const withEnable = (answered: string, enable: boolean): Option.Option<Record<string, unknown>> =>
  Option.map(decodeObject(answered), (indexer) => ({ ...indexer, enable }))

interface Services {
  readonly reads: HomeReads["Service"]
  readonly documents: HomeDocuments["Service"]
}

/** An indexer of Prowlarr, and the tracker whose ratio is shown with it: none for its second indexer. */
interface FoundIndexer {
  readonly indexer: ProwlarrIndexer
  readonly tracker: TrackerId | undefined
}

/** The indexer asked for, as Prowlarr lists it now. */
const findIndexer = <E>(
  reads: HomeReads["Service"],
  find: (indexers: ReadonlyArray<ProwlarrIndexer>) => ProwlarrIndexer | undefined,
  refused: (message: string) => E,
  missing: () => E
): Effect.Effect<FoundIndexer, E | HomeOffline> =>
  Effect.gen(function*() {
    const indexers = yield* prowlarrIndexers(reads)
    if (Option.isNone(indexers)) return yield* Effect.fail(refused("Prowlarr didn't answer"))
    const indexer = find(indexers.value)
    if (indexer === undefined) return yield* Effect.fail(missing())
    const tracker = trackerOf(indexer)
    const isItsFirst = tracker !== undefined && indexerOf(tracker, indexers.value) === indexer
    return { indexer, tracker: isItsFirst ? tracker : undefined }
  })

/**
 * Enables or disables an indexer in Prowlarr: read whole, `enable` changed, written back,
 * then Prowlarr's sync to Radarr and Sonarr. What Quai disabled of a tracker is remembered (Ratio
 * back), and forgotten once enabled again, however it was. `refused` says why it couldn't.
 */
const switchIndexer = <E>(
  { documents, reads }: Services,
  { indexer, tracker }: FoundIndexer,
  enable: boolean,
  refused: (message: string) => E
): Effect.Effect<void, E | HomeOffline> =>
  Effect.gen(function*() {
    const path = `/api/v1/indexer/${indexer.id}`
    const answered = yield* reads.write({ service: "prowlarr", method: "GET", path }, refused)
    const body = withEnable(answered, enable)
    if (Option.isNone(body)) return yield* Effect.fail(refused("Prowlarr answered something Quai can't read"))
    yield* reads.write({ service: "prowlarr", method: "PUT", path, body: body.value }, refused)
    // Remembered as soon as Prowlarr took it: a sync that fails after leaves the indexer disabled,
    // and without this Quai would take it for one disabled by hand (no Ratio back).
    if (tracker !== undefined) {
      const at = yield* Clock.currentTimeMillis
      yield* Effect.mapError(
        enable ? documents.delete(disabledKey(tracker)) : documents.put(disabledKey(tracker), { at }),
        toOffline
      )
    }
    yield* reads.write(
      { service: "prowlarr", method: "POST", path: "/api/v1/command", body: { name: "ApplicationIndexerSync" } },
      refused
    )
  })

/** Enables or disables the tracker's indexer in Prowlarr (`switchIndexer`). */
export const setIndexerEnabled = <E>(
  services: Services,
  tracker: TrackerId,
  enable: boolean,
  refused: (message: string) => E
): Effect.Effect<void, E | HomeOffline> =>
  Effect.flatMap(
    findIndexer(
      services.reads,
      (indexers) => indexerOf(tracker, indexers),
      refused,
      () => refused("Prowlarr has no indexer for this tracker")
    ),
    (found) => switchIndexer(services, found, enable, refused)
  )

/** Enables any indexer of Prowlarr, by its id; `missing` when Prowlarr has none. */
export const enableIndexer = <E>(
  services: Services,
  id: number,
  refused: (message: string) => E,
  missing: () => E
): Effect.Effect<void, E | HomeOffline> =>
  Effect.flatMap(
    findIndexer(services.reads, (indexers) => indexers.find((each) => each.id === id), refused, missing),
    (found) => switchIndexer(services, found, true, refused)
  )

const decodeTests = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Struct({
  id: Schema.Number,
  isValid: Schema.Boolean,
  validationFailures: Schema.optional(Schema.Array(Schema.Struct({ errorMessage: Schema.optional(Schema.String) })))
}))))

/**
 * Why this indexer failed Prowlarr's `testall`, undefined when it passed: its answer is a 400 as
 * soon as any indexer fails, with the result of each. `refusal` is what to say when it doesn't say.
 */
export const testFailure = (body: string | undefined, id: number, refusal: string): string | undefined => {
  const result = Option.getOrUndefined(decodeTests(body ?? ""))?.find((each) => each.id === id)
  if (result === undefined) return refusal
  return result.isValid ? undefined : result.validationFailures?.[0]?.errorMessage ?? refusal
}

class TestRefused extends Data.TaggedError("TestRefused")<{
  readonly message: string
  readonly body: string | undefined
}> {}

/**
 * *Test again* on an indexer: Prowlarr tests every indexer, then Radarr and Sonarr theirs once this
 * one passed, as they left it out on their own. What they say of the others isn't its failure.
 */
export const testIndexerAgain = <E>(
  { journal, reads }: { readonly reads: HomeReads["Service"]; readonly journal: Journal["Service"] },
  id: number,
  refused: (message: string) => E,
  missing: () => E
): Effect.Effect<void, E | HomeOffline> =>
  Effect.gen(function*() {
    const { indexer } = yield* findIndexer(
      reads,
      (indexers) => indexers.find((each) => each.id === id),
      refused,
      missing
    )
    const test = (call: CallRequest) => reads.write(call, (message, body) => new TestRefused({ message, body }))
    const [prowlarr, ...others] = indexerTests(testedFirst, yield* reads.services)
    if (prowlarr === undefined) return yield* Effect.fail(missing())
    yield* journal.outcome(
      {
        level: "info",
        source: "prowlarr",
        kind: "indexer.testAgain",
        text: `Tested again: ${indexer.name || "an indexer"}`
      },
      Effect.gen(function*() {
        const failure = yield* test(prowlarr).pipe(
          Effect.as(undefined),
          Effect.catchTag("TestRefused", ({ body, message }) => Effect.succeed(testFailure(body, id, message)))
        )
        if (failure !== undefined) return yield* Effect.fail(refused(failure))
        yield* Effect.forEach(
          others,
          (call) =>
            Effect.catchTag(
              test(call),
              "TestRefused",
              ({ message }) => Effect.logDebug(`${call.service} tested its indexers: ${message}`)
            ),
          { discard: true }
        )
      })
    )
  })
