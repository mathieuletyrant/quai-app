import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, HomeOffline, inLanguage } from "@quai/api"
import type { HomeReads, Read } from "@quai/domain/home/HomeReads.ts"
import { downloadClientConnection } from "@quai/domain/integrations/downloadClients.ts"
import {
  forwardedPortBeforeRead,
  forwardedPortNote,
  forwardedPortOf,
  forwardedPortRead,
  gluetun,
  makeVpnState,
  notConnectableWhy,
  publicIpRead,
  readForwardedPort,
  vpnDetails,
  vpnStateOf,
  vpnStatusOf,
  vpnStatusRead
} from "@quai/domain/integrations/gluetun.ts"
import { readBody, type WatchContext } from "@quai/domain/integrations/Integration.ts"
import { listenPortRead, qbittorrentClient } from "@quai/domain/integrations/qbittorrent.ts"
import { rtorrentClient } from "@quai/domain/integrations/rtorrent.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { alone, ctx } from "./clients.ts"

const recorded = <A>(read: Read<A>, path: string) => readBody(read, JSON.stringify(fixture(path)))

const running = recorded(vpnStatusRead, "gluetun/vpn-status-running.json")
const stopped = recorded(vpnStatusRead, "gluetun/vpn-status-stopped.json")
const amsterdam = recorded(publicIpRead, "gluetun/publicip.json")
// What Gluetun answers while nothing went through its tunnel since it last started.
const nowhere = recorded(publicIpRead, "gluetun/publicip-none.json")
const forwarded = recorded(forwardedPortRead, "gluetun/portforward.json")
const noneForwarded = recorded(forwardedPortRead, "gluetun/portforward-none.json")

const alertCtx = (alerts = defaultAlertSettings, services: WatchContext["services"] = ["gluetun"]) => ({
  ...ctx([], services),
  alerts
})

/** What a reading raised, as `since:status words`, or `up`. */
const said = (
  states: ReadonlyArray<{ readonly raised: ReadonlyArray<{ readonly detail?: string; readonly measure?: unknown }> }>
) =>
  states.map((state) => {
    const [raised] = state.raised
    return raised === undefined ? "up" : `${(raised.measure as { readonly since: number }).since}:${raised.detail}`
  })

const noWayOut =
  "Gluetun says its VPN runs, but nothing shows that anything goes through it: it has no address to come out at and no forwarded port. What goes out through it neither downloads nor seeds."

const downDetail = (status: string) =>
  `Gluetun says its VPN is ${status}: what goes out through it neither downloads nor seeds.`

describe("what the Services screen says under Gluetun", () => {
  it("its VPN and where it comes out, then its address and the port forwarded", () => {
    expect(vpnDetails(vpnStateOf(running, amsterdam, forwarded))).toEqual([
      "VPN up · Amsterdam, Netherlands",
      "185.107.56.20 · port 51413 forwarded"
    ])
  })

  it("no port forwarded, or a place Gluetun didn't find: left out", () => {
    expect(vpnDetails(vpnStateOf(running, amsterdam, noneForwarded))).toEqual([
      "VPN up · Amsterdam, Netherlands",
      "185.107.56.20"
    ])
    expect(
      vpnDetails(vpnStateOf(running, Option.some({ public_ip: "185.107.56.20", country: "Netherlands" }), forwarded))
    )
      .toEqual(["VPN up · Netherlands", "185.107.56.20 · port 51413 forwarded"])
    expect(vpnDetails(vpnStateOf(running, Option.some({ public_ip: "185.107.56.20" }), Option.none()))).toEqual([
      "VPN up",
      "185.107.56.20"
    ])
  })

  it("the VPN down: as Gluetun says it, without the address it last had", () => {
    expect(vpnDetails(vpnStateOf(stopped, amsterdam, forwarded))).toEqual([
      "VPN down · stopped",
      "port 51413 forwarded"
    ])
    expect(vpnDetails(vpnStateOf(stopped, Option.some({ public_ip: "" }), noneForwarded))).toEqual([
      "VPN down · stopped"
    ])
    expect(vpnDetails(vpnStateOf(running, nowhere, noneForwarded))).toEqual(["VPN down · no way out"])
  })

  it("in French: the VPN, the port forwarded, Quai's own word for no way out; Gluetun's word stays", () => {
    const french = (lines: ReadonlyArray<string>) => lines.map((line) => inLanguage(line, "fr"))
    expect(french(vpnDetails(vpnStateOf(running, amsterdam, forwarded)))).toEqual([
      "VPN actif · Amsterdam, Netherlands",
      "185.107.56.20 · port 51413 redirigé"
    ])
    expect(french(vpnDetails(vpnStateOf(stopped, amsterdam, noneForwarded)))).toEqual(["VPN hors service · stopped"])
    expect(french(vpnDetails(vpnStateOf(running, nowhere, noneForwarded)))).toEqual(["VPN hors service · sans issue"])
  })

  it("running without an address, a port forwarded: up, with the port alone", () => {
    expect(vpnDetails(vpnStateOf(running, nowhere, forwarded))).toEqual(["VPN up", "port 51413 forwarded"])
  })

  it("what Gluetun didn't answer (a route its role doesn't allow) is left out; nothing read, no line", () => {
    expect(vpnDetails(vpnStateOf(running, Option.none(), Option.none()))).toEqual(["VPN up"])
    expect(vpnDetails(vpnStateOf(Option.none(), amsterdam, forwarded))).toEqual([])
    expect(vpnDetails(vpnStateOf(Option.none(), Option.none(), Option.none()))).toEqual([])
  })
})

