import { type AlertAction, type AlertSettings, journalSourceNames, say } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import { type AlertState, alertState, type Raised } from "../alerts/Alerts.ts"
import type { CallRequest, Watch } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import {
  indexerAlerts,
  type IndexerFailure,
  indexerFailures,
  type IndexerReadings,
  type IndexerStatus,
  isIndexerWhat,
  type ProwlarrIndexer,
  prowlarrIndexersRead,
  prowlarrIndexerStatusRead,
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

const Version = Schema.Struct({ version: Schema.String })

/** `GET /system/status`, read for its version alone: "6.0.4.10291". */
export const versionReads = {
  radarr: { service: "radarr", path: "/api/v3/system/status", schema: Version, tolerated: true },
  sonarr: { service: "sonarr", path: "/api/v3/system/status", schema: Version, tolerated: true },
  prowlarr: { service: "prowlarr", path: "/api/v1/system/status", schema: Version, tolerated: true }
} as const satisfies Record<ArrService, Read<typeof Version.Type>>

/** One version an *arr knows of itself: `installable` on the latest, when it is later than the one running. */
const Updates = Schema.Array(Schema.Struct({ version: Schema.String, installable: Schema.optional(Schema.Boolean) }))

/** `GET /update`: its recent versions, the latest first. */
export const updatesReads = {
  radarr: { service: "radarr", path: "/api/v3/update", schema: Updates, tolerated: true },
  sonarr: { service: "sonarr", path: "/api/v3/update", schema: Updates, tolerated: true },
  prowlarr: { service: "prowlarr", path: "/api/v1/update", schema: Updates, tolerated: true }
} as const satisfies Record<ArrService, Read<typeof Updates.Type>>

/** The version an *arr can be updated to: its latest, when it says it is later than the one running. */
export const newVersionOf = (updates: typeof Updates.Type): string | undefined =>
  updates[0]?.installable === true ? updates[0].version : undefined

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
 * The provider checks an *arr only runs again at its health check, whatever a test said: Prowlarr
 * keeps no failure for a proxy, and tests them live on its own timer (hours) or at startup. Radarr's
 * and Sonarr's indexers and download clients don't need it: a test that passes clears their failure,
 * which runs their check again.
 */
const checkedAtHealthOnly: ReadonlySet<string> = new Set(["IndexerProxyStatusCheck"])

/**
 * The *arr whose health check runs again after *Test again* on an alert, in its scope: on a check
 * about no provider (a download client it can't talk to, a root folder missing), which it only runs
 * again on its own timer (hours), and on Prowlarr's proxies; undefined when its tests suffice.
 */
export const healthCheckedAfter = (scope: string, what: string): ArrService | undefined => {
  if (!isArr(scope)) return undefined
  if (!Object.hasOwn(testedAgain, what)) return scope
  return scope === "prowlarr" && checkedAtHealthOnly.has(what) ? scope : undefined
}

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

/** Every check offers *Test again*: its providers tested, or the *arr's health check run now. */
const testAgainOffered: ReadonlyArray<AlertAction> = ["testAgain"]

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

/**
 * One check as its *arr's condition, with its level: an alert for the iPhones whose level it
 * reaches. A check is told apart by its `source` (`IndexerStatusCheck`), else by its message.
 */
const raisedOf = (service: ArrService, check: HealthCheck): Raised => {
  const name = journalSourceNames[service]
  return {
    what: check.source ?? check.message,
    title: say({ en: `${name} reports a problem`, fr: `${name} signale un problème` }),
    detail: check.message,
    over: say({ en: `${name}: fixed`, fr: `${name}\u00a0: corrigé` }),
    overDetail: check.message,
    actions: testAgainOffered,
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

/** What Quai read last: each *arr's health, and Prowlarr's indexers with their statuses. */
export interface ArrReadings {
  readonly health: ReadonlyMap<ArrService, ReadonlyArray<HealthCheck>>
  readonly prowlarr: IndexerReadings
}

/** Each check of one *arr from warnings up, the indexer checks told apart from the rest. */
const checksFromWarnings = (checks: ReadonlyArray<HealthCheck>) => {
  const reached = checks.filter((check) => reaches(check, "warning"))
  return { indexer: reached.filter(isIndexerCheck), other: reached.filter((check) => !isIndexerCheck(check)) }
}

/** The scope of the indexer alerts: none of the *arrs', each is about one of Prowlarr's indexers. */
export const indexersScope = "indexers"

/**
 * What Prowlarr's indexer checks become: the indexers they're about, its own alert still (lists it
 * doesn't answer), or `Unknown` (lists not read yet).
 */
const splitIndexerChecks = (checks: ReadonlyArray<HealthCheck>, readings: IndexerReadings, now: number) => {
  if (checks.length === 0) return { _tag: "Read" as const, failures: [] }
  const failures = indexerFailures(readings, now)
  // Lists it doesn't answer: its alert says what it says, as before indexer alerts.
  if (failures._tag === "Unreadable") return { _tag: "Kept" as const }
  // The health a step ahead of the statuses (an indexer just recovered) shows as no failure: nothing until they agree.
  return failures
}

/** Prowlarr's health and indexer alerts; the indexer alerts as they are while its lists aren't read. */
const prowlarrStates = (
  checks: ReturnType<typeof checksFromWarnings>,
  readings: IndexerReadings,
  now: number
): ReadonlyArray<AlertState> => {
  const split = splitIndexerChecks(checks.indexer, readings, now)
  // Not known yet whether its indexer checks are its own alert or indexer alerts: they wait (none
  // starts to end at once), its other checks don't; the indexer alerts stay as they are.
  if (split._tag === "Unknown") {
    return [alertState("arrHealth", "prowlarr", checks.other.map((check) => raisedOf("prowlarr", check)))]
  }
  const failures: ReadonlyArray<IndexerFailure> = split._tag === "Read" ? split.failures : []
  const kept = split._tag === "Kept" ? checks.indexer : []
  // An indexer alert's level: the highest of Prowlarr's indexer checks.
  const level = highest(checks.indexer)
  return [
    alertState("arrHealth", "prowlarr", [...checks.other, ...kept].map((check) => raisedOf("prowlarr", check))),
    alertState(
      "arrHealth",
      indexersScope,
      indexerAlerts(failures).map((raised): Raised => ({ ...raised, measure: { _tag: "Level", level } }))
    )
  ]
}

/**
 * The *arr health alerts of every *arr read. Each check of Radarr and Sonarr is their own alert. An
 * indexer Prowlarr leaves out is an indexer alert, which tells which one: worked out once Prowlarr's
 * health and lists are read, they stay as they are until then (Quai Home just started). Without
 * Prowlarr there is none (one of before, told by Radarr's and Sonarr's lists, ends).
 */
export const arrHealthStates = (
  readings: ArrReadings,
  context: {
    readonly services: ReadonlyArray<string>
    readonly now: number
  }
): ReadonlyArray<AlertState> => {
  const states = arrServices.filter((service) => context.services.includes(service) && readings.health.has(service))
    .flatMap((service) => {
      const checks = readings.health.get(service) ?? []
      return service === "prowlarr"
        ? prowlarrStates(checksFromWarnings(checks), readings.prowlarr, context.now)
        : [arrHealthState(service, checks)]
    })
  return context.services.includes("prowlarr") ? states : [...states, alertState("arrHealth", indexersScope, [])]
}

export const isArr = (service: string): service is ArrService =>
  (arrServices as ReadonlyArray<string>).includes(service)

/** Prowlarr first: Radarr's and Sonarr's tests of its indexers go through it. */
const testedFirst: ReadonlyArray<ArrService> = ["prowlarr", "radarr", "sonarr"]

/** Each *arr reached tests its indexers, in that order. */
export const indexerTests = (services: ReadonlyArray<string>): ReadonlyArray<CallRequest> =>
  testedFirst.filter((arr) => services.includes(arr)).map((arr) => ({
    service: arr,
    method: "POST",
    path: `${apiBase[arr]}/indexer/testall`
  }))

/**
 * *Test again* on an alert, in its scope: the calls, in order. On an indexer alert, each *arr
 * reached tests its indexers, Prowlarr first: Radarr and Sonarr don't retry one they left out for
 * hours on their own.
 */
export const testAgainCalls = (
  scope: string,
  what: string,
  services: ReadonlyArray<string>
): ReadonlyArray<CallRequest> => {
  if (scope === indexersScope) {
    return isIndexerWhat(what) ? indexerTests(services) : []
  }
  const call = isArr(scope) ? testAgainCall(scope, what) : undefined
  return call === undefined ? [] : [call]
}

export const prowlarrIndexerStatusWatchId = "arr-indexer-status:prowlarr"
export const prowlarrIndexersWatchId = "arr-indexers:prowlarr"

/** A list's snapshot: its value, `unreadable` for a 404 or a shape Quai can't read, undefined for a passing failure. */
const readout = <A>(read: Read<A>, snapshot: Snapshot): Effect.Effect<Readout<A> | undefined> =>
  Effect.map(readSnapshot(read, snapshot), (value) => {
    if (Option.isSome(value)) return value.value
    return snapshot.status === 200 || snapshot.status === 404 ? "unreadable" : undefined
  })

/** The watches of the *arrs Quai Home reaches: their health, and Prowlarr's indexers with their statuses. */
const watchesOf = (context: WatchContext): ReadonlyArray<Watch> => {
  const reached = arrServices.filter((service) => context.services.includes(service))
  const indexers = reached.includes("prowlarr")
    ? [
      watchOf(prowlarrIndexerStatusWatchId, prowlarrIndexerStatusRead, arrHealthEverySeconds),
      watchOf(prowlarrIndexersWatchId, prowlarrIndexersRead, arrHealthEverySeconds)
    ]
    : []
  return [
    ...reached.map((service) => watchOf(arrHealthWatchId(service), healthReads[service], arrHealthEverySeconds)),
    ...indexers
  ]
}

/**
 * What Radarr, Sonarr and Prowlarr report on their System > Status page, every 5 minutes while the
 * alert is on, with Prowlarr's indexers and statuses to tell which indexer its check is about. Each
 * answer is kept: a reading of one list completes the others'.
 */
export const arrHealth = Effect.sync(() => {
  const health = new Map<ArrService, ReadonlyArray<HealthCheck>>()
  const prowlarr: {
    statuses?: Readout<ReadonlyArray<IndexerStatus>> | undefined
    indexers?: Readout<ReadonlyArray<ProwlarrIndexer>> | undefined
  } = {}
  const readings: ArrReadings = { health, prowlarr }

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
      if (id === prowlarrIndexerStatusWatchId) {
        prowlarr.statuses = (yield* readout(prowlarrIndexerStatusRead, snapshot)) ?? prowlarr.statuses
        return true
      }
      if (id === prowlarrIndexersWatchId) {
        prowlarr.indexers = (yield* readout(prowlarrIndexersRead, snapshot)) ?? prowlarr.indexers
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
