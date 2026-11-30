import { describe, expect, it } from "@effect/vitest"
import { type AlertSettings, defaultAlertSettings } from "@quai/api"
import { alertSettingsOf, detailFor, enabledKinds, isAlertFor, watchedSettings } from "@quai/domain/alerts/ForIphone.ts"

const minute = 60_000
const with_ = (changes: Partial<AlertSettings>): AlertSettings => ({ ...defaultAlertSettings, ...changes })

describe("an alert for one iPhone", () => {
  it("a service down: failing for its own minutes or more", () => {
    const down = { kind: "serviceDown" as const, measure: { _tag: "FailingSince" as const, since: 0 } }
    expect(isAlertFor(down, defaultAlertSettings, false, 5 * minute - 1)).toBe(false)
    expect(isAlertFor(down, defaultAlertSettings, false, 5 * minute)).toBe(true)
    const fifteen = with_({ serviceDown: { enabled: true, afterMinutes: 15 } })
    expect(isAlertFor(down, fifteen, false, 10 * minute)).toBe(false)
    expect(isAlertFor(down, fifteen, false, 15 * minute)).toBe(true)
    expect(detailFor(down, fifteen)).toBe("No answer for 15 minutes")
    expect(detailFor(down, with_({ serviceDown: { enabled: true, afterMinutes: 1 } }))).toBe("No answer for 1 minute")
  })

  it("a disk: low under its percent, over only 2 points above it", () => {
    const at = (percent: number) => ({
      kind: "diskLow" as const,
      measure: { _tag: "FreePercent" as const, percent },
      detail: `${percent}%`
    })
    expect(isAlertFor(at(9.9), defaultAlertSettings, false, 0)).toBe(true)
    expect(isAlertFor(at(10), defaultAlertSettings, false, 0)).toBe(false)
    // Already low: it stays until 12.
    expect(isAlertFor(at(11.9), defaultAlertSettings, true, 0)).toBe(true)
    expect(isAlertFor(at(12), defaultAlertSettings, true, 0)).toBe(false)
    expect(isAlertFor(at(15), with_({ diskLow: { enabled: true, belowPercent: 20 } }), false, 0)).toBe(true)
    expect(detailFor(at(9), defaultAlertSettings)).toBe("9%")
  })

  it("an *arr's problem: at its level or above", () => {
    const at = (level: "warning" | "error") => ({
      kind: "arrHealth" as const,
      measure: { _tag: "Level" as const, level }
    })
    expect(isAlertFor(at("warning"), defaultAlertSettings, false, 0)).toBe(false)
    expect(isAlertFor(at("error"), defaultAlertSettings, false, 0)).toBe(true)
    const warnings = with_({ arrHealth: { enabled: true, level: "warning" } })
    expect(isAlertFor(at("warning"), warnings, false, 0)).toBe(true)
    expect(isAlertFor(at("error"), warnings, false, 0)).toBe(true)
  })

  it("nothing measured (a planned deletion): an alert while its kind is on; any kind off: none", () => {
    expect(isAlertFor({ kind: "plannedDeletion" }, defaultAlertSettings, false, 0)).toBe(true)
    const off = with_({ plannedDeletion: { enabled: false }, serviceDown: { enabled: false, afterMinutes: 5 } })
    expect(isAlertFor({ kind: "plannedDeletion" }, off, false, 0)).toBe(false)
    expect(isAlertFor({ kind: "serviceDown", measure: { _tag: "FailingSince", since: 0 } }, off, true, 60 * minute))
      .toBe(false)
    expect(enabledKinds(off)).toEqual(["diskLow", "arrHealth"])
  })
})

describe("an iPhone's settings", () => {
  const home = with_({ diskLow: { enabled: true, belowPercent: 7 }, arrHealth: { enabled: true, level: "warning" } })

  it("its own once it saved them", () => {
    const own = with_({ serviceDown: { enabled: true, afterMinutes: 30 } })
    expect(alertSettingsOf({ flows: {}, alerts: own, mutedAlerts: ["serviceDown"] }, home)).toEqual(own)
  })

  it("before: the home's, with the kinds it muted off (under their current name)", () => {
    expect(alertSettingsOf({ flows: {} }, home)).toEqual(home)
    const muted = alertSettingsOf({ flows: {}, mutedAlerts: ["diskLow", "plannedDeletion"] }, home)
    expect(muted.diskLow).toEqual({ enabled: false, belowPercent: 7 })
    expect(muted.plannedDeletion).toEqual({ enabled: false })
    expect(muted.arrHealth).toEqual({ enabled: true, level: "warning" })
  })
})

describe("what is watched", () => {
  it("a kind while one iPhone wants it", () => {
    const off = with_({ diskLow: { enabled: false, belowPercent: 10 }, arrHealth: { enabled: false, level: "error" } })
    const watched = watchedSettings([off, with_({ arrHealth: { enabled: true, level: "warning" } })])
    expect([watched.diskLow.enabled, watched.arrHealth.enabled, watched.serviceDown.enabled]).toEqual([
      true,
      true,
      true
    ])
    expect(watchedSettings([off]).diskLow.enabled).toBe(false)
    expect(enabledKinds(watchedSettings([]))).toEqual([])
  })
})