describe("the VPN's status as Quai says it", () => {
  it("Gluetun's word, but no way out for one it says runs without an address nor a forwarded port", () => {
    expect(vpnStatusOf("running", amsterdam, noneForwarded)).toBe("running")
    expect(vpnStatusOf("running", nowhere, noneForwarded)).toBe("no way out")
    expect(vpnStatusOf("running", Option.some({}), noneForwarded)).toBe("no way out")
    // Its forwarded port not read (a role that doesn't allow the route) shows nothing.
    expect(vpnStatusOf("running", nowhere, Option.none())).toBe("no way out")
    // Down, Gluetun's word says more than the missing address.
    expect(vpnStatusOf("stopped", nowhere, noneForwarded)).toBe("stopped")
    expect(vpnStatusOf("starting", nowhere, noneForwarded)).toBe("starting")
  })

  it("no address but a forwarded port: running, Gluetun got the port through its VPN and only missed its address", () => {
    expect(vpnStatusOf("running", nowhere, forwarded)).toBe("running")
    expect(
      vpnStatusOf("running", Option.some({}), recorded(forwardedPortBeforeRead, "gluetun/portforwarded-before.json"))
    )
      .toBe("running")
    // Down, a port Gluetun still says changes nothing.
    expect(vpnStatusOf("stopped", nowhere, forwarded)).toBe("stopped")
  })

  it("its address not read (a role that doesn't allow the route): Gluetun's word alone", () => {
    expect(vpnStatusOf("running", Option.none(), Option.none())).toBe("running")
    expect(vpnStatusOf("running", Option.none(), noneForwarded)).toBe("running")
  })
})

describe("the VPN as the Home's VPN tile shows it", () => {
  it("up: Gluetun's status, where it comes out, its address and the port forwarded", () => {
    expect(vpnStateOf(running, amsterdam, forwarded, 1_000)).toEqual(Option.some({
      status: "running",
      up: true,
      place: "Amsterdam, Netherlands",
      address: "185.107.56.20",
      forwardedPort: 51413
    }))
  })

  it("down: its status and since when, without the place and address it last had", () => {
    expect(vpnStateOf(stopped, amsterdam, noneForwarded, 1_000)).toEqual(
      Option.some({ status: "stopped", up: false, downSince: 1_000 })
    )
    expect(vpnStateOf(stopped, Option.none(), Option.none())).toEqual(Option.some({ status: "stopped", up: false }))
  })

  it("running without an address nor a forwarded port: down, no way out, with since when", () => {
    expect(vpnStateOf(running, nowhere, noneForwarded, 1_000)).toEqual(
      Option.some({ status: "no way out", up: false, downSince: 1_000 })
    )
    expect(vpnStateOf(running, nowhere, Option.none(), 1_000)).toEqual(
      Option.some({ status: "no way out", up: false, downSince: 1_000 })
    )
  })

  it("running without an address, a port forwarded: up, where it comes out left out", () => {
    expect(vpnStateOf(running, nowhere, forwarded, 1_000)).toEqual(
      Option.some({ status: "running", up: true, forwardedPort: 51413 })
    )
  })

  it("no status read: no VPN to show", () => {
    expect(vpnStateOf(Option.none(), amsterdam, forwarded)).toEqual(Option.none())
  })
})

