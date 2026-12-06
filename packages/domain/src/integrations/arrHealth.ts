import { type AlertAction, type AlertSettings, journalSourceNames } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import { type AlertState, alertState, type Raised } from "../alerts/Alerts.ts"
import type { CallRequest, Watch } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import {
  type ArrIndexer,
  indexerAlerts,
  type IndexerFailure,
  indexerFailures,
  type IndexerReadings,
  indexerReads,
  type IndexerStatus,
  indexerStatusReads,
  isIndexerWhat,
  isProwlarrIndexer,
  type Readout
} from "./indexerAlert.ts"
import { type Integration, readJson, readSnapshot, type Snapshot, type WatchContext, watchOf } from "./Integration.ts"

/** One line of an *arr's System > Status page. */
const HealthCheck = Schema.Struct({
  source: Schema.optional(Schema.String),
  type: Schema.String,
  message: Schema.String
})
export const HealthChecks = Schema.Array(HealthCheck)
export type HealthCheck = typeof HealthCheck.Type

export type ArrService = "radarr" | "sonarr" | "prowlarr"

/** `GET /api/v3/health` (`/api/v1/health` on Prowlarr): what each one reports about itself. */
export const healthReads = {
  radarr: { service: "radarr", path: "/api/v3/health", schema: HealthChecks },
  sonarr: { service: "sonarr", path: "/api/v3/health", schema: HealthChecks },
  prowlarr: { service: "prowlarr", path: "/api/v1/health", schema: HealthChecks }
} as const satisfies Record<ArrService, Read<typeof HealthChecks.Type>>

const arrServices: ReadonlyArray<ArrService> = ["radarr", "sonarr", "prowlarr"]

export const arrHealthEverySeconds = 300

export const arrHealthWatchId = (service: ArrService) => `arr-health:${service}`

/** The *arr's levels, lowest first: `ok` and `notice` never alert. */
const levels = ["ok", "notice", "warning", "error"]

/** Each one's API, where its providers are tested. */
const apiBase: Record<ArrService, string> = { radarr: "/api/v3", sonarr: "/api/v3", prowlarr: "/api/v1" }

/**
 * The checks of a provider failing (an indexer, a proxy, a download client), by `source`, and the
 * kind of provider they're about. An *arr marks a provider failing after an error and leaves it out
 * for hours; a test that passes clears it at once, and the check with it.
 */
const testedAgain: Readonly<Record<string, string>> = {
  IndexerStatusCheck: "indexer",
  IndexerLongTermStatusCheck: "indexer",
  IndexerProxyStatusCheck: "indexerproxy",
  DownloadClientStatusCheck: "downloadclient"
}

/** *Test again* on a check: the *arr tests every provider of its kind (`testall`); undefined for any other check. */
export const testAgainCall = (service: ArrService, source: string): CallRequest | undefined => {
  const provider = testedAgain[source]
  return provider === undefined
    ? undefined
    : { service, method: "POST", path: `${apiBase[service]}/${provider}/testall` }
}

/**
 * The checks an *arr only runs again at its health check, whatever a test said: Prowlarr keeps no
 * failure for a proxy, and tests them live on its own timer (hours) or at startup. Radarr's and
 * Sonarr's indexers and download clients don't need it: a test that passes clears their failure,
 * which runs their check again.
 */
const checkedAtHealthOnly: ReadonlySet<string> = new Set(["IndexerProxyStatusCheck"])

/**
 * The *arr whose health check runs again after *Test again* on an alert, in its scope: Prowlarr
 * alone; undefined when its tests suffice.
 */
export const healthCheckedAfter = (scope: string, what: string): ArrService | undefined =>
  scope === "prowlarr" && checkedAtHealthOnly.has(what) ? scope : undefined

/** `CheckHealth`: the *arr runs every health check now, as its System > Tasks does. */
export const checkHealthCall = (service: ArrService): CallRequest => ({
  service,
  method: "POST",
  path: `${apiBase[service]}/command`,
  body: { name: "CheckHealth" }
})

/** A command of an *arr, as it answers when it takes it and when asked how it goes. */
const ArrCommand = Schema.Struct({ id: Schema.Finite, status: Schema.optional(Schema.String) })

