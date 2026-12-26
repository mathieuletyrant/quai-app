import {
  type AlertKind,
  alertKinds,
  type AlertSettings,
  diskBackAbovePoints,
  type HomeAlertSettings,
  type PerIphoneAlertSettings,
  sayCount
} from "@quai/api"
import { Schema } from "effect"

/**
 * What the home's threshold is compared with, as a reading found it: since when a service fails,
 * how much of a media disk is free, at which level an *arr reports a problem, since when the download client
 * isn't connectable, since when the VPN is down. Absent: the condition
 * is an alert as soon as it is raised.
 */
export const Measure = Schema.Union([
  Schema.TaggedStruct("FailingSince", { since: Schema.Number }),
  Schema.TaggedStruct("FreePercent", { percent: Schema.Number }),
  Schema.TaggedStruct("Level", { level: Schema.Literals(["warning", "error"]) }),
  Schema.TaggedStruct("NotConnectableSince", { since: Schema.Number }),
  Schema.TaggedStruct("VpnDownSince", { since: Schema.Number })
])
export type Measure = typeof Measure.Type

/** A condition as the decision reads it: its kind and what its reading measured. */
export interface Condition {
  readonly kind: AlertKind
  readonly measure?: Measure | undefined
  readonly detail?: string | undefined
}

const levelRank = { warning: 0, error: 1 } as const

/** Whether a measured condition reaches the home's threshold; `wasOn`: it was already an alert. */
const reaches = (measure: Measure, settings: HomeAlertSettings, wasOn: boolean, now: number) => {
  switch (measure._tag) {
    case "FailingSince":
      return now - measure.since >= settings.serviceDown.afterMinutes * 60_000
    case "FreePercent":
      // Low under its threshold, and over only once `diskBackAbovePoints` above it: it doesn't flap.
      return measure.percent < settings.diskLow.belowPercent + (wasOn ? diskBackAbovePoints : 0)
    case "Level":
      return levelRank[measure.level] >= levelRank[settings.arrHealth.level]
    case "NotConnectableSince":
      return now - measure.since >= settings.notConnectable.afterMinutes * 60_000
    case "VpnDownSince":
      return now - measure.since >= settings.vpnDown.afterMinutes * 60_000
  }
}

/** Whether a condition Quai Home watches is an alert: its kind watched, its threshold reached. */
export const isAlert = (condition: Condition, settings: HomeAlertSettings, wasOn: boolean, now: number): boolean =>
  settings[condition.kind].enabled &&
  (condition.measure === undefined || reaches(condition.measure, settings, wasOn, now))

/** An alert's text: a service down says the home's minutes. */
export const detailFor = (condition: Condition, settings: HomeAlertSettings): string | undefined =>
  condition.measure?._tag === "FailingSince"
    ? sayCount(settings.serviceDown.afterMinutes, {
      en: ["No answer for 1 minute", `No answer for ${settings.serviceDown.afterMinutes} minutes`],
      fr: [
        `Aucune réponse depuis ${settings.serviceDown.afterMinutes} minute`,
        `Aucune réponse depuis ${settings.serviceDown.afterMinutes} minutes`
      ]
    })
    : condition.detail

/**
 * Which alerts start and which are over, the home's settings deciding. `wasOn`: the alerts as they
 * were; undefined, never decided (before this record was kept), and only what this reading raised
 * starts (not `going` before it), so nothing already going on is notified again.
 */
export const decideAlerts = (
  conditions: ReadonlyArray<Condition & { readonly id: string }>,
  settings: HomeAlertSettings,
  wasOn: ReadonlyArray<string> | undefined,
  context: { readonly going: ReadonlySet<string>; readonly now: number }
) => {
  const before = new Set(wasOn ?? [])
  const on = conditions.filter((alert) => isAlert(alert, settings, before.has(alert.id), context.now)).map((
    alert
  ) => alert.id)
  const isOn = new Set(on)
  const started = on.filter((id) => !before.has(id))
  return {
    on,
    started: wasOn === undefined ? started.filter((id) => !context.going.has(id)) : started,
    over: [...before].filter((id) => !isOn.has(id))
  }
}

/**
 * The settings an app from when alerts were per iPhone (3.8) reads in its preferences: the home's
 * thresholds, each kind on while this iPhone is notified of it.
 */
export const olderAppSettings = (home: AlertSettings, notified: ReadonlyArray<AlertKind>): AlertSettings => ({
  serviceDown: { ...home.serviceDown, enabled: notified.includes("serviceDown") },
  diskLow: { ...home.diskLow, enabled: notified.includes("diskLow") },
  arrHealth: { ...home.arrHealth, enabled: notified.includes("arrHealth") },
  notConnectable: { ...home.notConnectable, enabled: notified.includes("notConnectable") }
})

/**
 * The kinds an iPhone is notified of, from the settings the app of 3.8 kept on it: each kind it had
 * on, and those added since, which it had no switch for.
 */
export const notifiedByPerIphoneSettings = (settings: PerIphoneAlertSettings): ReadonlyArray<AlertKind> =>
  alertKinds.filter((kind) => settings[kind]?.enabled ?? true)
