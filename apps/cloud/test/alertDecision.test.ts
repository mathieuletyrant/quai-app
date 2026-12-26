import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, type HomeAlertSettings, inLanguage } from "@quai/api"
import { decideAlerts, detailFor, isAlert, olderAppSettings } from "@quai/domain/alerts/Decision.ts"
import { notifiedAlertKinds } from "@quai/domain/home/Devices.ts"

const minute = 60_000
const with_ = (changes: Partial<HomeAlertSettings>): HomeAlertSettings => ({ ...defaultAlertSettings, ...changes })

describe("an alert, the home's thresholds deciding", () => {
  it("a service down: failing for the home's minutes or more", () => {
    const down = { kind: "serviceDown" as const, measure: { _tag: "FailingSince" as const, since: 0 } }
    expect(isAlert(down, defaultAlertSettings, false, 5 * minute - 1)).toBe(false)
    expect(isAlert(down, defaultAlertSettings, false, 5 * minute)).toBe(true)
    const fifteen = with_({ serviceDown: { enabled: true, afterMinutes: 15 } })
    expect(isAlert(down, fifteen, false, 10 * minute)).toBe(false)
    expect(isAlert(down, fifteen, false, 15 * minute)).toBe(true)
    expect(detailFor(down, fifteen)).toEqual("No answer for 15 minutes")
    expect(detailFor(down, with_({ serviceDown: { enabled: true, afterMinutes: 1 } }))).toEqual(
      "No answer for 1 minute"
    )
  })

  it("a service down says its minutes in French too: one minute for 0 and 1", () => {
    const down = { kind: "serviceDown" as const, measure: { _tag: "FailingSince" as const, since: 0 } }
    const after = (afterMinutes: number) =>
      inLanguage(detailFor(down, with_({ serviceDown: { enabled: true, afterMinutes } })) ?? "", "fr")
    expect(after(0)).toBe("Aucune réponse depuis 0 minute")
    expect(after(1)).toBe("Aucune réponse depuis 1 minute")
    expect(after(2)).toBe("Aucune réponse depuis 2 minutes")
    expect(inLanguage(detailFor(down, with_({ serviceDown: { enabled: true, afterMinutes: 0 } })) ?? "", "en"))
      .toBe("No answer for 0 minutes")
  })

  it("qBittorrent not connectable: for the home's minutes or more, its words kept", () => {
    const firewalled = {
      kind: "notConnectable" as const,
      measure: { _tag: "NotConnectableSince" as const, since: 0 },
      detail: "Firewalled"
    }
    expect(isAlert(firewalled, defaultAlertSettings, false, 15 * minute - 1)).toBe(false)
    expect(isAlert(firewalled, defaultAlertSettings, false, 15 * minute)).toBe(true)
    expect(isAlert(firewalled, with_({ notConnectable: { enabled: true, afterMinutes: 1 } }), false, minute)).toBe(true)
    expect(isAlert(firewalled, with_({ notConnectable: { enabled: false, afterMinutes: 1 } }), false, minute)).toBe(
      false
    )
    expect(detailFor(firewalled, defaultAlertSettings)).toBe("Firewalled")
  })

  it("the VPN down: for the home's minutes or more, Gluetun's words kept", () => {
    const stopped = {
      kind: "vpnDown" as const,
      measure: { _tag: "VpnDownSince" as const, since: 0 },
      detail: "Gluetun says its VPN is stopped"
    }
    expect(isAlert(stopped, defaultAlertSettings, false, 5 * minute - 1)).toBe(false)
    expect(isAlert(stopped, defaultAlertSettings, false, 5 * minute)).toBe(true)
    expect(isAlert(stopped, with_({ vpnDown: { enabled: true, afterMinutes: 1 } }), false, minute)).toBe(true)
    expect(isAlert(stopped, with_({ vpnDown: { enabled: false, afterMinutes: 1 } }), false, minute)).toBe(false)
    expect(detailFor(stopped, defaultAlertSettings)).toBe("Gluetun says its VPN is stopped")
  })

  it("no webhook: an alert as soon as Quai Home says so, with no threshold, while the home watches it", () => {
    const missing = { kind: "noWebhook" as const, detail: "QUAI_INTERNAL_URL isn't set" }
    expect(isAlert(missing, defaultAlertSettings, false, 0)).toBe(true)
    expect(isAlert(missing, with_({ noWebhook: { enabled: false } }), false, 0)).toBe(false)
    expect(detailFor(missing, defaultAlertSettings)).toBe("QUAI_INTERNAL_URL isn't set")
  })

  it("a disk: low under its percent, over only 2 points above it", () => {
    const at = (percent: number) => ({
      kind: "diskLow" as const,
      measure: { _tag: "FreePercent" as const, percent },
      detail: `${percent}%`
    })
    expect(isAlert(at(9.9), defaultAlertSettings, false, 0)).toBe(true)
    expect(isAlert(at(10), defaultAlertSettings, false, 0)).toBe(false)
    // Already low: it stays until 12.
    expect(isAlert(at(11.9), defaultAlertSettings, true, 0)).toBe(true)
    expect(isAlert(at(12), defaultAlertSettings, true, 0)).toBe(false)
    expect(isAlert(at(15), with_({ diskLow: { enabled: true, belowPercent: 20 } }), false, 0)).toBe(true)
    expect(detailFor(at(9), defaultAlertSettings)).toBe("9%")
  })

  it("an *arr's problem: at its level or above", () => {
    const at = (level: "warning" | "error") => ({
      kind: "arrHealth" as const,
      measure: { _tag: "Level" as const, level }
    })
    expect(isAlert(at("warning"), defaultAlertSettings, false, 0)).toBe(false)
    expect(isAlert(at("error"), defaultAlertSettings, false, 0)).toBe(true)
    const warnings = with_({ arrHealth: { enabled: true, level: "warning" } })
    expect(isAlert(at("warning"), warnings, false, 0)).toBe(true)
    expect(isAlert(at("error"), warnings, false, 0)).toBe(true)
  })

  it("nothing measured: an alert at once; a kind the home doesn't watch: never one", () => {
    expect(isAlert({ kind: "arrHealth" }, defaultAlertSettings, false, 0)).toBe(true)
    const off = with_({
      arrHealth: { enabled: false, level: "error" },
      serviceDown: { enabled: false, afterMinutes: 5 }
    })
    expect(isAlert({ kind: "arrHealth" }, off, false, 0)).toBe(false)
    expect(isAlert({ kind: "serviceDown", measure: { _tag: "FailingSince", since: 0 } }, off, true, 60 * minute))
      .toBe(false)
  })
})

