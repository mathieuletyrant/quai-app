import { type HomeProtocol, journalSourceNames, say, type VpnState } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import { type AlertState, alertState } from "../alerts/Alerts.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import type { DownloadClient } from "./downloadClient.ts"
import { type Integration, readSnapshot, type Snapshot, watchOf } from "./Integration.ts"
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

/**
 * The port the VPN's provider forwards to Gluetun: `port`, 0 when it forwards none. Gluetun 3.40
 * says `ports` alone when it forwards several: the first is the one a download client listens on.
 */
export const ForwardedPort = Schema.Struct({
  port: Schema.optional(Schema.Number),
  ports: Schema.optional(Schema.NullOr(Schema.Array(Schema.Number)))
})
export type ForwardedPort = typeof ForwardedPort.Type

export const forwardedPortOf = (said: ForwardedPort): number => said.port ?? said.ports?.[0] ?? 0

export const forwardedPortRead: Read<ForwardedPort> = { service, path: "/v1/portforward", schema: ForwardedPort }

/**
 * Where Gluetun 3.40 and before say it. They don't know `/v1/portforward`, and refuse to start with
 * a role that lists it; the ones after redirect this route to it.
 */
export const forwardedPortBeforeRead: Read<ForwardedPort> = {
  service,
  path: "/v1/openvpn/portforwarded",
  schema: ForwardedPort
}

/** The forwarded port from whichever route this Gluetun has and its role allows; None when neither answers. */
export const readForwardedPort = (reads: HomeReads["Service"]) =>
  Effect.flatMap(
    reads.read(forwardedPortRead),
    (said) => Option.isSome(said) ? Effect.succeed(said) : reads.read(forwardedPortBeforeRead)
  )

export const vpnRunning = "running"

/** Quai's word for a VPN Gluetun says runs while nothing shows that anything goes through it (GLOSSARY: VPN). */
export const vpnNoWayOut = "no way out"

/** Gluetun answered for its address, and has none. */
const hasNoAddress = (ip: Option.Option<PublicIp>) => Option.isSome(ip) && (ip.value.public_ip ?? "") === ""

/** Gluetun says a port forwarded: it got it through its VPN, and forgets it when the VPN stops. */
const forwardsPort = (port: Option.Option<ForwardedPort>) => Option.isSome(port) && forwardedPortOf(port.value) > 0

/**
 * The VPN's status as Quai says it: Gluetun's word, but *no way out* for one it says runs without
 * an address nor a forwarded port. Gluetun says `running` as soon as the tunnel is set up,
 * WireGuard's silent or not, so `running` alone shows nothing. Its address shows the VPN lets
 * things through, but its absence doesn't show the opposite: Gluetun looks it up once each time
 * the tunnel starts and never again, so a lookup that failed (its DNS not ready yet) leaves a
 * working VPN without one. A forwarded port shows it too. Its address not read (a role that
 * doesn't allow the route): Gluetun's word alone.
 */
