import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguageDeep } from "@quai/api"
import { health, makeHealthState } from "@quai/domain/integrations/health.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

const context = (alerts = defaultAlertSettings): WatchContext => ({
  flows: [],
  running: [],
  services: ["radarr", "qbittorrent"],
  now: 0,
  timeZone: "UTC",
  alerts,
  gone: []
})
const off = { ...defaultAlertSettings, serviceDown: { enabled: false, afterMinutes: 5 } }
/** Each state as `scope:up`, or `scope:since` for a service failing since then. */
const said = (
  states: ReadonlyArray<{ readonly scope: string; readonly raised: ReadonlyArray<{ readonly measure?: unknown }> }>
) =>
  states.map((state) => {
    const measure = state.raised[0]?.measure as { readonly since: number } | undefined
    return `${state.scope}:${measure === undefined ? "up" : measure.since}`
  })

describe("health", () => {
  it.effect("one watch per service Quai Home reaches, on its status endpoint, while an iPhone has Service down on", () =>
    Effect.gen(function*() {
      const watcher = (yield* health).alertWatcher!
      expect(watcher.watches(context())).toEqual([
        { id: "health:radarr", service: "radarr", path: "/api/v3/system/status", everySeconds: 60 },
        { id: "health:qbittorrent", service: "qbittorrent", path: "/api/v2/app/version", everySeconds: 60 }
      ])
      expect(watcher.watches(context(off))).toEqual([])
    }))

  it.effect("Transmission is asked its version by POST, its RPC's only way", () =>
    Effect.gen(function*() {
      const watcher = (yield* health).alertWatcher!
      expect(watcher.watches({ ...context(), services: ["transmission"] })).toEqual([{
        id: "health:transmission",
        service: "transmission",
        path: "/transmission/rpc",
        body: { method: "session-get", arguments: { fields: ["version"] } },
        everySeconds: 60
      }])
    }))

  it.effect("Deluge and rTorrent too, each in its own RPC: JSON for one, XML for the other", () =>
    Effect.gen(function*() {
      const watcher = (yield* health).alertWatcher!
      expect(watcher.watches({ ...context(), services: ["deluge", "rtorrent"] })).toEqual([
        {
          id: "health:deluge",
          service: "deluge",
          path: "/json",
          body: { method: "daemon.get_version", params: [], id: 1 },
          everySeconds: 60
        },
        {
          id: "health:rtorrent",
          service: "rtorrent",
          path: "/RPC2",
          body:
            "<?xml version=\"1.0\"?><methodCall><methodName>system.client_version</methodName><params></params></methodCall>",
          everySeconds: 60
        }
      ])
    }))

  it("up on the first answer (one left from before a restart ends); failing since its first failure, said at each; up again on the next answer", () => {
    const state = makeHealthState()
    expect(said(state.observe("radarr", true, 0))).toEqual(["radarr:up"])
    expect(state.observe("radarr", true, 1)).toEqual([])
    expect(said(state.observe("radarr", false, 1000))).toEqual(["radarr:1000"])
    // The streak keeps its first failure: each iPhone counts its minutes from it.
    expect(said(state.observe("radarr", false, 61_000))).toEqual(["radarr:1000"])
    expect(state.observe("radarr", false, 61_000)[0]?.raised.map((alert) => [alert.title, alert.detail])).toEqual([[
      "Radarr isn't answering",
      undefined
    ]])
    expect(said(state.failing({ services: ["radarr"] }))).toEqual(["radarr:1000"])
    expect(said(state.observe("radarr", true, 120_000))).toEqual(["radarr:up"])
    expect(state.failing({ services: ["radarr"] })).toEqual([])
    expect(state.observe("radarr", true, 180_000)).toEqual([])
  })

  it("in French: the service that isn't answering, and that it answers again", () => {
    const [down] = inLanguageDeep(makeHealthState().observe("radarr", false, 1000), "fr")
    expect(down?.raised.map((alert) => [alert.title, alert.over])).toEqual([[
      "Radarr ne répond pas",
      "Radarr répond de nouveau"
    ]])
  })

  it.effect("a 5xx snapshot or a failed watch counts as failing; the heartbeat says again what fails, as time passes", () =>
    Effect.gen(function*() {
      const watcher = (yield* health).alertWatcher!
      const [radarr, qbittorrent] = watcher.watches(context())
      // qBittorrent's 403 without a session still proves it's up.
      expect(said(yield* watcher.read({ watch: qbittorrent!, status: 403, body: "Forbidden" }, context()))).toEqual([
        "qbittorrent:up"
      ])
      expect(said(yield* watcher.read({ watch: radarr!, status: 503, body: "" }, context()))).toEqual(["radarr:0"])
      yield* TestClock.adjust("1 minute")
      expect(said(yield* watcher.failed!(qbittorrent!, "unreachable", context()))).toEqual(["qbittorrent:60000"])
      yield* TestClock.adjust("9 minutes")
      expect(said(yield* watcher.tick!(context()))).toEqual(["radarr:0", "qbittorrent:60000"])
      expect(said(yield* watcher.read({ watch: radarr!, status: 200, body: "{}" }, context()))).toEqual(["radarr:up"])
      expect(said(yield* watcher.tick!(context()))).toEqual(["qbittorrent:60000"])
    }))
})
