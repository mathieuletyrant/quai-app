import {
  type ActiveAlert,
  type ActiveAlerts,
  AlertAction,
  type AlertKind,
  AlertKind as AlertKindSchema,
  alertKinds,
  AlertService,
  type AlertSettings,
  AlertSettings as AlertSettingsSchema,
  defaultAlertSettings,
  type HomeAlertSettings,
  type HomeOffline,
  inLanguage,
  type InstanceId,
  isAlertKind,
  isInstanceId,
  isSaid,
  type JournalSource,
  journalSourceNames,
  journalSources,
  saidBy,
  say,
  ServiceInstance,
  serviceOf
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore, Struct } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, HomeLink, toOffline } from "../home/HomeLink.ts"
import { instanceField } from "../home/Instances.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { sendPlain } from "../push/PlainNotification.ts"
import { decideAlerts, detailFor, Measure } from "./Decision.ts"

/**
 * What one reading says about one kind of alert, for one scope (a service, or `disk`): exactly the
 * alerts going on now. Those of that kind and scope not listed are over.
 */
export interface AlertState {
  readonly _tag: "AlertState"
  readonly kind: AlertKind
  readonly scope: string
  readonly raised: ReadonlyArray<Raised>
}

export const alertState = (kind: AlertKind, scope: string, raised: ReadonlyArray<Raised>): AlertState => ({
  _tag: "AlertState",
  kind,
  scope,
  raised
})

/**
 * `alerts/active`: the conditions going on, a home document, so a restart doesn't notify again.
 * `alerts/settings`: the home's settings (`AlertSettings`), the defaults until saved.
 */
export const settingsKey = "alerts/settings"
export const activeKey = "alerts/active"

const StoredAlert = Schema.Struct({
  id: Schema.String,
  kind: AlertKindSchema,
  scope: Schema.String,
  /** The notification's title, and the alert's on the app's Home: "Radarr isn't answering". */
  title: Schema.String,
  /** The notification's text: "No answer for 5 minutes". */
  detail: Schema.optionalKey(Schema.String),
  /** The notification when it's over: "Radarr answers again". */
  over: Schema.String,
  /** What is over, when `over` alone doesn't say: the problem fixed. */
  overDetail: Schema.optionalKey(Schema.String),
  /** Over without a notification: a planned deletion ends because it was handled, mostly by the user. */
  silentOver: Schema.optionalKey(Schema.Boolean),
  /** Its buttons on the app's Home. */
  actions: Schema.optionalKey(Schema.Array(AlertAction)),
  /** The service it's about, when its scope isn't one (an indexer alert is about Prowlarr, or Radarr). */
  source: Schema.optionalKey(AlertService),
  /** Which instance of that service, when its name doesn't say (`aboutInstance`). */
  instance: Schema.optionalKey(ServiceInstance),
  /** What the home's threshold is compared with; absent: an alert as soon as it is raised. */
  measure: Schema.optionalKey(Measure),
  since: Schema.Number
})
export type StoredAlert = typeof StoredAlert.Type

/** One alert a reading found, before it is stored: `what` tells it apart from the others of its kind and scope. */
export interface Raised extends Omit<StoredAlert, "id" | "kind" | "scope" | "since"> {
  readonly what: string
}

/** An alert stored of a kind that is still an alert's: a planned deletion stored as one is left out. */
const ofAlertKind = (alert: unknown) =>
  typeof alert !== "object" || alert === null || !("kind" in alert) || isAlertKind(alert.kind)

const decodeAlertSettings = Schema.decodeUnknownOption(AlertSettingsSchema)
/** Saved before a kind existed, the settings get its defaults; the others are kept. */
const decodeSettings = (doc: unknown): Option.Option<HomeAlertSettings> =>
  Option.map(
    decodeAlertSettings(typeof doc === "object" && doc !== null ? { ...defaultAlertSettings, ...doc } : doc),
    (saved) => ({ ...defaultAlertSettings, ...saved })
  )
