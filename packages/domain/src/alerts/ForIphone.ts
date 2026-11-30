import {
  type AlertKind,
  alertKinds,
  type AlertSettings,
  currentAlertKind,
  defaultAlertSettings,
  type DevicePreferences,
  diskBackAbovePoints
} from "@quai/api"
import { Schema } from "effect"

/**
 * What an iPhone's threshold is compared with, as a reading found it: since when a service fails,
 * how much of a media disk is free, at which level an *arr reports a problem. Absent: the condition
 * is an alert for every iPhone that has its kind on (a planned deletion).
 */
export const Measure = Schema.Union([
  Schema.TaggedStruct("FailingSince", { since: Schema.Number }),
  Schema.TaggedStruct("FreePercent", { percent: Schema.Number }),
  Schema.TaggedStruct("Level", { level: Schema.Literals(["warning", "error"]) })
])
export type Measure = typeof Measure.Type

/** A condition as the decision reads it: its kind and what its reading measured. */
export interface Condition {
  readonly kind: AlertKind
  readonly measure?: Measure | undefined
  readonly detail?: string | undefined
}

const levelRank = { warning: 0, error: 1 } as const

/** Whether a measured condition reaches this iPhone's threshold; `wasOn`: it was already one of its alerts. */
const reaches = (measure: Measure, settings: AlertSettings, wasOn: boolean, now: number) => {
  switch (measure._tag) {
    case "FailingSince":
      return now - measure.since >= settings.serviceDown.afterMinutes * 60_000
    case "FreePercent":
      // Low under its threshold, and over only once `diskBackAbovePoints` above it: it doesn't flap.
      return measure.percent < settings.diskLow.belowPercent + (wasOn ? diskBackAbovePoints : 0)
    case "Level":
      return levelRank[measure.level] >= levelRank[settings.arrHealth.level]
  }
}

/** Whether a condition Quai Home watches is an alert for one iPhone, with its settings. */
export const isAlertFor = (condition: Condition, settings: AlertSettings, wasOn: boolean, now: number): boolean =>
  settings[condition.kind].enabled &&
  (condition.measure === undefined || reaches(condition.measure, settings, wasOn, now))

const minutes = (count: number) => count === 1 ? "1 minute" : `${count} minutes`

/** An alert's text for one iPhone: a service down says this iPhone's minutes. */
export const detailFor = (condition: Condition, settings: AlertSettings): string | undefined =>
  condition.measure?._tag === "FailingSince"
    ? `No answer for ${minutes(settings.serviceDown.afterMinutes)}`
    : condition.detail

/**
 * One iPhone's alert settings: its own once it saved them; before, the home's (set in the console
 * before alerts were per iPhone, else the defaults) with the kinds it muted turned off.
 */
export const alertSettingsOf = (preferences: DevicePreferences, home: AlertSettings): AlertSettings => {
  if (preferences.alerts !== undefined) return preferences.alerts
  const muted = new Set((preferences.mutedAlerts ?? []).map((kind) => currentAlertKind(kind)))
  return Object.fromEntries(
    alertKinds.map((kind) => [kind, muted.has(kind) ? { ...home[kind], enabled: false } : home[kind]])
  ) as unknown as AlertSettings
}

/**
 * What Quai Home watches for all the iPhones: a kind is on while one iPhone wants it (no iPhone:
 * nothing is watched). The readings measure and the iPhones decide, so the thresholds don't change
 * what is read: they stay the defaults here.
 */
export const watchedSettings = (iphones: ReadonlyArray<AlertSettings>): AlertSettings => {
  const any = (kind: AlertKind) => iphones.some((settings) => settings[kind].enabled)
  return {
    serviceDown: { ...defaultAlertSettings.serviceDown, enabled: any("serviceDown") },
    diskLow: { ...defaultAlertSettings.diskLow, enabled: any("diskLow") },
    arrHealth: { ...defaultAlertSettings.arrHealth, enabled: any("arrHealth") },
    plannedDeletion: { enabled: any("plannedDeletion") }
  }
}

/** The kinds one iPhone turned on: its Home says "all good" only for what is watched for it. */
export const enabledKinds = (settings: AlertSettings): ReadonlyArray<AlertKind> =>
  alertKinds.filter((kind) => settings[kind].enabled)
