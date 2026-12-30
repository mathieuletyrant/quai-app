import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { AlertKind, AlertSettings } from "./Activity.ts"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { Service, ServiceInstance } from "./Service.ts"

/**
 * Alerts: something wrong that may last (a service down, the disk filling up, a problem Radarr
 * reports). Unlike a Live Activity, an alert is a plain notification, sent once when it starts and
 * once when it's over; the app's Home shows the ones still going.
 */

export const alertKinds: ReadonlyArray<AlertKind> = AlertKind.literals

/**
 * Whether a kind a home stored (an alert going on, a muted kind) is still an alert's: a planned
 * deletion was one (also as `deletionPlanned`) before it became a fix notified (`FixKind`), and the
 * stored ones are left out.
 */
export const isAlertKind = Schema.is(AlertKind)

/** A service as the app names one: where an alert comes from, what Quai Home reaches. */
export const AlertService = Service.annotate({ identifier: "Service" })

/**
 * A button an alert offers on the app's Home. `testAgain`: the *arr tests its indexers (or proxies,
 * download clients) again. A test that passes clears an indexer's or a download client's failure;
 * Prowlarr's proxies are cleared by its health check, which it then runs, as it does for a problem
 * about none of them. `restartVpn`: Gluetun stops
 * its VPN and starts it again (GLOSSARY: restart the VPN).
 */
export const AlertAction = Schema.Literals(["testAgain", "restartVpn"]).annotate({ identifier: "AlertAction" })
export type AlertAction = typeof AlertAction.Type

/** The service refused or failed an alert's action: its answer, in its words. */
export class AlertActionFailed extends Schema.TaggedError<AlertActionFailed>()("AlertActionFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/** One alert still going. */
export const ActiveAlert = Schema.Struct({
  /** `<kind>:<scope>:<what>`: `serviceDown:radarr:down`. */
  id: Schema.String,
  kind: AlertKind,
  /** "Radarr isn't answering" */
  title: Schema.String,
  /** "87 GB free (4%)" */
  detail: Schema.optionalKey(Schema.String),
  /** The service it's about; absent when it's about the home itself (the media disk). */
  source: Schema.optionalKey(AlertService),
  /** Which of the home's instances of that service; absent for its first, unnamed. */
  instance: Schema.optionalKey(ServiceInstance),
  /** Epoch milliseconds. */
  since: Schema.Finite,
  /** Its buttons; absent when it has none, and from an older Cloud. */
  actions: Schema.optionalKey(Schema.Array(AlertAction))
}).annotate({ identifier: "ActiveAlert" })
export type ActiveAlert = typeof ActiveAlert.Type

export const ActiveAlerts = Schema.Struct({
  /** Oldest first. */
  items: Schema.Array(ActiveAlert),
  /** The kinds the home watches (`AlertSettings`). */
  enabled: Schema.Array(AlertKind),
  /**
   * The services Quai Home reaches: the app offers only the notifications that can happen. Absent
   * from an older Cloud, or while Quai Home is away.
   */
  services: Schema.optionalKey(Schema.Array(AlertService))
}).annotate({ identifier: "ActiveAlerts" })
export type ActiveAlerts = typeof ActiveAlerts.Type

/** The app's Home: the alerts still going, the same on every iPhone; and the home's alert settings. */
export class AlertsGroup extends HttpApiGroup.make("alerts")
  .add(
    HttpApiEndpoint.get("active", "/alerts", { success: ActiveAlerts }).annotate(OpenApi.Identifier, "listAlerts"),
    HttpApiEndpoint.get("settings", "/alerts/settings", { success: AlertSettings })
      .annotate(OpenApi.Identifier, "getAlertSettings"),
    // For every iPhone: a kind turned off ends its alerts without a notification.
    HttpApiEndpoint.put("saveSettings", "/alerts/settings", { payload: AlertSettings, success: AlertSettings })
      .annotate(OpenApi.Identifier, "saveAlertSettings"),
    // Not found: the alert is over, or doesn't offer it.
    HttpApiEndpoint.post("testAgain", "/alerts/:id/test-again", {
      params: { id: Schema.String },
      error: [AlertActionFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "testAlertAgain"),
    // Not found: the alert is over, or doesn't offer it.
    HttpApiEndpoint.post("restartVpn", "/alerts/:id/restart-vpn", {
      params: { id: Schema.String },
      error: [AlertActionFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "restartVpn")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