/** The command's id, from its answer; undefined when there is none to follow. */
export const commandIdOf = (body: string): number | undefined =>
  Option.getOrUndefined(Option.map(readJson(ArrCommand, body), (command) => command.id))

/** Where a command says how it goes. */
export const commandCall = (service: ArrService, id: number): CallRequest => ({
  service,
  method: "GET",
  path: `${apiBase[service]}/command/${id}`
})

/** Whether a command's answer says it's over (completed, failed, aborted…); an answer Quai can't read isn't. */
export const commandOver = (body: string): boolean =>
  Option.match(readJson(ArrCommand, body), {
    onNone: () => false,
    onSome: (command) => command.status !== undefined && !["queued", "started"].includes(command.status)
  })

const actionsOf = (service: ArrService, check: HealthCheck): ReadonlyArray<AlertAction> =>
  check.source !== undefined && testAgainCall(service, check.source) !== undefined ? ["testAgain"] : []

const reaches = (check: HealthCheck, level: AlertSettings["arrHealth"]["level"]) =>
  levels.indexOf(check.type.toLowerCase()) >= levels.indexOf(level)

/** The checks about indexers left out after failures: those an indexer alert can tell apart. */
const indexerChecks: ReadonlySet<string> = new Set(["IndexerStatusCheck", "IndexerLongTermStatusCheck"])

const isIndexerCheck = (check: HealthCheck) => check.source !== undefined && indexerChecks.has(check.source)

type Level = AlertSettings["arrHealth"]["level"]

/** A check's level as an iPhone's threshold reads it: an error, else a warning. */
const levelOf = (check: HealthCheck): Level => check.type.toLowerCase() === "error" ? "error" : "warning"

/** The highest of some checks' levels; none: a warning. */
const highest = (checks: ReadonlyArray<HealthCheck>): Level =>
  checks.some((check) => levelOf(check) === "error") ? "error" : "warning"

/** Each failing indexer's level: the highest of the indexer checks of the *arrs where it fails. */
const indexerLevels = (
  failures: ReadonlyArray<IndexerFailure>,
  checks: ReadonlyMap<ArrService, ReadonlyArray<HealthCheck>>
): ReadonlyMap<string, Level> => {
  const reporting = new Map<string, Array<HealthCheck>>()
  for (const failure of failures) {
    reporting.set(failure.what, [...(reporting.get(failure.what) ?? []), ...(checks.get(failure.service) ?? [])])
  }
  return new Map([...reporting].map(([what, reported]) => [what, highest(reported)]))
}

/**
 * One check as its *arr's condition, with its level: an alert for the iPhones whose level it
 * reaches. A check is told apart by its `source` (`IndexerStatusCheck`), else by its message.
 */
const raisedOf = (service: ArrService, check: HealthCheck): Raised => {
  const name = journalSourceNames[service]
  return {
    what: check.source ?? check.message,
    title: `${name} reports a problem`,
    detail: check.message,
    over: `${name}: fixed — ${check.message}`,
    actions: actionsOf(service, check),
    measure: { _tag: "Level", level: levelOf(check) }
  }
}

/** Every problem one *arr reports, from warnings up, each its own condition. */
export const arrHealthState = (service: ArrService, checks: ReadonlyArray<HealthCheck>): AlertState =>
  alertState(
    "arrHealth",
    service,
    checks.filter((check) => reaches(check, "warning")).map((check) => raisedOf(service, check))
  )

/** What Quai read last of each *arr: its health, and its indexers with their statuses. */
export interface ArrReadings extends IndexerReadings {
  readonly health: ReadonlyMap<ArrService, ReadonlyArray<HealthCheck>>
}

/** Each check of one *arr from warnings up, the indexer checks told apart from the rest. */
const checksFromWarnings = (checks: ReadonlyArray<HealthCheck>) => {
  const reached = checks.filter((check) => reaches(check, "warning"))
  return { indexer: reached.filter(isIndexerCheck), other: reached.filter((check) => !isIndexerCheck(check)) }
}