export const vpnStatusOf = (
  status: string,
  ip: Option.Option<PublicIp>,
  port: Option.Option<ForwardedPort>
): string => status === vpnRunning && hasNoAddress(ip) && !forwardsPort(port) ? vpnNoWayOut : status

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
 * The VPN as the app shows it: its status (`vpnStatusOf`), where it comes out, the port forwarded,
 * and since when it is down (`downSince`, while the home watches VPN down). What Gluetun didn't
 * answer (or its role doesn't allow) is left out; no status read: no VPN to show.
 */
export const vpnStateOf = (
  status: Option.Option<VpnStatus>,
  ip: Option.Option<PublicIp>,
  port: Option.Option<ForwardedPort>,
  downSince?: number
): Option.Option<VpnState> =>
  Option.map(status, (said) => {
    const word = vpnStatusOf(said.status, ip, port)
    const up = word === vpnRunning
    const place = Option.getOrElse(Option.map(ip, placeOf), () => "")
    // Down, the address Gluetun last had is no longer the VPN's.
    const address = up ? Option.getOrUndefined(ip)?.public_ip ?? "" : ""
    const forwarded = Option.getOrElse(Option.map(port, forwardedPortOf), () => 0)
    return {
      status: word,
      up,
      ...(up && place !== "" ? { place } : {}),
      ...(address === "" ? {} : { address }),
      ...(forwarded > 0 ? { forwardedPort: forwarded } : {}),
      ...(up || downSince === undefined ? {} : { downSince })
    }
  })

/**
 * What the Services screen of an app from before its VPN card says under Gluetun: its VPN and where
 * it comes out, then its address and the port forwarded. No VPN to show: no line.
 */
/** A status as it is shown: Gluetun's own word as it is, Quai's (*no way out*) in each language. */
const statusWords = (status: string) => status === vpnNoWayOut ? say({ en: vpnNoWayOut, fr: "sans issue" }) : status

export const vpnDetails = (vpn: Option.Option<VpnState>): ReadonlyArray<string> =>
  Option.match(vpn, {
    onNone: () => [],
    onSome: (said) =>
      [
        [
          said.up
            ? say({ en: "VPN up", fr: "VPN actif" })
            : say({
              en: `VPN down · ${statusWords(said.status)}`,
              fr: `VPN hors service · ${statusWords(said.status)}`
            }),
          said.place ?? ""
        ],
        [
          said.address ?? "",
          said.forwardedPort === undefined
            ? ""
            : say({ en: `port ${said.forwardedPort} forwarded`, fr: `port ${said.forwardedPort} redirigé` })
        ]
      ].map((parts) => parts.filter((part) => part !== "").join(" · ")).filter((line) => line !== "")
  })

// The VPN down alert: Gluetun answers, its VPN doesn't run.

export const vpnWatchId = "gluetun:vpn"

/** Its address, watched with its status: what shows that a VPN Gluetun says runs lets things through. */
export const publicIpWatchId = "gluetun:publicip"

/** Its forwarded port, watched too: what shows it when Gluetun missed its address. */
export const forwardedPortWatchId = "gluetun:portforward"

/** The same, on the route Gluetun 3.40 and before answer on: both are watched, this Gluetun answers on one. */
export const forwardedPortBeforeWatchId = "gluetun:portforwarded"

/** How often Quai Home reads the VPN's status, address and forwarded port while the home watches VPN down. */
export const vpnEverySeconds = 60

const up = alertState("vpnDown", service, [])

/** The VPN not running since `since`: an alert once it lasts the home's minutes, with its button. */
const down = (since: number, status: string, silenced: boolean): AlertState =>
  alertState("vpnDown", service, [{
    what: "vpnDown",
    title: say({ en: "The VPN is down", fr: "Le VPN est hors service" }),
    detail: status === vpnNoWayOut
      ? say({
        en:
          "Gluetun says its VPN runs, but nothing shows that anything goes through it: it has no address to come out at and no forwarded port. What goes out through it neither downloads nor seeds.",
        fr:
          "Gluetun dit que son VPN tourne, mais rien ne montre que quoi que ce soit y passe\u00a0: il n'a ni adresse de sortie ni port redirigé. Ce qui sort par lui ne télécharge plus et n'est plus en seed."
      })
      : say({
        en: `Gluetun says its VPN is ${status}: what goes out through it neither downloads nor seeds.`,
        fr:
          `Gluetun dit que son VPN est «\u00a0${status}\u00a0»\u00a0: ce qui sort par lui ne télécharge plus et n'est plus en seed.`
      }),
    over: silenced
      ? say({
        en: "Gluetun no longer answers: its VPN isn't read",
        fr: "Gluetun ne répond plus\u00a0: son VPN n'est pas lu"
      })
      : say({ en: "The VPN is up again", fr: "Le VPN est de nouveau actif" }),
    measure: { _tag: "VpnDownSince", since },
    actions: ["restartVpn"],
    ...(silenced ? { silentOver: true } : {})
  }])

export const makeVpnState = () =>
  makeLastingState<string>({ fine: (status) => status === vpnRunning, going: down, over: up })

/**
 * Gluetun's VPN, its status, address and forwarded port read every minute while the home watches
 * VPN down, said as `vpnStatusOf` says them. Its status in a 5xx or a failed read is Gluetun not
 * answering, Service down's: the alert ends without a word. Its status refused otherwise (a 401:
 * its role doesn't allow the route) says nothing, nor an answer Quai can't read. Its address or its
 * port not answered or refused, the status answering all the same, is left out, as unread: Quai
 * Home polls each route on its own.
 */
export const gluetun = Effect.sync((): Integration => {
  const state = makeVpnState()
  let status: string | undefined
  let ip = Option.none<PublicIp>()
  let port = Option.none<ForwardedPort>()
  let portBefore = Option.none<ForwardedPort>()
  // No snapshot: `failed`, a read Quai Home couldn't make.
  const kept = <A>(read: Read<A>, keep: (said: Option.Option<A>) => void) => (snapshot?: Snapshot) =>
    Effect.map(snapshot?.status === 200 ? readSnapshot(read, snapshot) : Effect.succeed(Option.none<A>()), keep)
  const beside: Readonly<Record<string, (snapshot?: Snapshot) => Effect.Effect<void>>> = {
    [publicIpWatchId]: kept(publicIpRead, (said) => {
      ip = said
    }),
    [forwardedPortWatchId]: kept(forwardedPortRead, (said) => {
      port = said
    }),
    [forwardedPortBeforeWatchId]: kept(forwardedPortBeforeRead, (said) => {
      portBefore = said
    })
  }
  const observe = () =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      state.observe(
        // The port as `readForwardedPort` reads it: the new route's, else the one from before.
        status === undefined ? undefined : vpnStatusOf(status, ip, Option.orElse(port, () => portBefore)),
        now
      ))
  return {
    service,
    alertWatcher: {
      watches: (context) =>
        context.alerts.vpnDown.enabled && context.services.includes(service)
          ? [
            watchOf(vpnWatchId, vpnStatusRead, vpnEverySeconds),
            watchOf(publicIpWatchId, publicIpRead, vpnEverySeconds),
            watchOf(forwardedPortWatchId, forwardedPortRead, vpnEverySeconds),
            watchOf(forwardedPortBeforeWatchId, forwardedPortBeforeRead, vpnEverySeconds)
          ]
          : [],
      read: (snapshot) =>
        Effect.gen(function*() {
          const keep = beside[snapshot.watch.id]
          if (keep !== undefined) {
            yield* keep(snapshot)
            return yield* observe()
          }
          if (snapshot.status >= 500) return state.notAnswering()
          if (snapshot.status !== 200) return []
          const vpn = yield* readSnapshot(vpnStatusRead, snapshot)
          if (Option.isNone(vpn)) return []
          status = vpn.value.status
          return yield* observe()
        }),
      failed: (watch) => {
        const keep = beside[watch.id]
        return keep === undefined ? Effect.sync(state.notAnswering) : Effect.andThen(keep(), observe())
      },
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
  if (forwarded === 0) return say({ en: "Gluetun forwards no port.", fr: "Gluetun ne redirige aucun port." })
  return forwarded === listens ? undefined : say({
    en: `Gluetun forwards port ${forwarded}, ${client} listens on ${listens}.`,
    fr: `Gluetun redirige le port ${forwarded}, ${client} écoute sur le ${listens}.`
  })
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
  return Effect.all([readForwardedPort(reads), reads.read(listenPortRead)], { concurrency: "unbounded" }).pipe(
    Effect.map(([forwarded, listens]) =>
      Option.isSome(forwarded) && Option.isSome(listens)
        ? forwardedPortNote(forwardedPortOf(forwarded.value), listens.value.port, journalSourceNames[client.service])
        : undefined
    ),
    Effect.catchTag("HomeOffline", () => Effect.succeed(undefined))
  )
}
