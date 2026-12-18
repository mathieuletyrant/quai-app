import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { AlertService } from "./Alerts.ts"
import { DeviceAuth, HomeRequired } from "./Devices.ts"

/** One service Quai Home reaches, as the Home's Services tile shows it. */
export const ServiceState = Schema.Struct({
  service: AlertService,
  /** It answered Quai this time. */
  answers: Schema.Boolean,
  /** Epoch milliseconds it stopped answering, while its service down alert is on. */
  notAnsweringSince: Schema.optionalKey(Schema.Finite),
  /**
   * Its site, at each web address Quai Home gave: at home first, then from outside. The app opens
   * the first that answers, else the last. Absent when it gave none.
   */
  webUrls: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * What it says of itself, a line each: Gluetun's VPN ("VPN up · Amsterdam, Netherlands",
   * "185.107.56.20 · port 51413 forwarded"). Absent when it says nothing more than whether it
   * answers. For the apps from before the Services screen's VPN card, which reads `vpn`.
   */
  details: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "ServiceState" })
export type ServiceState = typeof ServiceState.Type

/**
 * The home's VPN as Gluetun says it, for the Home's Services and VPN tiles and the Services screen.
 * Absent parts: Gluetun didn't say them.
 */
export const VpnState = Schema.Struct({
  /**
   * Its status in Gluetun's word: `running`, `stopped`, `starting`, `stopping`, `crashed`; or Quai's
   * `no way out`: Gluetun says it runs, but nothing went through it (it has no address).
   */
  status: Schema.String,
  /** It runs, and something goes through it. */
  up: Schema.Boolean,
  /** Where it comes out: "Amsterdam, Netherlands". */
  place: Schema.optionalKey(Schema.String),
  /** The address it comes out at, while it is up. */
  address: Schema.optionalKey(Schema.String),
  /** The port its provider forwards, when it forwards one. */
  forwardedPort: Schema.optionalKey(Schema.Finite),
  /** Epoch milliseconds it stopped running, while the home watches VPN down. */
  downSince: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "VpnState" })
export type VpnState = typeof VpnState.Type

export const ServicesOverview = Schema.Struct({
  /** The services Quai Home reaches, in the tile's order. */
  items: Schema.Array(ServiceState),
  /** The home's VPN, when it has Gluetun and Gluetun said its status. */
  vpn: Schema.optionalKey(VpnState),
  /** The tile's line of figures: "↓ 12.4 MB/s · ↑ 1.1 MB/s · 2 playing". */
  glance: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "ServicesOverview" })
export type ServicesOverview = typeof ServicesOverview.Type

/** The app's Services tile: whether each service answers, and where its site opens. */
export class ServicesTileGroup extends HttpApiGroup.make("servicesTile")
  .add(
    HttpApiEndpoint.get("overview", "/services", { success: ServicesOverview })
      .annotate(OpenApi.Identifier, "getServices")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