/** The scope of the indexer alerts: none of the *arrs', each is about the one it names (`source`). */
export const indexersScope = "indexers"

/**
 * What one *arr's indexer checks become: its own alerts still (lists it doesn't answer), the
 * indexers they're about, or `Unknown` (lists not read yet).
 */
const splitIndexerChecks = (
  service: ArrService,
  checks: ReadonlyArray<HealthCheck>,
  readings: ArrReadings,
  context: { readonly now: number; readonly withProwlarr: boolean }
) => {
  if (checks.length === 0) return { _tag: "Read" as const, failures: [] }
  const failures = indexerFailures(service, readings, context)
  // Lists it doesn't answer: its alert says what it says, as before indexer alerts.
  if (failures._tag === "Unreadable") return { _tag: "Kept" as const }
  // The health a step ahead of the statuses (an indexer just recovered) shows as no failure: nothing until they agree.
  return failures
}

/**
 * The *arr health alerts of every *arr read. With two of them reached or more, an indexer failing
 * is one indexer alert, whichever of Prowlarr, Radarr and Sonarr report it, instead of an alert in
 * each. The indexer alerts are worked out only once every *arr reached has been read, its lists too:
 * while one isn't answering (its *service down* alert says it), or Quai Home has just started, they
 * stay as they are rather than end and start again.
 */
export const arrHealthStates = (
  readings: ArrReadings,
  context: {
    readonly services: ReadonlyArray<string>
    readonly now: number
  }
): ReadonlyArray<AlertState> => {
  const reached = arrServices.filter((service) => context.services.includes(service))
  const grouping = reached.length >= 2
  const withProwlarr = reached.includes("prowlarr")
  const read = reached.filter((service) => readings.health.has(service))
  let complete = read.length === reached.length
  const failures: Array<IndexerFailure> = []
  // Each *arr's indexer checks: an indexer alert's level is the highest of those where it fails.
  const indexerChecks = new Map<ArrService, ReadonlyArray<HealthCheck>>()
  const states = read.flatMap((service) => {
    const checks = checksFromWarnings(readings.health.get(service) ?? [])
    indexerChecks.set(service, checks.indexer)
    const split = grouping
      ? splitIndexerChecks(service, checks.indexer, readings, { now: context.now, withProwlarr })
      : { _tag: "Kept" as const }
    // Its lists not read yet: whether its indexer checks are its own alert or an indexer alert isn't
    // known, so its alerts stay as they are (one kept from before the restart doesn't end and start again).
    if (split._tag === "Unknown") {
      complete = false
      return []
    }
    if (split._tag === "Read") failures.push(...split.failures)
    const kept = split._tag === "Kept" ? checks.indexer : []
    return [alertState("arrHealth", service, [...checks.other, ...kept].map((check) => raisedOf(service, check)))]
  })
  if (!grouping || !complete) return states
  const levels = indexerLevels(failures, indexerChecks)
  const indexers = indexerAlerts(failures).map((raised): Raised => ({
    ...raised,
    measure: { _tag: "Level", level: levels.get(raised.what) ?? "warning" }
  }))
  return [...states, alertState("arrHealth", indexersScope, indexers)]
}

export const isArr = (service: string): service is ArrService =>
  (arrServices as ReadonlyArray<string>).includes(service)

/** Prowlarr first: Radarr's and Sonarr's tests of its indexers go through it. */
const testedFirst: ReadonlyArray<ArrService> = ["prowlarr", "radarr", "sonarr"]

const indexerTests = (arrs: ReadonlyArray<ArrService>, services: ReadonlyArray<string>): ReadonlyArray<CallRequest> =>
  arrs.filter((arr) => services.includes(arr)).map((arr) => ({
    service: arr,
    method: "POST",
    path: `${apiBase[arr]}/indexer/testall`
  }))

/**
 * *Test again* on an alert, in its scope: the calls, in order. On an indexer alert, each *arr
 * reached tests its indexers (Prowlarr first, for one of its own): Radarr and Sonarr don't retry
 * one they left out for hours on their own.
 */
