import {
  type ActiveAlert,
  type ActiveAlerts,
  AlertAction,
  type AlertKind,
  AlertKind as AlertKindSchema,
  AlertService,
  type AlertSettings,
  AlertSettings as AlertSettingsSchema,
  currentAlertKind as currentKind,
  defaultAlertSettings,
  type DeviceId,
  type HomeOffline,
  type JournalSource,
  journalSources
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { type AlertTarget, Devices } from "../home/Devices.ts"
import { HomeDocuments, HomeLink, toOffline } from "../home/HomeLink.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { sendPlain } from "../push/PlainNotification.ts"
import { alertSettingsOf, detailFor, enabledKinds, isAlertFor, Measure, watchedSettings } from "./ForIphone.ts"

/** One alert a reading found: `what` tells it apart from the others of its kind and scope. */
export interface Raised {
  readonly what: string
  /** The notification's title, and the alert's on the app's Home: "Radarr isn't answering". */
  readonly title: string
  /** The notification's text: "No answer for 5 minutes". */
  readonly detail?: string
  /** The notification when it's over: "Radarr answers again". */
  readonly over: string
  /** Over without a notification: a planned deletion ends because it was handled, mostly by the user. */
  readonly silentOver?: boolean
  /** Its buttons on the app's Home. */
  readonly actions?: ReadonlyArray<AlertAction>
  /** The service it's about, when its scope isn't one (an indexer alert is about Prowlarr, or Radarr). */
  readonly source?: typeof AlertService.Type
  /** What each iPhone's threshold is compared with; absent: an alert for every iPhone that has its kind on. */
  readonly measure?: Measure
}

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
 * `alerts/settings`: the home's settings from before alerts were per iPhone, read only, as the start
 * of an iPhone that saved none.
 */
export const settingsKey = "alerts/settings"
export const activeKey = "alerts/active"

const StoredAlert = Schema.Struct({
  id: Schema.String,
  kind: AlertKindSchema,
  scope: Schema.String,
  title: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  over: Schema.String,
  silentOver: Schema.optionalKey(Schema.Boolean),
  actions: Schema.optionalKey(Schema.Array(AlertAction)),
  source: Schema.optionalKey(AlertService),
  measure: Schema.optionalKey(Measure),
  since: Schema.Number
})
export type StoredAlert = typeof StoredAlert.Type

const renamedKeys = (doc: object): object =>
  Object.fromEntries(Object.entries(doc).map(([key, value]) => [String(currentKind(key)), value]))

/** An alert stored under an older kind: its kind and the start of its id follow. */
const renamedAlert = (alert: unknown): unknown => {
  if (typeof alert !== "object" || alert === null || !("kind" in alert) || !("id" in alert)) return alert
  const kind = currentKind(alert.kind)
  if (kind === alert.kind || typeof alert.id !== "string") return alert
  return { ...alert, kind, id: `${String(kind)}${alert.id.slice(String(alert.kind).length)}` }
}

const decodeAlertSettings = Schema.decodeUnknownOption(AlertSettingsSchema)
/** Saved before a kind existed, the settings get its defaults; the others are kept. */
const decodeSettings = (doc: unknown) =>
  decodeAlertSettings(typeof doc === "object" && doc !== null ? { ...defaultAlertSettings, ...renamedKeys(doc) } : doc)
const decodeStoredAlerts = Schema.decodeUnknownOption(Schema.Array(StoredAlert))
const decodeActive = (doc: unknown) => decodeStoredAlerts(Array.isArray(doc) ? doc.map(renamedAlert) : doc)

export const alertId = (kind: AlertKind, scope: string, what: string) => `${kind}:${scope}:${what}`

/** What tells an alert apart from the others of its kind and scope, as its reading raised it. */
export const whatOf = (alert: Pick<StoredAlert, "id" | "kind" | "scope">) =>
  alert.id.slice(`${alert.kind}:${alert.scope}:`.length)

/** What a reading says of one alert: its texts, and whether it ends without a notification. */
const textsOf = (raised: Raised) => ({
  title: raised.title,
  over: raised.over,
  ...(raised.detail === undefined ? {} : { detail: raised.detail }),
  ...(raised.silentOver === true ? { silentOver: true } : {}),
  ...(raised.actions === undefined || raised.actions.length === 0 ? {} : { actions: raised.actions }),
  ...(raised.source === undefined ? {} : { source: raised.source }),
  ...(raised.measure === undefined ? {} : { measure: raised.measure })
})

/** An alert still going: its text follows the reading (the disk's free space), no new notification. */
const stillGoing = (alert: StoredAlert, raised: Raised): StoredAlert => {
  const { actions: ___, detail: _, measure: _____, silentOver: __, source: ____, ...rest } = alert
  return { ...rest, ...textsOf(raised) }
}

/** What changes when a reading comes in: the alerts that start, those over, and the new list. */
export const reconcile = (stored: ReadonlyArray<StoredAlert>, state: AlertState, now: number) => {
  const mine = (alert: StoredAlert) => alert.kind === state.kind && alert.scope === state.scope
  const raisedIds = new Map(state.raised.map((raised) => [alertId(state.kind, state.scope, raised.what), raised]))
  const over = stored.filter((alert) => mine(alert) && !raisedIds.has(alert.id))
  const next: Array<StoredAlert> = stored.flatMap((alert) => {
    if (!mine(alert)) return [alert]
    const raised = raisedIds.get(alert.id)
    return raised === undefined ? [] : [stillGoing(alert, raised)]
  })
  const started: Array<StoredAlert> = [...raisedIds]
    .filter(([id]) => !stored.some((alert) => alert.id === id))
    .map(([id, raised]) => ({ id, kind: state.kind, scope: state.scope, since: now, ...textsOf(raised) }))
  next.push(...started)
  return { started, over, next, changed: JSON.stringify(next) !== JSON.stringify(stored) }
}

const sourceOf = (scope: string): JournalSource =>
  (journalSources as ReadonlyArray<string>).includes(scope) ? (scope as JournalSource) : "cloud"

const isService = Schema.is(AlertService)

/** The service an alert is about: its own say, else its scope, unless that is `disk`. */
const serviceOf = (alert: Pick<StoredAlert, "scope" | "source">) =>
  alert.source ?? (isService(alert.scope) ? alert.scope : undefined)

/** An alert as the app shows it, with the service it's about. */
export const toActive = (alert: StoredAlert): ActiveAlert => {
  const source = serviceOf(alert)
  return {
    id: alert.id,
    kind: alert.kind,
    title: alert.title,
    since: alert.since,
    ...(alert.detail === undefined ? {} : { detail: alert.detail }),
    ...(source === undefined ? {} : { source }),
    ...(alert.actions === undefined ? {} : { actions: alert.actions })
  }
}

/** `alerts/iphones`: for each iPhone, the alerts it was told of (started, not over yet). */
export const iphonesKey = "alerts/iphones"
const decodeIphones = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Array(Schema.String)))