const decodeStoredAlerts = Schema.decodeUnknownOption(Schema.Array(StoredAlert))
const decodeActive = (doc: unknown) => decodeStoredAlerts(Array.isArray(doc) ? doc.filter(ofAlertKind) : doc)

export const alertId = (kind: AlertKind, scope: string, what: string) => `${kind}:${scope}:${what}`

/** What tells an alert apart from the others of its kind and scope, as its reading raised it. */
export const whatOf = (alert: Pick<StoredAlert, "id" | "kind" | "scope">) =>
  alert.id.slice(`${alert.kind}:${alert.scope}:`.length)

/** What a reading says of one alert: its texts, and whether it ends without a notification. */
const textsOf = (raised: Raised) => ({
  title: raised.title,
  over: raised.over,
  ...(raised.overDetail === undefined ? {} : { overDetail: raised.overDetail }),
  ...(raised.detail === undefined ? {} : { detail: raised.detail }),
  ...(raised.silentOver === true ? { silentOver: true } : {}),
  ...(raised.actions === undefined || raised.actions.length === 0 ? {} : { actions: raised.actions }),
  ...(raised.source === undefined ? {} : { source: raised.source }),
  ...instanceField(raised.instance),
  ...(raised.measure === undefined ? {} : { measure: raised.measure })
})

/** An alert still going: its text follows the reading (the disk's free space), no new notification. */
const stillGoing = (alert: StoredAlert, raised: Raised): StoredAlert => ({
  ...Struct.omit(alert, ["actions", "detail", "instance", "measure", "overDetail", "silentOver", "source"]),
  ...textsOf(raised)
})

/** "Radarr: fixed — Lists unavailable due to failures", "Radarr answers again". */
const overText = ({ over, overDetail }: StoredAlert) => overDetail === undefined ? over : `${over} — ${overDetail}`

/**
 * An alert's text as the journal's headline, without the service the app names right under it: "Radarr
 * isn't answering" is "Isn't answering", "Radarr: fixed" is "Fixed". One about something else stays whole, as
 * does one about an instance (GLOSSARY) with its own name: the app names its service alone.
 */
export const headlineOf = (text: string, source: JournalSource, instance?: ServiceInstance): string => {
  if (instance !== undefined) return text
  const name = journalSourceNames[source]
  // A text in both languages is cut in each: the service's name is looked for in the words, not in the marks.
  if (isSaid(text)) {
    return saidBy((language) => headlineOf(inLanguage(text, language), source))
  }
  // "Radarr\u00a0: " is how French writes "Radarr: ".
  const serviceStart = [`${name}: `, `${name}\u00a0: `, `${name}'s `, `${name} `].find((start) =>
    text.startsWith(start)
  )
  const textWithoutService = serviceStart === undefined ? text : text.slice(serviceStart.length)
  return textWithoutService === "" ? text : textWithoutService.charAt(0).toUpperCase() + textWithoutService.slice(1)
}

/** What changes when a reading comes in: the alerts that start, those over, and the new list. */
export const reconcile = (storedAlerts: ReadonlyArray<StoredAlert>, state: AlertState, now: number) => {
  const isOfThisReading = (alert: StoredAlert) => alert.kind === state.kind && alert.scope === state.scope
  const raisedIds = new Map(state.raised.map((raised) => [alertId(state.kind, state.scope, raised.what), raised]))
  const alertsOver = storedAlerts.filter((alert) => isOfThisReading(alert) && !raisedIds.has(alert.id))
  const nextAlerts: Array<StoredAlert> = storedAlerts.flatMap((alert) => {
    if (!isOfThisReading(alert)) return [alert]
    const raised = raisedIds.get(alert.id)
    return raised === undefined ? [] : [stillGoing(alert, raised)]
  })
  const alertsStarted: Array<StoredAlert> = [...raisedIds]
    .filter(([id]) => !storedAlerts.some((alert) => alert.id === id))
    .map(([id, raised]) => ({ id, kind: state.kind, scope: state.scope, since: now, ...textsOf(raised) }))
  nextAlerts.push(...alertsStarted)
  return {
    started: alertsStarted,
    over: alertsOver,
    next: nextAlerts,
    changed: JSON.stringify(nextAlerts) !== JSON.stringify(storedAlerts)
  }
}