describe("Gluetun's VPN (VPN down)", () => {
  it("up on the first answer (one left from before a restart ends); down since the first answer that isn't running", () => {
    const state = makeVpnState()
    expect(said(state.observe("running", 0))).toEqual(["up"])
    expect(said(state.observe("stopped", 1000))).toEqual([`1000:${downDetail("stopped")}`])
    // The streak keeps its start; what it says follows Gluetun.
    expect(said(state.observe("crashed", 61_000))).toEqual([`1000:${downDetail("crashed")}`])
    expect(said(state.going())).toEqual([`1000:${downDetail("crashed")}`])
    expect(state.observe("starting", 62_000)[0]?.raised.map((alert) => [alert.title, alert.over, alert.actions]))
      .toEqual([["The VPN is down", "The VPN is up again", ["restartVpn"]]])
    expect(
      state.going()[0]?.raised.map((alert) =>
        [alert.title, alert.detail ?? "", alert.over].map((text) => inLanguage(text, "fr"))
      )
    ).toEqual([[
      "Le VPN est hors service",
      "Gluetun dit que son VPN est «\u00a0starting\u00a0»\u00a0: ce qui sort par lui ne télécharge plus et n'est plus en seed.",
      "Le VPN est de nouveau actif"
    ]])
    expect(said(state.observe("running", 120_000))).toEqual(["up"])
    expect(state.going()).toEqual([])
    // An answer Quai couldn't read says nothing.
    expect(state.observe(undefined, 130_000)).toEqual([])
  })

  it("Gluetun no longer answering ends the streak silently: marked, then over at the next tick", () => {
    const state = makeVpnState()
    expect(state.notAnswering()).toEqual([])
    state.observe("stopped", 1000)
    const [silenced] = state.notAnswering()
    expect(silenced?.raised.map((alert) => [alert.silentOver, alert.over])).toEqual([[
      true,
      "Gluetun no longer answers: its VPN isn't read"
    ]])
    expect(said(state.going())).toEqual(["up"])
    expect(state.going()).toEqual([])
    // Back, still stopped: a new streak from then.
    expect(said(state.observe("stopped", 90_000))).toEqual([`90000:${downDetail("stopped")}`])
  })

  it.effect("its VPN's status, address and forwarded port watched every minute, while the home watches VPN down and reaches Gluetun", () =>
    Effect.gen(function*() {
      const watcher = (yield* gluetun).alertWatcher!
      expect(watcher.watches(alertCtx())).toEqual([
        { id: "gluetun:vpn", service: "gluetun", path: "/v1/vpn/status", everySeconds: 60 },
        { id: "gluetun:publicip", service: "gluetun", path: "/v1/publicip/ip", everySeconds: 60 },
        { id: "gluetun:portforward", service: "gluetun", path: "/v1/portforward", everySeconds: 60 },
        { id: "gluetun:portforwarded", service: "gluetun", path: "/v1/openvpn/portforwarded", everySeconds: 60 }
      ])
      expect(watcher.watches(alertCtx({ ...defaultAlertSettings, vpnDown: { enabled: false, afterMinutes: 5 } })))
        .toEqual([])
      // A home without Gluetun: nothing to watch.
      expect(watcher.watches(alertCtx(defaultAlertSettings, ["qbittorrent"]))).toEqual([])
    }))

  it.effect("a 5xx or a failed read is Gluetun not answering; a 401 or an answer Quai can't read says nothing", () =>
    Effect.gen(function*() {
      const watcher = (yield* gluetun).alertWatcher!
      const [watch] = watcher.watches(alertCtx())
      const read = (status: number, body: unknown) =>
        watcher.read({ watch: watch!, status, body: JSON.stringify(body) }, alertCtx())
      yield* TestClock.setTime(5000)
      expect(said(yield* read(200, fixture("gluetun/vpn-status-stopped.json")))).toEqual([
        `5000:${downDetail("stopped")}`
      ])
      // Its role doesn't allow the route, or it answers something else: the streak goes on.
      expect(yield* read(401, "Unauthorized")).toEqual([])
      expect(yield* read(200, { outcome: "stopped" })).toEqual([])
      expect(said(yield* watcher.tick!(alertCtx()))).toEqual([`5000:${downDetail("stopped")}`])
      expect((yield* read(500, ""))[0]?.raised[0]?.silentOver).toBe(true)
      expect(said(yield* watcher.tick!(alertCtx()))).toEqual(["up"])
      yield* read(200, fixture("gluetun/vpn-status-stopped.json"))
      expect((yield* watcher.failed!(watch!, "unreachable", alertCtx()))[0]?.raised[0]?.silentOver).toBe(true)
      expect(said(yield* read(200, fixture("gluetun/vpn-status-running.json")))).toEqual(["up"])
    }))

  it.effect("running without an address is down, no way out, until Gluetun finds one", () =>
    Effect.gen(function*() {
      const watcher = (yield* gluetun).alertWatcher!
      const [status, address] = watcher.watches(alertCtx())
      const read = (watch: typeof status, code: number, path: string) =>
        watcher.read({ watch: watch!, status: code, body: JSON.stringify(fixture(path)) }, alertCtx())
      // Its address alone, before any status: nothing to say yet.
      expect(yield* read(address, 200, "gluetun/publicip-none.json")).toEqual([])
      yield* TestClock.setTime(5000)
      expect(said(yield* read(status, 200, "gluetun/vpn-status-running.json"))).toEqual([`5000:${noWayOut}`])
      expect(said(yield* watcher.tick!(alertCtx()))).toEqual([`5000:${noWayOut}`])
      yield* TestClock.setTime(65_000)
      expect(said(yield* read(address, 200, "gluetun/publicip.json"))).toEqual(["up"])
      // Its tunnel restarting: stopped, then running before anything went through it, one streak.
      expect(said(yield* read(address, 200, "gluetun/publicip-none.json"))).toEqual([`65000:${noWayOut}`])
      yield* TestClock.setTime(70_000)
      expect(said(yield* read(status, 200, "gluetun/vpn-status-stopped.json"))).toEqual([
        `65000:${downDetail("stopped")}`
      ])
      expect(said(yield* read(status, 200, "gluetun/vpn-status-running.json"))).toEqual([`65000:${noWayOut}`])
      // Its role no longer allows the address: the status alone, which runs.
      expect(said(yield* read(address, 401, "gluetun/publicip-none.json"))).toEqual(["up"])
    }))

  it.effect("running without an address, a port forwarded: up, on either route, until Gluetun forwards none", () =>
    Effect.gen(function*() {
      const watcher = (yield* gluetun).alertWatcher!
      const [status, address, port, portBefore] = watcher.watches(alertCtx())
      const read = (watch: typeof status, code: number, path: string) =>
        watcher.read({ watch: watch!, status: code, body: JSON.stringify(fixture(path)) }, alertCtx())
      yield* TestClock.setTime(5000)
      yield* read(address, 200, "gluetun/publicip-none.json")
      expect(said(yield* read(status, 200, "gluetun/vpn-status-running.json"))).toEqual([`5000:${noWayOut}`])
      // A Gluetun 3.40: its role refuses the new route, the one from before answers.
      expect(said(yield* read(port, 401, "gluetun/portforward.json"))).toEqual([`5000:${noWayOut}`])
      expect(said(yield* read(portBefore, 200, "gluetun/portforwarded-before.json"))).toEqual(["up"])
      expect(said(yield* read(portBefore, 200, "gluetun/portforward-none.json"))).toEqual([`5000:${noWayOut}`])
      // The new route answering speaks before the old one.
      yield* TestClock.setTime(65_000)
      expect(said(yield* read(port, 200, "gluetun/portforward.json"))).toEqual(["up"])
      expect(said(yield* read(port, 200, "gluetun/portforward-none.json"))).toEqual([`65000:${noWayOut}`])
      expect(said(yield* read(port, 200, "gluetun/portforward.json"))).toEqual(["up"])
      // The port no longer read (Quai Home couldn't): nothing shows the VPN lets anything through.
      expect(said(yield* watcher.failed!(port!, "unreachable", alertCtx()))).toEqual([`65000:${noWayOut}`])
      expect(said(yield* read(port, 200, "gluetun/portforward.json"))).toEqual(["up"])
      // Stopped, the port Gluetun still says changes nothing.
      expect(said(yield* read(status, 200, "gluetun/vpn-status-stopped.json"))).toEqual([
        `65000:${downDetail("stopped")}`
      ])
    }))

  it.effect("its address not answering, its status answering: the status alone, the streak goes on", () =>
    Effect.gen(function*() {
      const watcher = (yield* gluetun).alertWatcher!
      const [status, address] = watcher.watches(alertCtx())
      yield* TestClock.setTime(5000)
      yield* watcher.read({
        watch: status!,
        status: 200,
        body: JSON.stringify(fixture("gluetun/vpn-status-stopped.json"))
      }, alertCtx())
      expect(said(yield* watcher.failed!(address!, "unreachable", alertCtx()))).toEqual([
        `5000:${downDetail("stopped")}`
      ])
      expect(said(yield* watcher.read({ watch: address!, status: 502, body: "" }, alertCtx()))).toEqual([
        `5000:${downDetail("stopped")}`
      ])
      // Running, with no address read: Gluetun's word alone, up.
      expect(said(
        yield* watcher.read(
          { watch: status!, status: 200, body: JSON.stringify(fixture("gluetun/vpn-status-running.json")) },
          alertCtx()
        )
      )).toEqual(["up"])
      // Its status not answering is Gluetun not answering.
      yield* watcher.read(
        { watch: address!, status: 200, body: JSON.stringify(fixture("gluetun/publicip-none.json")) },
        alertCtx()
      )
      const [silenced] = yield* watcher.failed!(status!, "unreachable", alertCtx())
      expect(silenced?.raised[0]?.silentOver).toBe(true)
    }))
})