/**
 * One iPhone's alerts going on, with its settings: what started for it and what is over. `told`:
 * what it was told; undefined, it was never decided for (just paired, or before alerts were per
 * iPhone), and it hears only of what this reading raised (not `going` before it), and of no end.
 */
export const forIphone = (
  conditions: ReadonlyArray<StoredAlert>,
  settings: AlertSettings,
  told: ReadonlyArray<string> | undefined,
  context: { readonly going: ReadonlySet<string>; readonly now: number }
) => {
  const wasOn = new Set(told ?? [])
  const on = conditions.filter((alert) => isAlertFor(alert, settings, wasOn.has(alert.id), context.now)).map((alert) =>
    alert.id
  )
  const isOn = new Set(on)
  const started = on.filter((id) => !wasOn.has(id))
  return {
    on,
    started: told === undefined ? started.filter((id) => !context.going.has(id)) : started,
    over: [...wasOn].filter((id) => !isOn.has(id))
  }
}

/**
 * The alerts. Quai Home watches once: the readings are conditions (a service failing since, a disk's
 * free share, an *arr's problem at its level), kept in `alerts/active`. Each iPhone's own settings
 * decide which are alerts for it (`isAlertFor`); what it was told is kept in `alerts/iphones`, so it
 * gets one notification when an alert starts for it and one when it's over, and a restart tells
 * nothing again. The journal says when an alert starts for the first iPhone and ends for the last.
 */