/** The service an alert is about, as the journal names it: its own say, else its scope, unless that is `disk`. */
const journalSourceOf = (alert: Pick<StoredAlert, "scope" | "source">): JournalSource =>
  journalSources.find((journalSource) => journalSource === (alert.source ?? alert.scope)) ?? "cloud"

const isService = Schema.is(AlertService)

/** What an alert about one instance (GLOSSARY) says of it, when its scope alone doesn't: its service, and which it is. */
export const aboutInstance = (
  id: InstanceId,
  instance: ServiceInstance | undefined
): Pick<Raised, "source" | "instance"> => instance === undefined ? {} : { source: serviceOf(id), instance }

/** An alert as the app shows it, with the service it's about. */
export const toActive = (alert: StoredAlert): ActiveAlert => {
  const source = alert.source ?? (isService(alert.scope) ? alert.scope : undefined)
  return {
    id: alert.id,
    kind: alert.kind,
    title: alert.title,
    since: alert.since,
    ...(alert.detail === undefined ? {} : { detail: alert.detail }),
    ...(source === undefined ? {} : { source }),
    ...instanceField(alert.instance),
    ...(alert.actions === undefined ? {} : { actions: alert.actions })
  }
}

/**
 * `alerts/on`: the conditions that are alerts, as last decided, so a restart notifies nothing again.
 * `alerts/iphones`: what each iPhone was told while alerts were per iPhone, read once when `alerts/on`
 * isn't there yet.
 */
export const onKey = "alerts/on"
export const iphonesKey = "alerts/iphones"
const decodeOn = Schema.decodeUnknownOption(Schema.Array(Schema.String))
const decodeIphones = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Array(Schema.String)))

/**
 * The alerts, the home's: Quai Home watches the kinds the home turned on, the readings are
 * conditions (a service failing since, a disk's free share, an *arr's problem at its level), kept in
 * `alerts/active`, and the home's thresholds decide which are alerts (`isAlert`), the same on every
 * iPhone. Those decided are kept in `alerts/on`: each iPhone notified of that kind gets one
 * notification when an alert starts and one when it's over, the journal one line each, and a
 * restart tells nothing again.
 */