describe("why a download client behind the VPN isn't connectable", () => {
  it("the port Gluetun forwards isn't the one it listens on, or Gluetun forwards none; the same port says nothing", () => {
    expect(forwardedPortNote(51_413, 6881, "qBittorrent")).toEqual(
      "Gluetun forwards port 51413, qBittorrent listens on 6881."
    )
    expect(forwardedPortNote(0, 6881, "qBittorrent")).toEqual("Gluetun forwards no port.")
    expect(forwardedPortNote(51_413, 51_413, "qBittorrent")).toBeUndefined()
  })

  it("the same in French", () => {
    expect(inLanguage(forwardedPortNote(51_413, 6881, "qBittorrent") ?? "", "fr")).toBe(
      "Gluetun redirige le port 51413, qBittorrent écoute sur le 6881."
    )
    expect(inLanguage(forwardedPortNote(0, 6881, "qBittorrent") ?? "", "fr")).toBe("Gluetun ne redirige aucun port.")
  })

  /** Home reads answering these paths with these recordings; `asked` keeps what was read. */
  const readsOf = (answers: Readonly<Record<string, string>>, asked: Array<string> = []) =>
    ({
      read: <A>(read: Read<A>) => {
        asked.push(`${read.service} ${read.path}`)
        const path = answers[read.path]
        return Effect.succeed(path === undefined ? Option.none<A>() : recorded(read, path))
      }
    }) as unknown as HomeReads["Service"]

  const both = {
    [forwardedPortRead.path]: "gluetun/portforward.json",
    [listenPortRead.path]: "qbittorrent/preferences.json"
  }

  it.effect("asked of Gluetun and of the client, when the home has both", () =>
    Effect.gen(function*() {
      const asked: Array<string> = []
      const why = notConnectableWhy(readsOf(both, asked))
      expect(yield* why(alone(qbittorrentClient), ["qbittorrent", "gluetun"])).toEqual(
        "Gluetun forwards port 51413, qBittorrent listens on 6881."
      )
      expect(asked.sort()).toEqual(["gluetun /v1/portforward", "qbittorrent /api/v2/app/preferences"])
    }))

  it.effect("a Gluetun from before /v1/portforward: its old route, and the first of several ports", () =>
    Effect.gen(function*() {
      const before = (path: string) =>
        readsOf({ [forwardedPortBeforeRead.path]: path, [listenPortRead.path]: "qbittorrent/preferences.json" })
      const reached = ["qbittorrent", "gluetun"] as const
      expect(yield* notConnectableWhy(before("gluetun/portforwarded-before.json"))(alone(qbittorrentClient), reached))
        .toEqual(
          "Gluetun forwards port 51413, qBittorrent listens on 6881."
        )
      expect(
        yield* notConnectableWhy(before("gluetun/portforwarded-before-several.json"))(alone(qbittorrentClient), reached)
      ).toEqual("Gluetun forwards port 51413, qBittorrent listens on 6881.")
      expect(Option.map(yield* readForwardedPort(readsOf({})), forwardedPortOf)).toEqual(Option.none())
    }))

  it.effect("a home without Gluetun, or a client that doesn't say its port: nothing asked, nothing said", () =>
    Effect.gen(function*() {
      const asked: Array<string> = []
      const why = notConnectableWhy(readsOf(both, asked))
      expect(yield* why(alone(qbittorrentClient), ["qbittorrent"])).toBeUndefined()
      expect(yield* why(alone(rtorrentClient), ["rtorrent", "gluetun"])).toBeUndefined()
      expect(asked).toEqual([])
    }))

  it.effect("a client on another server isn't behind the home's VPN: nothing asked, nothing said", () =>
    Effect.gen(function*() {
      const asked: Array<string> = []
      const seedbox = { ...alone(qbittorrentClient), filesOnAnotherServer: true }
      expect(yield* notConnectableWhy(readsOf(both, asked))(seedbox, ["qbittorrent", "gluetun"])).toBeUndefined()
      expect(asked).toEqual([])
    }))

  it.effect("either not answering, or Quai Home away: nothing said", () =>
    Effect.gen(function*() {
      const reached = ["qbittorrent", "gluetun"] as const
      const onlyGluetun = readsOf({ [forwardedPortRead.path]: "gluetun/portforward.json" })
      expect(yield* notConnectableWhy(onlyGluetun)(alone(qbittorrentClient), reached)).toBeUndefined()
      const onlyClient = readsOf({ [listenPortRead.path]: "qbittorrent/preferences.json" })
      expect(yield* notConnectableWhy(onlyClient)(alone(qbittorrentClient), reached)).toBeUndefined()
      const away = { read: () => Effect.fail(new HomeOffline({ message: "away" })) } as unknown as HomeReads["Service"]
      expect(yield* notConnectableWhy(away)(alone(qbittorrentClient), reached)).toBeUndefined()
    }))

  it.effect("the Not connectable alert says it after the client's own words, only while peers don't reach it", () =>
    Effect.gen(function*() {
      const asked: Array<string> = []
      const connection = yield* downloadClientConnection("qbittorrent", notConnectableWhy(readsOf(both, asked)))
      const context = alertCtx(defaultAlertSettings, ["qbittorrent", "gluetun"])
      const watcher = connection.alertWatcher!
      const [watch] = watcher.watches(context)
      const read = (path: string) =>
        watcher.read({ watch: watch!, status: 200, body: JSON.stringify(fixture(path)) }, context)
      // Connected: nothing to explain, nothing asked.
      expect(said(yield* read("qbittorrent/transfer-info.json"))).toEqual(["up"])
      expect(asked).toEqual([])
      expect(said(yield* read("qbittorrent/transfer-info-firewalled.json"))).toEqual([
        "0:Firewalled: peers can't reach it, so it hardly seeds. Check the port forwarded to it. Gluetun forwards port 51413, qBittorrent listens on 6881."
      ])
      // The tick keeps what was last said.
      expect(said(yield* watcher.tick!(context))[0]).toContain("Gluetun forwards port 51413")
    }))
})
