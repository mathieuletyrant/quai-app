import { type HomeProtocol, journalSourceNames } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import type { DownloadClient } from "./downloadClient.ts"
import { type Integration, readSnapshot, watchOf } from "./Integration.ts"
import { makeLastingState } from "./lasting.ts"

/**
 * Gluetun, through its control server (port 8000). Every route is refused until a role of its
 * `config.toml` allows it: the key Quai Home sends (`X-API-Key`) is that role's. A route the role
 * leaves out answers 401, and what Quai reads from it is left out.
 */
const service = "gluetun"

/** Its VPN as it says it: `running`, else `starting`, `stopping`, `stopped`, `crashed`. */
export const VpnStatus = Schema.Struct({ status: Schema.String })
export type VpnStatus = typeof VpnStatus.Type

export const vpnStatusRead: Read<VpnStatus> = { service, path: "/v1/vpn/status", schema: VpnStatus }

/** Where the VPN comes out: its address (empty while the VPN is down) and, when Gluetun found them, its place. */
export const PublicIp = Schema.Struct({
  public_ip: Schema.optional(Schema.String),
  country: Schema.optional(Schema.String),
  city: Schema.optional(Schema.String)
})
export type PublicIp = typeof PublicIp.Type

export const publicIpRead: Read<PublicIp> = { service, path: "/v1/publicip/ip", schema: PublicIp }

/** The port the VPN's provider forwards to Gluetun; 0 when it forwards none. */
export const ForwardedPort = Schema.Struct({ port: Schema.Number })
export type ForwardedPort = typeof ForwardedPort.Type

export const forwardedPortRead: Read<ForwardedPort> = { service, path: "/v1/portforward", schema: ForwardedPort }

export const vpnRunning = "running"

/** Gluetun stopping its VPN, or starting it: it answers once that is done, in a few seconds. */
export const vpnStatusCall = (status: "stopped" | "running"): CallRequest => ({
  service,
  method: "PUT",
  path: "/v1/vpn/status",
  body: { status }
})

/** How long Gluetun is given to stop its VPN, then to start it: it connects before it answers. */
export const vpnRestartTimeoutMs = 30_000

/** "Amsterdam, Netherlands", "Netherlands"; nothing when Gluetun found no place. */
const placeOf = (ip: PublicIp) => [ip.city, ip.country].filter((part) => part !== undefined && part !== "").join(", ")

/**
 * What the Services screen says under Gluetun: its VPN and where it comes out, then its address and
 * the port forwarded. What Gluetun didn't answer (or its role doesn't allow) is left out; nothing
 * read: no line.
 */
export const vpnDetails = (
  status: Option.Option<VpnStatus>,
  ip: Option.Option<PublicIp>,
  port: Option.Option<ForwardedPort>
): ReadonlyArray<string> => {
  const up = Option.map(status, (said) => said.status === vpnRunning)
  const place = Option.getOrElse(Option.map(ip, placeOf), () => "")
  const first = Option.match(status, {
    onNone: () => [],
    onSome: (said) => said.status === vpnRunning ? ["VPN up", place] : [`VPN ${said.status}`]
  })
  // Down, the address Gluetun last had is no longer the VPN's.
  const address = Option.getOrElse(up, () => true) ? Option.getOrUndefined(ip)?.public_ip ?? "" : ""
  const forwarded = Option.match(port, {
    onNone: () => "",
    onSome: (said) => said.port > 0 ? `port ${said.port} forwarded` : ""
  })
  return [first, [address, forwarded]].map((parts) => parts.filter((part) => part !== "").join(" · ")).filter((line) =>
    line !== ""
  )
}

// The VPN down alert: Gluetun answers, its VPN doesn't run.

export const vpnWatchId = "gluetun:vpn"

/** How often Quai Home reads the VPN's status while the home watches VPN down. */
export const vpnEverySeconds = 60

const up = alertState("vpnDown", service, [])

/** The VPN not running since `since`: an alert once it lasts the home's minutes, with its button. */
const down = (since: number, status: string, silenced: boolean): AlertState =>
  alertState("vpnDown", service, [{
    what: "vpnDown",
    title: "The VPN is down",
    detail: `Gluetun says its VPN is ${status}: what goes out through it neither downloads nor seeds.`,
    over: silenced ? "Gluetun no longer answers: its VPN isn't read" : "The VPN is up again",
    measure: { _tag: "VpnDownSince", since },
    actions: ["restartVpn"],
    ...(silenced ? { silentOver: true } : {})
  }])

export const makeVpnState = () =>
  makeLastingState<string>({ fine: (status) => status === vpnRunning, going: down, over: up })

/**
 * Gluetun's VPN, read every minute while the home watches VPN down. A 5xx or a failed read is
 * Gluetun not answering, Service down's: the alert ends without a word. Another refusal (a 401: its
 * role doesn't allow the route) says nothing, nor an answer Quai can't read.
 */
export const gluetun = Effect.sync((): Integration => {
  const state = makeVpnState()
  return {
    service,
    alertWatcher: {
      watches: (context) =>
        context.alerts.vpnDown.enabled && context.services.includes(service)
          ? [watchOf(vpnWatchId, vpnStatusRead, vpnEverySeconds)]
          : [],
      read: (snapshot) =>
        Effect.gen(function*() {
          if (snapshot.status >= 500) return state.notAnswering()
          if (snapshot.status !== 200) return []
          const vpn = yield* readSnapshot(vpnStatusRead, snapshot)
          return state.observe(Option.getOrUndefined(vpn)?.status, yield* Clock.currentTimeMillis)
        }),
      failed: () => Effect.sync(state.notAnswering),
      tick: () => Effect.sync(state.going)
    },
    actions: {}
  }
})

// Why a download client behind the VPN isn't connectable: the port forwarded isn't the one it listens on.

/**
 * What the port Gluetun forwards says of a client peers can't reach: none forwarded, or another
 * than the one the client listens on. Nothing when they are the same: the reason is elsewhere.
 */
export const forwardedPortNote = (forwarded: number, listens: number, client: string): string | undefined => {
  if (forwarded === 0) return "Gluetun forwards no port."
  return forwarded === listens ? undefined : `Gluetun forwards port ${forwarded}, ${client} listens on ${listens}.`
}

/**
 * Asks Gluetun and the client, when a home has Gluetun and the client says its port: what
 * `forwardedPortNote` makes of them. Nothing when either didn't answer, or Quai Home is away.
 */
export const notConnectableWhy = (reads: HomeReads["Service"]) =>
(
  client: Pick<DownloadClient, "service" | "listenPortRead">,
  reached: ReadonlyArray<HomeProtocol.HomeService>
): Effect.Effect<string | undefined> => {
  const listenPortRead = client.listenPortRead
  if (listenPortRead === undefined || !reached.includes(service)) return Effect.succeed(undefined)
  return Effect.all([reads.read(forwardedPortRead), reads.read(listenPortRead)], { concurrency: "unbounded" }).pipe(
    Effect.map(([forwarded, listens]) =>
      Option.isSome(forwarded) && Option.isSome(listens)
        ? forwardedPortNote(forwarded.value.port, listens.value.port, journalSourceNames[client.service])
        : undefined
    ),
    Effect.catchTag("HomeOffline", () => Effect.succeed(undefined))
  )
}