export class Alerts extends Context.Service<Alerts, {
  /** One iPhone's settings: its own, else as the home had them before (`alertSettingsOf`). */
  readonly settingsOf: (deviceId: DeviceId) => Effect.Effect<AlertSettings, HomeOffline>
  /** What Quai Home watches: each kind while one iPhone wants it. */
  readonly watched: Effect.Effect<AlertSettings, HomeOffline>
  /** The alerts going on for one iPhone, with the kinds it turned on. */
  readonly active: (deviceId: DeviceId) => Effect.Effect<ActiveAlerts, HomeOffline>
  /** One condition going on now, whichever iPhone it is an alert for. */
  readonly going: (id: string) => Effect.Effect<Option.Option<StoredAlert>, HomeOffline>
  /** Every condition going on, as the app shows an alert: a service failing since when, whatever any iPhone's threshold. */
  readonly conditions: Effect.Effect<ReadonlyArray<ActiveAlert>, HomeOffline>
  /** One reading. Never fails: an offline home or a refused push is logged. */
  readonly apply: (state: AlertState) => Effect.Effect<void>
  /** Decides again for each iPhone (its settings changed): a kind it turned off ends without a notification. */
  readonly decide: Effect.Effect<void>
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

      /** The home's settings from before alerts were per iPhone: what an iPhone that saved none starts from. */
      const homeSettings = Effect.map(
        Effect.mapError(store.get(settingsKey), toOffline),
        (doc) => Option.getOrElse(Option.flatMap(doc, decodeSettings), () => defaultAlertSettings)
      )
      const settingsOf = (deviceId: DeviceId) =>
        Effect.zipWith(devices.preferences(deviceId), homeSettings, alertSettingsOf)
      const stored = Effect.map(
        Effect.mapError(store.get(activeKey), toOffline),
        (doc) => Option.getOrElse(Option.flatMap(doc, decodeActive), (): ReadonlyArray<StoredAlert> => [])
      )
      const saveStored = (alerts: ReadonlyArray<StoredAlert>) =>
        Effect.mapError(store.put(activeKey, alerts), toOffline)
      const told = Effect.map(
        Effect.mapError(store.get(iphonesKey), toOffline),
        (doc) =>
          Option.getOrElse(
            Option.flatMap(doc, decodeIphones),
            (): Readonly<Record<string, ReadonlyArray<string>>> => ({})
          )
      )
      const targets = Effect.gen(function*() {
        const home = yield* homeSettings
        return (yield* devices.alertTargets).map((target) => ({
          target,
          settings: alertSettingsOf(target.preferences, home)
        }))
      })

      const notify = (target: AlertTarget, alert: StoredAlert, title: string, body: string | undefined) =>
        Option.match(target.recipient, {
          onNone: () => Effect.void,
          onSome: (recipient) => sendPlain({ apns, devices, journal }, [recipient], { title, body, thread: alert.kind })
        })

      const logRaised = (alert: StoredAlert, detail: string | undefined) =>
        journal.log({
          level: "warn",
          source: sourceOf(serviceOf(alert) ?? alert.scope),
          kind: "alert.raised",
          text: detail === undefined ? alert.title : `${alert.title}: ${detail}`
        })
      const logOver = (alert: StoredAlert) =>
        journal.log({
          level: "info",
          source: sourceOf(serviceOf(alert) ?? alert.scope),
          kind: "alert.over",
          text: alert.over
        })

      /**
       * Decides for each iPhone which conditions are alerts for it, and tells it what started and
       * what is over. `before`: the conditions as they were, for the texts of those just over. An
       * iPhone Quai Home never decided for (just paired, or before alerts were per iPhone) is told
       * only of what this reading raised, not of what was already going on.
       */
      /** Tells one iPhone what started and what is over for it; the texts of what started, by id. */
      const tell = (
        { settings, target }: { readonly settings: AlertSettings; readonly target: AlertTarget },
        decided: ReturnType<typeof forIphone>,
        known: ReadonlyMap<string, StoredAlert>
      ) =>
        Effect.gen(function*() {
          const details = new Map<string, string | undefined>()
          for (const alert of decided.started.flatMap((id) => Option.toArray(Option.fromNullishOr(known.get(id))))) {
            const detail = detailFor(alert, settings)
            details.set(alert.id, detail)
            yield* notify(target, alert, alert.title, detail)
          }
          for (const alert of decided.over.flatMap((id) => Option.toArray(Option.fromNullishOr(known.get(id))))) {
            // Turned off on this iPhone, or ended by the user: over without a notification.
            if (alert.silentOver !== true && settings[alert.kind].enabled) {
              yield* notify(target, alert, alert.over, undefined)
            }
          }
          return details
        })