export const testAgainCalls = (
  scope: string,
  what: string,
  services: ReadonlyArray<string>
): ReadonlyArray<CallRequest> => {
  if (scope === indexersScope) {
    if (!isIndexerWhat(what)) return []
    return indexerTests(isProwlarrIndexer(what) ? testedFirst : ["radarr", "sonarr"], services)
  }
  const call = isArr(scope) ? testAgainCall(scope, what) : undefined
  return call === undefined ? [] : [call]
}

export const arrIndexerStatusWatchId = (service: ArrService) => `arr-indexer-status:${service}`
export const arrIndexersWatchId = (service: ArrService) => `arr-indexers:${service}`

/** A list's snapshot: its value, `unreadable` for a 404 or a shape Quai can't read, undefined for a passing failure. */
const readout = <A>(read: Read<A>, snapshot: Snapshot): Effect.Effect<Readout<A> | undefined> =>
  Effect.map(readSnapshot(read, snapshot), (value) => {
    if (Option.isSome(value)) return value.value
    return snapshot.status === 200 || snapshot.status === 404 ? "unreadable" : undefined
  })

/** The watches of the *arrs Quai Home reaches: their health, and with two or more their indexers. */
const watchesOf = (context: WatchContext): ReadonlyArray<Watch> => {
  const reached = arrServices.filter((service) => context.services.includes(service))
  // One *arr alone has no other to share an indexer with: its health says it all.
  const indexers = reached.length >= 2
    ? reached.flatMap((service) => [
      watchOf(arrIndexerStatusWatchId(service), indexerStatusReads[service], arrHealthEverySeconds),
      watchOf(arrIndexersWatchId(service), indexerReads[service], arrHealthEverySeconds)
    ])
    : []
  return [
    ...reached.map((service) => watchOf(arrHealthWatchId(service), healthReads[service], arrHealthEverySeconds)),
    ...indexers
  ]
}

/**
 * What Radarr, Sonarr and Prowlarr report on their System > Status page, every 5 minutes while the
 * alert is on, with their indexers and statuses to tell which indexer a check is about. Each answer
 * is kept: a reading of one *arr completes the others'.
 */
export const arrHealth = Effect.sync(() => {
  const health = new Map<ArrService, ReadonlyArray<HealthCheck>>()
  const statuses = new Map<ArrService, Readout<ReadonlyArray<IndexerStatus>>>()
  const indexers = new Map<ArrService, Readout<ReadonlyArray<ArrIndexer>>>()
  const readings: ArrReadings = { health, statuses, indexers }

  /** Keeps what the snapshot says; false when it isn't one of these watches. */
  const remember = (snapshot: Snapshot) =>
    Effect.gen(function*() {
      const service = snapshot.watch.service
      if (!isArr(service)) return false
      const id = snapshot.watch.id
      if (id === arrHealthWatchId(service)) {
        const checks = yield* readSnapshot(healthReads[service], snapshot)
        // Not answering: what it said before no longer holds, and its alerts stay as they are.
        if (Option.isSome(checks)) health.set(service, checks.value)
        else health.delete(service)
        return true
      }
      if (id === arrIndexerStatusWatchId(service)) {
        keep(statuses, service, yield* readout(indexerStatusReads[service], snapshot))
        return true
      }
      if (id === arrIndexersWatchId(service)) {
        keep(indexers, service, yield* readout(indexerReads[service], snapshot))
        return true
      }
      return false
    })

  const integration: Integration = {
    service: "quai",
    alertWatcher: {
      watches: (context) => context.alerts.arrHealth.enabled ? watchesOf(context) : [],
      read: (snapshot, context) =>
        Effect.map(remember(snapshot), (known) =>
          known
            ? arrHealthStates(readings, {
              services: context.services,
              now: context.now
            })
            : []),
      failed: (watch) =>
        Effect.sync(() => {
          if (isArr(watch.service) && watch.id === arrHealthWatchId(watch.service)) health.delete(watch.service)
          return []
        })
    },
    actions: {}
  }
  return integration
})

const keep = <A>(map: Map<ArrService, A>, service: ArrService, value: A | undefined) => {
  if (value !== undefined) map.set(service, value)
}
