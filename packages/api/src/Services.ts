import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { AlertService } from "./Alerts.ts"
import { DeviceAuth, HomeRequired } from "./Devices.ts"

/**
 * A switch on the Services screen that changes how one service runs (GLOSSARY: service control).
 * The app draws it as it comes: it knows no control by its id.
 */
export const ServiceControl = Schema.Struct({
  /** Opaque: what the app sends back to turn it on or off. */
  id: Schema.String,
  /** "Pause every download", "C411". */
  label: Schema.String,
  on: Schema.Boolean,
  /** What the switch doesn't say: "Paused after failures". */
  note: Schema.optionalKey(Schema.String),
  /** Epoch milliseconds the note lasts until, for the app to say in the iPhone's time. */
  noteUntil: Schema.optionalKey(Schema.Finite),
  /** Shown under its service on the Services screen; otherwise only on the service's page. */
  onScreen: Schema.Boolean
}).annotate({ identifier: "ServiceControl" })
export type ServiceControl = typeof ServiceControl.Type

/** One service Quai Home reaches, as the Services screen shows it. */
export const ServiceStatus = Schema.Struct({
  service: AlertService,
  /** It answered Quai this time. */
  answers: Schema.Boolean,
  /** Epoch milliseconds it stopped answering, while its service down alert is on. */
  notAnsweringSince: Schema.optionalKey(Schema.Finite),
  /** Its figures in words: "812 movies · 14 missing · 1 in queue". Absent when it didn't answer. */
  summary: Schema.optionalKey(Schema.String),
  /** The summary says something someone left on (qBittorrent paused): drawn to be seen. */
  attention: Schema.Boolean,
  /** Alerts going on about it: the screen points to them, never repeats them. */
  alerts: Schema.Int,
  /** In the order to show them. Empty when it didn't answer. */
  controls: Schema.Array(ServiceControl),
  /** What its controls are, for its page and the link to it: "Indexers". */
  controlsTitle: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "ServiceStatus" })
export type ServiceStatus = typeof ServiceStatus.Type

export const ServicesOverview = Schema.Struct({
  /** The services Quai Home reaches, in the screen's order. */
  items: Schema.Array(ServiceStatus),
  /** The Home tile's line of figures: "↓ 12.4 MB/s · ↑ 1.1 MB/s · 2 playing". */
  glance: Schema.optionalKey(Schema.String),
  /** The glance says something someone left on (qBittorrent paused). */
  glanceAttention: Schema.Boolean
}).annotate({ identifier: "ServicesOverview" })
export type ServicesOverview = typeof ServicesOverview.Type

export const SetServiceControl = Schema.Struct({ on: Schema.Boolean }).annotate({
  identifier: "SetServiceControl"
})

/** The service refused or failed the change: its answer, in its words. */
export class ControlFailed extends Schema.TaggedError<ControlFailed>()("ControlFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/** The app's Services screen: each service's state, its figures and its controls. */
export class ServicesScreenGroup extends HttpApiGroup.make("servicesScreen")
  .add(
    HttpApiEndpoint.get("overview", "/services", { success: ServicesOverview })
      .annotate(OpenApi.Identifier, "getServices"),
    HttpApiEndpoint.put("setControl", "/services/controls/:id", {
      params: { id: Schema.String },
      payload: SetServiceControl,
      error: [ControlFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "setServiceControl")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
