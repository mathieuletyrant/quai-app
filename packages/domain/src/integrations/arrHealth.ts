import { type AlertAction, type AlertSettings, journalSourceNames } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import { type AlertState, alertState, type Raised } from "../alerts/Alerts.ts"
import type { CallRequest, Watch } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import {
  type ArrIndexer,
  indexerAlerts,
  indexerFailures,
  type IndexerReadings,
  indexerReads,
  type IndexerStatus,
  indexerStatusReads,
  isIndexerWhat,
  type MirroredFailure,
  type Readout
} from "./indexerAlert.ts"
import { type Integration, readSnapshot, type Snapshot, type WatchContext, watchOf } from "./Integration.ts"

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

const actionsOf = (service: ArrService, check: HealthCheck): ReadonlyArray<AlertAction> =>
  check.source !== undefined && testAgainCall(service, check.source) !== undefined ? ["testAgain"] : []

const reaches = (check: HealthCheck, level: AlertSettings["arrHealth"]["level"]) =>
  levels.indexOf(check.type.toLowerCase()) >= levels.indexOf(level)

/** The checks about indexers left out after failures: those an indexer alert can tell apart. */
const indexerChecks: ReadonlySet<string> = new Set(["IndexerStatusCheck", "IndexerLongTermStatusCheck"])

const isIndexerCheck = (check: HealthCheck) => check.source !== undefined && indexerChecks.has(check.source)

/** One check as its *arr's alert. A check is told apart by its `source` (`IndexerStatusCheck`), else by its message. */
const raisedOf = (service: ArrService, check: HealthCheck): Raised => {
  const name = journalSourceNames[service]
  return {
    what: check.source ?? check.message,
    title: `${name} reports a problem`,
    detail: check.message,
    over: `${name}: fixed — ${check.message}`,
    actions: actionsOf(service, check)
  }
}

/** Every problem one *arr reports at the alert's level or above, each its own alert. */
export const arrHealthState = (
  service: ArrService,
  checks: ReadonlyArray<HealthCheck>,
  level: AlertSettings["arrHealth"]["level"]
): AlertState =>
  alertState(
    "arrHealth",
    service,
    checks.filter((check) => reaches(check, level)).map((check) => raisedOf(service, check))
  )

/** What Quai read last of each *arr: its health, and its indexers with their statuses. */
export interface ArrReadings extends IndexerReadings {
  readonly health: ReadonlyMap<ArrService, ReadonlyArray<HealthCheck>>
}

/** What one *arr's indexer checks become: its own alerts still, the Prowlarr indexers they're about, or nothing yet. */
const splitIndexerChecks = (
  service: ArrService,
  checks: ReadonlyArray<HealthCheck>,
  readings: ArrReadings,
  now: number
): { readonly kept: ReadonlyArray<HealthCheck>; readonly mirrored: ReadonlyArray<MirroredFailure> } => {
  if (checks.length === 0) return { kept: [], mirrored: [] }
  const failures = indexerFailures(service, readings, now)
  // Lists it doesn't answer: its alert says what it says, as before indexer alerts.
  if (failures._tag === "Unreadable") return { kept: checks, mirrored: [] }
  // Lists not read yet, or the health a step ahead of them: nothing until they agree.
  if (failures._tag === "Unknown") return { kept: [], mirrored: [] }
  return { kept: failures.own ? checks : [], mirrored: failures.mirrored }
}

/** Each check of one *arr at the level, the indexer checks told apart from the rest. */
const checksAtLevel = (checks: ReadonlyArray<HealthCheck>, level: AlertSettings["arrHealth"]["level"]) => {
  const reached = checks.filter((check) => reaches(check, level))
  return { indexer: reached.filter(isIndexerCheck), other: reached.filter((check) => !isIndexerCheck(check)) }
}

/**
 * The *arr health alerts of every *arr read. With Prowlarr reached, an indexer failing is one indexer
 * alert in Prowlarr's scope, whichever of Prowlarr, Radarr and Sonarr report it, instead of an
 * alert in each. While Prowlarr's health can't be read (it isn't answering: its service down alert
 * says so), Radarr's and Sonarr's failures of its indexers add nothing.
 */
export const arrHealthStates = (
  readings: ArrReadings,
  context: {
    readonly services: ReadonlyArray<string>
    readonly level: AlertSettings["arrHealth"]["level"]
    readonly now: number
  }
): ReadonlyArray<AlertState> => {
  const grouping = context.services.includes("prowlarr")
  const read = arrServices.filter((service) => context.services.includes(service) && readings.health.has(service))
  const mirrored: Array<MirroredFailure> = []
  const raised = new Map<ArrService, ReadonlyArray<Raised>>()
  for (const service of read) {
    const checks = checksAtLevel(readings.health.get(service) ?? [], context.level)
    const split = grouping
      ? splitIndexerChecks(service, checks.indexer, readings, context.now)
      : { kept: checks.indexer, mirrored: [] }
    mirrored.push(...split.mirrored)
    raised.set(service, [...checks.other, ...split.kept].map((check) => raisedOf(service, check)))
  }
  return read.map((service) =>
    alertState(
      "arrHealth",
      service,
      service === "prowlarr" ? [...(raised.get(service) ?? []), ...indexerAlerts(mirrored)] : raised.get(service) ?? []
    )
  )
}

export const isArr = (service: string): service is ArrService =>
  (arrServices as ReadonlyArray<string>).includes(service)

/**
 * *Test again* on an alert: the calls, in order. On an indexer alert, Prowlarr tests its indexers
 * first, then Radarr and Sonarr theirs, which don't retry one they left out for hours on their own.
 */
/** Prowlarr first: Radarr's and Sonarr's tests go through it. */
const testedFirst: ReadonlyArray<ArrService> = ["prowlarr", "radarr", "sonarr"]

export const testAgainCalls = (
  service: ArrService,
  what: string,
  services: ReadonlyArray<string>
): ReadonlyArray<CallRequest> => {
  if (service === "prowlarr" && isIndexerWhat(what)) {
    return testedFirst.filter((arr) => services.includes(arr)).map((arr) => ({
      service: arr,
      method: "POST",
      path: `${apiBase[arr]}/indexer/testall`
    }))
  }
  const call = testAgainCall(service, what)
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

/** The watches of the *arrs Quai Home reaches: their health, and with Prowlarr their indexers. */
const watchesOf = (context: WatchContext): ReadonlyArray<Watch> => {
  const reached = arrServices.filter((service) => context.services.includes(service))
  const indexers = context.services.includes("prowlarr")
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
              level: context.alerts.arrHealth.level,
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