export class Alerts extends Context.Service<Alerts, {
  /** The home's settings: the kinds watched and their thresholds. */
  readonly settings: Effect.Effect<HomeAlertSettings, HomeOffline>
  /**
   * Saves the home's settings: a kind turned off ends its alerts without a notification, a threshold
   * moved decides again. A kind the app left out (one it doesn't read) stays as the home has it.
   */
  readonly saveSettings: (settings: AlertSettings) => Effect.Effect<HomeAlertSettings, HomeOffline>
  /** The alerts going on, the same for every iPhone, whether it is notified of them or not. */
  readonly active: Effect.Effect<ActiveAlerts, HomeOffline>
  /** One condition going on now, an alert or not yet. */
  readonly going: (id: string) => Effect.Effect<Option.Option<StoredAlert>, HomeOffline>
  /** Every condition going on, as the app shows an alert: a service failing since when, before its minutes. */
  readonly conditions: Effect.Effect<ReadonlyArray<ActiveAlert>, HomeOffline>
  /** One reading. Never fails: an offline home or a refused push is logged. */
  readonly apply: (state: AlertState) => Effect.Effect<void>
  /**
   * The services Quai Home reaches now: the alerts about one it no longer does (an instance taken
   * out of Quai) go without a word. It isn't over, nobody looks any more. Never fails, as `apply`.
   */
  readonly reached: (services: ReadonlyArray<InstanceId>) => Effect.Effect<void>
}>()("quai/Alerts") {
  static readonly layer = Layer.effect(
    Alerts,
    Effect.gen(function*() {
      const store = yield* HomeDocuments
      const devices = yield* Devices
      const apns = yield* Apns
      const journal = yield* Journal
      const link = yield* HomeLink
      // Readings of different services arrive together: one read-change-write at a time.
      const lock = yield* Semaphore.make(1)

      const settings = Effect.map(
        Effect.mapError(store.get(settingsKey), toOffline),
        (doc) => Option.getOrElse(Option.flatMap(doc, decodeSettings), () => defaultAlertSettings)
      )
      const storedAlerts = Effect.map(
        Effect.mapError(store.get(activeKey), toOffline),
        (doc) => Option.getOrElse(Option.flatMap(doc, decodeActive), (): ReadonlyArray<StoredAlert> => [])
      )
      const saveStored = (alerts: ReadonlyArray<StoredAlert>) =>
        Effect.mapError(store.put(activeKey, alerts), toOffline)
      /** The alerts as last decided; undefined, never decided (the iPhones' record from before, if any, stands in). */
      const decidedAlertIds = Effect.gen(function*() {
        const storedAlertIds = Option.flatMap(yield* Effect.mapError(store.get(onKey), toOffline), decodeOn)
        if (Option.isSome(storedAlertIds)) return storedAlertIds.value
        const iphones = Option.flatMap(yield* Effect.mapError(store.get(iphonesKey), toOffline), decodeIphones)
        return Option.isSome(iphones) ? [...new Set(Object.values(iphones.value).flat())] : undefined
      })

      const notify = (alert: StoredAlert, title: string, body: string | undefined) =>
        Effect.flatMap(
          devices.alertRecipients(alert.kind),
          (recipients) => sendPlain({ apns, devices, journal }, recipients, { title, body, thread: alert.kind })
        )

      const logRaised = (alert: StoredAlert, detail: string | undefined) =>
        journal.log({
          level: "warn",
          source: journalSourceOf(alert),
          kind: "alert.raised",
          text: detail === undefined
            ? alert.title
            : say("alerts.raisedWithDetail", { title: alert.title, detail }),
          headline: headlineOf(alert.title, journalSourceOf(alert), alert.instance),
          ...(detail === undefined ? {} : { subline: detail })
        })
      const logOver = (alert: StoredAlert) =>
        journal.log({
          level: "info",
          source: journalSourceOf(alert),
          kind: "alert.over",
          text: overText(alert),
          headline: headlineOf(alert.over, journalSourceOf(alert), alert.instance),
          ...(alert.overDetail === undefined ? {} : { subline: alert.overDetail })
        })

      const byIds = (ids: ReadonlyArray<string>, alertsById: ReadonlyMap<string, StoredAlert>) =>
        ids.flatMap((id) => Option.toArray(Option.fromNullishOr(alertsById.get(id))))

      /**
       * Decides which conditions are alerts and tells what started and what is over. `before`: the
       * conditions as they were, for the texts of those just over. An alert of a kind the home no
       * longer watches ends without a word: it isn't over, nobody looks any more.
       */
      const decideFor = (alertsBefore: ReadonlyArray<StoredAlert>, conditions: ReadonlyArray<StoredAlert>) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const homeSettings = yield* settings
          const alertsById = new Map([...alertsBefore, ...conditions].map((alert) => [alert.id, alert]))
          const previousAlertIds = yield* decidedAlertIds
          const decision = decideAlerts(conditions, homeSettings, previousAlertIds, {
            going: new Set(alertsBefore.map((alert) => alert.id)),
            now
          })
          for (const alert of byIds(decision.started, alertsById)) {
            const detail = detailFor(alert, homeSettings)
            yield* logRaised(alert, detail)
            yield* notify(alert, alert.title, detail)
          }
          for (const alert of byIds(decision.over, alertsById)) {
            if (!homeSettings[alert.kind].enabled) continue
            yield* logOver(alert)
            // Ended by the user (a let-go deletion): over without a notification.
            if (alert.silentOver !== true) yield* notify(alert, overText(alert), undefined)
          }
          if (JSON.stringify(decision.on) !== JSON.stringify(previousAlertIds)) {
            yield* Effect.mapError(store.put(onKey, decision.on), toOffline)
          }
        })

      const apply = (state: AlertState) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          // A kind the home doesn't watch: nothing to keep (a reading already on its way).
          if (!(yield* settings)[state.kind].enabled) return
          const now = yield* Clock.currentTimeMillis
          const alertsBefore = yield* storedAlerts
          const alertChanges = reconcile(alertsBefore, state, now)
          if (alertChanges.changed) yield* saveStored(alertChanges.next)
          // Even unchanged: a service failing for long enough becomes an alert as time passes.
          yield* decideFor(alertsBefore, alertChanges.next)
        })).pipe(
          Effect.catchTag("HomeOffline", (error) => Effect.logWarning(`alert not applied: ${error.message}`))
        )

      const reached = (services: ReadonlyArray<InstanceId>) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const alertsBefore = yield* storedAlerts
          const keptAlerts = alertsBefore.filter((alert) =>
            !isInstanceId(alert.scope) || services.includes(alert.scope)
          )
          if (keptAlerts.length === alertsBefore.length) return
          yield* saveStored(keptAlerts)
          const alertIdsOn = yield* decidedAlertIds
          if (alertIdsOn === undefined) return
          const removedAlertIds = new Set(
            alertsBefore.filter((alert) => !keptAlerts.includes(alert)).map((alert) => alert.id)
          )
          yield* Effect.mapError(store.put(onKey, alertIdsOn.filter((id) => !removedAlertIds.has(id))), toOffline)
        })).pipe(
          Effect.catchTag("HomeOffline", (error) => Effect.logWarning(`alerts not cleared: ${error.message}`))
        )

      const saveSettings = (sentSettings: AlertSettings) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const nextSettings: HomeAlertSettings = { ...(yield* settings), ...sentSettings }
          yield* Effect.mapError(store.put(settingsKey, nextSettings), toOffline)
          const alertsBefore = yield* storedAlerts
          // A kind turned off: its conditions go, read again from scratch once it's back on.
          const keptAlerts = alertsBefore.filter((alert) => nextSettings[alert.kind].enabled)
          if (keptAlerts.length !== alertsBefore.length) yield* saveStored(keptAlerts)
          yield* decideFor(alertsBefore, keptAlerts)
          return nextSettings
        }))

      return {
        settings,
        saveSettings,
        active: Effect.gen(function*() {
          const homeSettings = yield* settings
          const conditions = yield* storedAlerts
          // Never decided yet: what is going on now, as it would be decided.
          const alertIdsOn = new Set(
            (yield* decidedAlertIds) ??
              decideAlerts(conditions, homeSettings, [], { going: new Set(), now: yield* Clock.currentTimeMillis }).on
          )
          const items = conditions.filter((alert) => alertIdsOn.has(alert.id)).map((alert) => {
            const detail = detailFor(alert, homeSettings)
            return toActive({ ...alert, ...(detail === undefined ? {} : { detail }) })
          })
          const home = yield* link.home
          return {
            items,
            enabled: alertKinds.filter((kind) => homeSettings[kind].enabled),
            ...(Option.isSome(home)
              ? { services: [...new Set(home.value.services.map((id) => serviceOf(id)))] }
              : {})
          }
        }),
        going: (id) => Effect.map(storedAlerts, (all) => Option.fromNullishOr(all.find((alert) => alert.id === id))),
        conditions: Effect.map(storedAlerts, (all) => all.map(toActive)),
        apply,
        reached
      }
    })
  )
}
