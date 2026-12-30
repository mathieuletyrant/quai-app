import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { AlertService } from "./Alerts.ts"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { ServiceInstance } from "./Service.ts"

/**
 * One figure a service says of itself, for its service tile (GLOSSARY): what it counts, and how
 * much, as a count, bytes or a moment, whichever it is.
 */
export const ServiceFigure = Schema.Struct({
  /**
   * What it counts, by a name the app has the words for: `movies`, `series`, `episodes`, `wanted`,
   * `size`, `indexers`, `failing`, `torrents`, `seeding`, `toAnswer`, `approved`, `available`,
   * `subtitlesMissing`, `going`, `next`, `toWinBack`, `struck`, `nextRun`. Names, not a closed
   * list: an app that doesn't know one skips it.
   */
  what: Schema.String,
  count: Schema.optionalKey(Schema.Finite),
  bytes: Schema.optionalKey(Schema.Finite),
  /** Epoch milliseconds. */
  at: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "ServiceFigure" })
export type ServiceFigure = typeof ServiceFigure.Type

/** A service's container (GLOSSARY), found by Quai Home in Docker: the app offers Restart. */
export const ServiceContainer = Schema.Struct({
  /**
   * Epoch milliseconds a restart was asked from Quai, while it restarts: until the service answers
   * again, 2 minutes at most.
   */
  restartingSince: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "ServiceContainer" })
export type ServiceContainer = typeof ServiceContainer.Type

/** One service Quai Home reaches, as the Home's Services tile shows it. */
export const ServiceState = Schema.Struct({
  service: AlertService,
  /** Which of the home's instances of that service; absent for its first, unnamed. */
  instance: Schema.optionalKey(ServiceInstance),
  /** It answered Quai this time. */
  answers: Schema.Boolean,
  /** Its version, as it says it ("6.0.4.10291"). Absent when it didn't say, and for one that says none. */
  version: Schema.optionalKey(Schema.String),
  /** A later version it says it can be updated to (Radarr, Sonarr, Prowlarr). Absent when it has none. */
  newVersion: Schema.optionalKey(Schema.String),
  /**
   * What it says of itself for its service tile: the first is the tile's figure, the next ones its
   * lines. Absent when it said none, and for Gluetun, whose tile reads `vpn`.
   */
  figures: Schema.optionalKey(Schema.Array(ServiceFigure)),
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
   * answers. For the apps from before `vpn`, which the Services screen reads.
   */
  details: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Its container, when Quai Home found it. Absent for one it didn't find, in a home without Docker, and for Gluetun. */
  container: Schema.optionalKey(ServiceContainer)
}).annotate({ identifier: "ServiceState" })
export type ServiceState = typeof ServiceState.Type

/**
 * The home's VPN as Gluetun says it, for the Home's Services and VPN tiles and the Services screen.
 * Absent parts: Gluetun didn't say them.
 */
export const VpnState = Schema.Struct({
  /**
   * Its status in Gluetun's word: `running`, `stopped`, `starting`, `stopping`, `crashed`; or Quai's
   * `no way out`: Gluetun says it runs, but has neither an address nor a forwarded port.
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
  vpn: Schema.optionalKey(VpnState)
}).annotate({ identifier: "ServicesOverview" })
export type ServicesOverview = typeof ServicesOverview.Type

/**
 * A restart (GLOSSARY) that didn't happen, in words: the iPhone doesn't sign its requests, or Docker's
 * own reason.
 */
export class CantRestart extends Schema.TaggedError<CantRestart>()("CantRestart", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** The app's Services tile: whether each service answers, where its site opens, and its container restarted. */
export class ServicesTileGroup extends HttpApiGroup.make("servicesTile")
  .add(
    // `read=now`: every service asked anew, as on a pull. Otherwise answers up to a minute old.
    HttpApiEndpoint.get("overview", "/services", {
      query: { read: Schema.optionalKey(Schema.Literal("now")) },
      success: ServicesOverview
    })
      .annotate(OpenApi.Identifier, "getServices")
  )
  .add(
    // Restart: answers once Docker has restarted the container. NotFound: Quai Home found no container for it.
    HttpApiEndpoint.post("restart", "/services/:service/restart", {
      // A service, or one of its instances by its id (`qbittorrent-2`).
      params: { service: Schema.String },
      error: [CantRestart, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "restartService")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
