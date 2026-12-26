import {
  type HomeOffline,
  type OtherIndexer,
  say,
  TrackerActionFailed,
  type TrackerDownload,
  type TrackerId
} from "@quai/api"
import { Clock, Data, Effect, Option, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { type CallRequest, type HomeDocuments, toOffline } from "../home/HomeLink.ts"
import type { HomeReads } from "../home/HomeReads.ts"
import { indexerTests } from "../integrations/arrHealth.ts"
import {
  indexerName,
  indexerState,
  type IndexerStatus,
  type ProwlarrIndexer,
  prowlarrIndexersRead,
  prowlarrIndexerStatusRead
} from "../integrations/indexerAlert.ts"
import type { Journal } from "../journal/Journal.ts"
import { trackerOfDefinition } from "./All.ts"
import { siteOfUrl } from "./TrackerDownloads.ts"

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
const noRatio = (indexer: ProwlarrIndexer, followed: ReadonlyArray<TrackerId>): OtherIndexer["noRatio"] => {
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
    /** A private one's downloads (GLOSSARY: Tracker downloads); absent when they can't be told. */
    readonly downloadsOf?: (indexer: ProwlarrIndexer) => ReadonlyArray<TrackerDownload>
  }
): ReadonlyArray<OtherIndexer> => {
  const rank = (indexer: ProwlarrIndexer) => indexer.priority ?? Number.MAX_SAFE_INTEGER
  return indexers.filter((indexer) => !context.shown.includes(indexer.id))
    .sort((left, right) => rank(left) - rank(right))
    .map((indexer): OtherIndexer => {
      const kind = kindOf(indexer)
      const why = noRatio(indexer, context.followed)
      const state = indexerState(indexer, statuses, context.now)
      return {
        id: indexer.id,
        name: indexerName(indexer),
        ...(kind === undefined ? {} : { kind }),
        ...(why === undefined ? {} : { noRatio: why }),
        ...(state === undefined ? {} : { indexerState: state }),
        ...(context.downloadsOf === undefined || kind !== "private"
          ? {}
          : { downloads: context.downloadsOf(indexer) })
      }
    })
}

/** The sites an indexer searches, by its addresses: those its torrents announce to. */
export const sitesOfIndexer = (indexer: ProwlarrIndexer | undefined): ReadonlyArray<string> =>
  (indexer?.indexerUrls ?? []).flatMap((url) => {
    const site = siteOfUrl(url)
    return site === undefined ? [] : [site]
  })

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
    if (Option.isNone(indexers)) {
      return yield* Effect.fail(refused(say({ en: "Prowlarr didn't answer", fr: "Prowlarr n'a pas répondu" })))
    }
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
    if (Option.isNone(body)) {
      return yield* Effect.fail(refused(say({
        en: "Prowlarr answered something Quai can't read",
        fr: "Prowlarr a répondu quelque chose que Quai ne sait pas lire"
      })))
    }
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
      () =>
        refused(
          say({ en: "Prowlarr has no indexer for this tracker", fr: "Prowlarr n'a pas d'indexeur pour ce tracker" })
        )
    ),
    (found) => switchIndexer(services, found, enable, refused)
  )

const actionFailed = (message: string) => new TrackerActionFailed({ message })

/** Any indexer of Prowlarr, by its id; not found when Prowlarr has none. */
const indexerById = (reads: HomeReads["Service"], id: number) =>
  findIndexer<TrackerActionFailed | HttpApiError.NotFound>(
    reads,
    (indexers) => indexers.find((each) => each.id === id),
    actionFailed,
    () => new HttpApiError.NotFound()
  )

/** Enables any indexer of Prowlarr, by its id. */
export const enableIndexer = (services: Services, id: number) =>
  Effect.flatMap(indexerById(services.reads, id), (found) => switchIndexer(services, found, true, actionFailed))

const decodeTests = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Struct({
  id: Schema.Number,
  isValid: Schema.Boolean,
  validationFailures: Schema.optional(Schema.Array(Schema.Struct({ errorMessage: Schema.optional(Schema.String) })))
}))))

/**
 * Why this indexer failed Prowlarr's `testall`, undefined when it passed: its answer is a 400 as
 * soon as any indexer fails, with the result of each. `refusal`, the answer in words, names the
 * first one failing: said only when the answer isn't tests' results (Prowlarr in trouble).
 */
export const testFailure = (body: string | undefined, id: number, refusal: string): string | undefined => {
  const results = Option.getOrUndefined(decodeTests(body ?? ""))
  if (results === undefined) return refusal
  const result = results.find((each) => each.id === id)
  if (result === undefined) {
    return say({ en: "Prowlarr gave no result for it", fr: "Prowlarr n'a donné aucun résultat pour lui" })
  }
  return result.isValid ? undefined : result.validationFailures?.[0]?.errorMessage ??
    say({ en: "Prowlarr didn't say why", fr: "Prowlarr n'a pas dit pourquoi" })
}

class TestRefused extends Data.TaggedError("TestRefused")<{
  readonly message: string
  readonly body: string | undefined
}> {}

/**
 * How long the tests may take: each asks every indexer, and a failing one is often a slow one.
 * Together under the minute the app waits: Radarr and Sonarr test at the same time, after Prowlarr.
 */
const prowlarrTestTimeoutMs = 35_000
const otherTestTimeoutMs = 15_000

/**
 * *Test again* on an indexer: Prowlarr tests every indexer, then Radarr and Sonarr theirs once this
 * one passed, as they left it out on their own. What they say of the others isn't its failure.
 */
export const testIndexerAgain = (
  { journal, reads }: { readonly reads: HomeReads["Service"]; readonly journal: Journal["Service"] },
  id: number
) =>
  Effect.gen(function*() {
    const { indexer } = yield* indexerById(reads, id)
    const test = (call: CallRequest, timeoutMs: number) =>
      reads.write(call, (message, body) => new TestRefused({ message, body }), { timeoutMs })
    const [prowlarr, ...others] = indexerTests(yield* reads.services)
    if (prowlarr === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
    yield* journal.outcome(
      {
        level: "info",
        source: "prowlarr",
        kind: "indexer.testAgain",
        text: say({
          en: `Tested again: ${indexerName(indexer)}`,
          fr: `Testé de nouveau\u00a0: ${indexerName(indexer)}`
        })
      },
      Effect.gen(function*() {
        const failure = yield* test(prowlarr, prowlarrTestTimeoutMs).pipe(
          Effect.as(undefined),
          Effect.catchTag("TestRefused", ({ body, message }) => Effect.succeed(testFailure(body, id, message)))
        )
        if (failure !== undefined) return yield* Effect.fail(actionFailed(failure))
        yield* Effect.forEach(
          others,
          (call) =>
            Effect.catchTag(
              test(call, otherTestTimeoutMs),
              "TestRefused",
              ({ message }) => Effect.logDebug(`${call.service} tested its indexers: ${message}`)
            ),
          { concurrency: "unbounded", discard: true }
        )
      })
    )
  })