      /** The journal: what starts for its first iPhone, what ends for its last. */
      const logChanges = (
        wasOn: ReadonlySet<string>,
        isOn: ReadonlySet<string>,
        details: ReadonlyMap<string, string | undefined>,
        known: ReadonlyMap<string, StoredAlert>
      ) =>
        Effect.gen(function*() {
          for (const [id, detail] of details) {
            const alert = known.get(id)
            if (alert !== undefined && !wasOn.has(id)) yield* logRaised(alert, detail)
          }
          for (const id of wasOn) {
            const alert = known.get(id)
            if (alert !== undefined && !isOn.has(id)) yield* logOver(alert)
          }
        })

      const decideFor = (before: ReadonlyArray<StoredAlert>, conditions: ReadonlyArray<StoredAlert>) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const known = new Map([...before, ...conditions].map((alert) => [alert.id, alert]))
          const going = new Set(before.map((alert) => alert.id))
          const previous = yield* told
          const next: Record<string, ReadonlyArray<string>> = {}
          const details = new Map<string, string | undefined>()
          for (const iphone of yield* targets) {
            const decided = forIphone(conditions, iphone.settings, previous[iphone.target.deviceId], { going, now })
            next[iphone.target.deviceId] = decided.on
            for (const [id, detail] of yield* tell(iphone, decided, known)) {
              if (!details.has(id)) details.set(id, detail)
            }
          }
          yield* logChanges(
            new Set(Object.values(previous).flat()),
            new Set(Object.values(next).flat()),
            details,
            known
          )
          if (JSON.stringify(next) !== JSON.stringify(previous)) {
            yield* Effect.mapError(store.put(iphonesKey, next), toOffline)
          }
        })

      // No iPhone yet: watched as the first one paired will start, so it finds what is going on.
      const watched = Effect.gen(function*() {
        const all = yield* targets
        return all.length === 0 ? yield* homeSettings : watchedSettings(all.map(({ settings }) => settings))
      })

      const apply = (state: AlertState) =>
        // Kept even while no iPhone wants its kind: an iPhone paired or turning it on later sees it.
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const before = yield* stored
          const change = reconcile(before, state, now)
          if (change.changed) yield* saveStored(change.next)
          // Even unchanged: a service failing for long enough becomes an alert as time passes.
          yield* decideFor(before, change.next)
        })).pipe(
          Effect.catchTag("HomeOffline", (error) => Effect.logWarning(`alert not applied: ${error.message}`))
        )

      return {
        settingsOf,
        watched,
        active: (deviceId) =>
          Effect.gen(function*() {
            const target = (yield* targets).find(({ target }) => target.deviceId === deviceId)
            const settings = target?.settings ?? defaultAlertSettings
            const conditions = yield* stored
            // Never decided for (just paired): what is going on now, as it would be decided.
            const toldIt = (yield* told)[deviceId] ??
              forIphone(conditions, settings, [], { going: new Set(), now: yield* Clock.currentTimeMillis }).on
            const on = new Set(toldIt)
            const items = conditions.filter((alert) => on.has(alert.id)).map((alert) => {
              const detail = detailFor(alert, settings)
              return toActive({ ...alert, ...(detail === undefined ? {} : { detail }) })
            })
            const home = yield* link.home
            return {
              items,
              enabled: enabledKinds(settings),
              ...(Option.isSome(home) ? { services: [...home.value.services] } : {})
            }
          }),
        going: (id) => Effect.map(stored, (all) => Option.fromNullishOr(all.find((alert) => alert.id === id))),
        conditions: Effect.map(stored, (all) => all.map(toActive)),
        apply,
        decide: Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const conditions = yield* stored
          yield* decideFor(conditions, conditions)
        })).pipe(
          Effect.catchTag("HomeOffline", (error) => Effect.logWarning(`alerts not decided: ${error.message}`))
        )
      }
    })
  )
}