describe("what starts and what is over", () => {
  const error = {
    id: "arrHealth:radarr:A",
    kind: "arrHealth" as const,
    measure: { _tag: "Level" as const, level: "error" as const }
  }
  const warning = {
    id: "arrHealth:radarr:B",
    kind: "arrHealth" as const,
    measure: { _tag: "Level" as const, level: "warning" as const }
  }
  const context = { going: new Set<string>(), now: 0 }

  it("what reaches the threshold starts, what no longer does is over, the rest stays", () => {
    expect(decideAlerts([error, warning], defaultAlertSettings, [], context)).toEqual({
      on: [error.id],
      started: [error.id],
      over: []
    })
    expect(decideAlerts([error], defaultAlertSettings, [error.id], context)).toEqual({
      on: [error.id],
      started: [],
      over: []
    })
    expect(decideAlerts([warning], defaultAlertSettings, [error.id], context)).toEqual({
      on: [],
      started: [],
      over: [error.id]
    })
  })

  it("never decided: only what this reading raised starts, not what was already going on", () => {
    const going = { going: new Set([error.id]), now: 0 }
    const warnings = with_({ arrHealth: { enabled: true, level: "warning" } })
    expect(decideAlerts([error, warning], warnings, undefined, going)).toEqual({
      on: [error.id, warning.id],
      started: [warning.id],
      over: []
    })
  })
})

describe("an iPhone's notifications", () => {
  it("its choice once made", () => {
    expect(notifiedAlertKinds({ notifiedAlerts: ["diskLow"], mutedAlerts: ["diskLow"] })).toEqual(["diskLow"])
    expect(notifiedAlertKinds({ notifiedAlerts: [] })).toEqual([])
  })

  it("before: each kind it had on while alerts were per iPhone", () => {
    const own = with_({ serviceDown: { enabled: false, afterMinutes: 30 } })
    expect(notifiedAlertKinds({ alerts: own, mutedAlerts: ["diskLow"] })).toEqual([
      "diskLow",
      "arrHealth",
      "notConnectable",
      "vpnDown",
      "noWebhook"
    ])
    // Kept by the app of 3.8, before Not connectable: notified of it, which it had no switch for.
    const { notConnectable: _, ...before } = own
    // And of VPN down and No webhook, which came later still.
    expect(notifiedAlertKinds({ alerts: before })).toEqual([
      "diskLow",
      "arrHealth",
      "notConnectable",
      "vpnDown",
      "noWebhook"
    ])
  })

  it("before that: every kind but those it muted; a kind no longer an alert's is ignored", () => {
    expect(notifiedAlertKinds({})).toEqual([
      "serviceDown",
      "diskLow",
      "arrHealth",
      "notConnectable",
      "vpnDown",
      "noWebhook"
    ])
    expect(notifiedAlertKinds({ mutedAlerts: ["diskLow", "plannedDeletion", "deletionPlanned"] })).toEqual([
      "serviceDown",
      "arrHealth",
      "notConnectable",
      "vpnDown",
      "noWebhook"
    ])
  })

  it("the app of when alerts were per iPhone reads the home's thresholds, its kinds on as notified", () => {
    const home = with_({ diskLow: { enabled: false, belowPercent: 7 } })
    expect(olderAppSettings(home, ["diskLow"])).toEqual({
      serviceDown: { enabled: false, afterMinutes: 5 },
      diskLow: { enabled: true, belowPercent: 7 },
      arrHealth: { enabled: false, level: "error" },
      notConnectable: { enabled: false, afterMinutes: 15 }
    })
  })
})
