import { Context, Schema } from "effect"
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
  OpenApi
} from "effect/http-api"
import {
  ActionType,
  ActivityAttributes,
  ActivityContent,
  ActivityStep,
  AlertSettings,
  CatalogAction,
  CatalogEvent,
  FixKind,
  Flow,
  FlowSubject,
  GoneKind
} from "./Activity.ts"

/** Which APNs server reaches this iPhone: builds from Xcode use development, TestFlight production. */
export const ApnsEnvironment = Schema.Literals(["development", "production"]).annotate({
  identifier: "ApnsEnvironment"
})
export type ApnsEnvironment = typeof ApnsEnvironment.Type

export const DeviceId = Schema.String.pipe(Schema.brand("DeviceId"))
export type DeviceId = typeof DeviceId.Type

/** The iPhone a request comes from, once its bearer token checked out. */
export class CurrentDevice extends Context.Service<CurrentDevice, { readonly id: DeviceId; readonly name: string }>()(
  "quai/CurrentDevice"
) {}

/**
 * Quai Cloud keeps nothing: the paired iPhones, the flows and the activities live at home, in Quai
 * Home. While it isn't connected, the routes that need them answer 503.
 */
export class HomeOffline extends Schema.TaggedError<HomeOffline>()("HomeOffline", {
  message: Schema.String
}, { httpApiStatus: 503 }) {}

/** Every route that reads or writes the home's data: answers `HomeOffline` while Quai Home isn't connected. */
export class HomeRequired extends HttpApiMiddleware.Service<HomeRequired>()("quai/HomeRequired", {
  error: HomeOffline
}) {}

/**
 * A request from an iPhone that has a device key wasn't signed with it, was signed too long ago (or
 * by a clock that is off), or was already answered. Not `Unauthorized`: the iPhone is still paired,
 * and `message` says what to do.
 */
export class InvalidSignature extends Schema.TaggedError<InvalidSignature>()("InvalidSignature", {
  message: Schema.String
}, { httpApiStatus: 403 }) {}

/**
 * Every iPhone route: `Authorization: Bearer <device token>`, the token the pairing returned, and,
 * from an iPhone paired with a device key, the request's signature (`RequestSignature.ts`).
 */
export class DeviceAuth
  extends HttpApiMiddleware.Service<DeviceAuth, { provides: CurrentDevice }>()("quai/DeviceAuth", {
    error: [HttpApiError.Unauthorized, InvalidSignature, HomeOffline],
    security: { bearer: HttpApiSecurity.bearer }
  })
{}

export class InvalidPairingCode extends Schema.TaggedError<InvalidPairingCode>()("InvalidPairingCode", {
  message: Schema.String
}, { httpApiStatus: 403 }) {}

export const PairDevice = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  apnsEnvironment: ApnsEnvironment,
  /** Left out until the iPhone allows Live Activities. */
  pushToStartToken: Schema.optionalKey(Schema.String),
  /** The iPhone's time zone (IANA, "Europe/Paris"): the home's day and evening follow it. */
  timeZone: Schema.optionalKey(Schema.String),
  /** The APNs device token for notifications (alerts), when the user already allowed them. */
  notificationToken: Schema.optionalKey(Schema.String),
  /**
   * The iPhone's device key: its Ed25519 public key (the 32 raw bytes, base64). With it, the home
   * answers only the requests this iPhone signed. Left out by an app from before: its token alone.
   */
  deviceKey: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{43}=$/)))
}).annotate({ identifier: "PairDevice" })

export const PairedDevice = Schema.Struct({
  deviceId: DeviceId,
  /** Secret: the app keeps it in the Keychain and sends it as a bearer token. */
  token: Schema.String
}).annotate({ identifier: "PairedDevice" })

export const UpdateDevice = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  pushToStartToken: Schema.optionalKey(Schema.String),
  timeZone: Schema.optionalKey(Schema.String),
  /** The APNs device token for notifications (alerts), once the user allowed them. */
  notificationToken: Schema.optionalKey(Schema.String),
  /**
   * Quiet: a Focus with Quai's filter is on. A download starts no Live Activity on a quiet iPhone;
   * it gets a notification once ready instead.
   */
  quiet: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "UpdateDevice" })

export const ActivityToken = Schema.Struct({
  mediaKey: Schema.String,
  pushToken: Schema.String
}).annotate({ identifier: "ActivityToken" })

/**
 * The Live Activities still on this iPhone's screen, by key. The server forgets the others (the
 * user swiped them away) and shows them again at their next real change.
 */
export const ShownActivities = Schema.Struct({
  keys: Schema.Array(Schema.String)
}).annotate({ identifier: "ShownActivities" })

/** One flow on one iPhone: on or off, the steps it hides (never the last), the Jellyfin devices it follows. */
export const FlowPreference = Schema.Struct({
  enabled: Schema.Boolean,
  hiddenSteps: Schema.Array(Schema.String),
  /**
   * Playback flows: the Jellyfin devices, by name, whose playbacks this iPhone shows, among those
   * the flow follows. Absent: every one of them.
   */
  devices: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "FlowPreference" })
export type FlowPreference = typeof FlowPreference.Type

/**
 * The Home tab's tiles as this iPhone set them (GLOSSARY: Home tiles), by name: `toFix`, `requests`,
 * `upcoming`, `alerts`, `recentlyAdded`, `wanted`, `storage`, `services`. Names, not a closed list: an app that
 * doesn't know one skips it, and a tile missing from `order` goes last.
 */
export const HomeTiles = Schema.Struct({
  /** Top to bottom; Recently added and Wanted share a row, placed where the first of them is. */
  order: Schema.Array(Schema.String),
  hidden: Schema.Array(Schema.String)
}).annotate({ identifier: "HomeTiles" })
export type HomeTiles = typeof HomeTiles.Type

/** What this iPhone wants to receive, per flow id. A flow left out: on, every step. */
export const DevicePreferences = Schema.Struct({
  flows: Schema.Record(Schema.String, FlowPreference),
  /**
   * The alerts this iPhone wants, and their thresholds. Absent: as the home was set before alerts
   * were per iPhone (its console's settings, the muted kinds off), else the defaults.
   */
  alerts: Schema.optionalKey(AlertSettings),
  /**
   * Alerts this iPhone muted before it had its own settings: read once, to make `alerts`. Kinds as
   * they were then: those no longer an alert's (`plannedDeletion`) are ignored.
   */
  mutedAlerts: Schema.optionalKey(Schema.Array(Schema.String)),
  /** What this iPhone wants notified once gone. Absent: nothing, Gone is off until turned on. */
  gone: Schema.optionalKey(Schema.Array(GoneKind)),
  /**
   * The fixes this iPhone wants notified when a new one appears on the To fix list. Absent:
   * `defaultNotifiedFixKinds` (planned deletion, import blocked, stuck removal).
   */
  fixes: Schema.optionalKey(Schema.Array(FixKind)),
  /** The Seerr user this iPhone requests as. Absent: Seerr's admin, the owner of Quai Home's key. */
  seerrUserId: Schema.optionalKey(Schema.Int),
  /** The Home tab's tiles, ordered and hidden. Absent: every tile, in the app's order. */
  homeTiles: Schema.optionalKey(HomeTiles)
}).annotate({ identifier: "DevicePreferences" })
export type DevicePreferences = typeof DevicePreferences.Type

/** A Jellyfin device a playback flow can follow: a TV, a player, a browser. Never an iPhone of Quai's. */
export const JellyfinDevice = Schema.Struct({
  /** As Jellyfin names it, and as filters and preferences list it. */
  name: Schema.String,
  /** The Jellyfin user who last played on it, when Jellyfin says. */
  lastUser: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "JellyfinDevice" })
export type JellyfinDevice = typeof JellyfinDevice.Type

/** A flow as the iPhone lists it in its settings. */
export const FlowSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  enabled: Schema.Boolean,
  /** What its activities follow: the app's Home groups them by it. */
  subject: FlowSubject,
  color: Schema.String,
  icon: Schema.String,
  steps: Schema.Array(ActivityStep),
  /**
   * Playback flows: the Jellyfin devices it can follow, most recently used first, for an iPhone to
   * choose from. Its filter's devices when it has some, else every device Jellyfin knows. Absent
   * when Jellyfin couldn't be read.
   */
  devices: Schema.optionalKey(Schema.Array(JellyfinDevice))
}).annotate({ identifier: "FlowSummary" })

/** A button pressed on a Live Activity. */
export const ActivityAction = Schema.Struct({
  /** `attributes.key` of the activity. */
  key: Schema.String,
  action: ActionType
}).annotate({ identifier: "ActivityAction" })

export class InvalidAction extends Schema.TaggedError<InvalidAction>()("InvalidAction", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** The test notification can't go: Quai Home holds no notification token for this iPhone. */
export class NoNotificationToken extends Schema.TaggedError<NoNotificationToken>()("NoNotificationToken", {
  message: Schema.String
}, { httpApiStatus: 409 }) {}

/** Apple or Quai Cloud refused the test notification: `message` says what they answered. */
export class NotificationRefused extends Schema.TaggedError<NotificationRefused>()("NotificationRefused", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

export const RunningActivity = Schema.Struct({
  attributes: ActivityAttributes,
  content: ActivityContent
}).annotate({ identifier: "RunningActivity" })

/** Routes the iPhone app calls. */
export class DevicesGroup extends HttpApiGroup.make("devices")
  .add(
    HttpApiEndpoint.post("pair", "/devices", { payload: PairDevice, success: PairedDevice, error: InvalidPairingCode })
      .annotate(OpenApi.Identifier, "pairDevice")
  )
  .add(
    HttpApiEndpoint.patch("update", "/devices/me", { payload: UpdateDevice }).annotate(
      OpenApi.Identifier,
      "updateDevice"
    )
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.post("activityToken", "/devices/me/activity-tokens", { payload: ActivityToken }).annotate(
      OpenApi.Identifier,
      "reportActivityToken"
    )
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.put("shownActivities", "/devices/me/activities/shown", { payload: ShownActivities })
      .annotate(OpenApi.Identifier, "reportShownActivities")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.post("testNotification", "/devices/me/test-notification", {
      error: [NoNotificationToken, NotificationRefused]
    })
      .annotate(OpenApi.Identifier, "sendTestNotification")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.get("preferences", "/devices/me/preferences", { success: DevicePreferences })
      .annotate(OpenApi.Identifier, "getPreferences")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.put("savePreferences", "/devices/me/preferences", {
      payload: DevicePreferences,
      success: DevicePreferences
    })
      .annotate(OpenApi.Identifier, "savePreferences")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.get("flows", "/flows", { success: Schema.Array(FlowSummary) })
      .annotate(OpenApi.Identifier, "listFlows")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.post("action", "/activities/actions", {
      payload: ActivityAction,
      error: [InvalidAction, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "performAction")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.get("activities", "/activities", { success: Schema.Array(RunningActivity) }).annotate(
      OpenApi.Identifier,
      "listActivities"
    )
      .middleware(DeviceAuth)
  )
  .middleware(HomeRequired)
  .prefix("/api")
{}

export const PairingCode = Schema.Struct({
  code: Schema.String,
  expiresAt: Schema.DateTimeUtcFromString,
  /**
   * What the QR code holds, read by the app's scanner:
   * `quai://pair?code=…&url=…&url=…&header=Name%3A%20value&header=…`, every value
   * percent-encoded. `header` carries the access headers (`QUAI_CLOUD_PUBLIC_HEADERS`), names and
   * values: apps that predate them ignore it. The console adds `console=…`, its own address, for
   * the app's "Open the console": Quai Cloud serves none.
   */
  link: Schema.String,
  /** The access headers the link carries, by name only: their values are secrets. */
  accessHeaderNames: Schema.Array(Schema.String)
}).annotate({ identifier: "PairingCode" })

export const DeviceSummary = Schema.Struct({
  id: DeviceId,
  name: Schema.String,
  apnsEnvironment: ApnsEnvironment,
  canStartActivities: Schema.Boolean,
  /** Quai Home holds its token for notifications: alerts and what is gone reach it. */
  canNotify: Schema.optionalKey(Schema.Boolean),
  /** Paired with a device key: the home answers only what this iPhone signed. */
  signsRequests: Schema.optionalKey(Schema.Boolean),
  pairedAt: Schema.DateTimeUtcFromString,
  lastSeenAt: Schema.optionalKey(Schema.DateTimeUtcFromString)
}).annotate({ identifier: "DeviceSummary" })

/** Routes only the console calls. They stay behind the host's login (Umbrel, Cloudflare Access). */
export class ConsoleGroup extends HttpApiGroup.make("console")
  .add(
    HttpApiEndpoint.post("createPairingCode", "/pairing-codes", {
      payload: Schema.Struct({ serverUrls: Schema.Array(Schema.String) }),
      success: PairingCode
    }).annotate(OpenApi.Identifier, "createPairingCode")
  )
  .add(
    HttpApiEndpoint.get("devices", "/devices", { success: Schema.Array(DeviceSummary) }).annotate(
      OpenApi.Identifier,
      "listDevices"
    )
  )
  .add(
    HttpApiEndpoint.delete("removeDevice", "/devices/:id", { params: { id: DeviceId }, error: HttpApiError.NotFound })
      .annotate(OpenApi.Identifier, "removeDevice")
  )
  .middleware(HomeRequired)
  .prefix("/console-api")
{}

/**
 * How the app reaches Quai Cloud from outside: Quai Cloud's own configuration (`QUAI_CLOUD_PUBLIC_URL`,
 * `QUAI_CLOUD_PUBLIC_HEADERS`). The access headers are those a reverse proxy in front of the Cloud
 * requires (a Cloudflare Access service token, say): shown by name only.
 */
export const ConnectionSettings = Schema.Struct({
  publicUrl: Schema.optionalKey(Schema.String),
  accessHeaderNames: Schema.Array(Schema.String)
}).annotate({ identifier: "ConnectionSettings" })
export type ConnectionSettings = typeof ConnectionSettings.Type

/** What the console's Settings page shows of the public address. Read-only: it is set on Quai Cloud. */
export class ConnectionGroup extends HttpApiGroup.make("connection")
  .add(
    HttpApiEndpoint.get("connectionSettings", "/connection-settings", { success: ConnectionSettings })
      .annotate(OpenApi.Identifier, "getConnectionSettings")
  )
  .prefix("/console-api")
{}

/** The Apple push key: Quai Cloud's own configuration (`QUAI_APNS_*`), never home data. */
export const PushSettings = Schema.Struct({
  configured: Schema.Boolean,
  keyId: Schema.optionalKey(Schema.String),
  teamId: Schema.optionalKey(Schema.String),
  /** The iOS app's bundle id the pushes target. */
  topic: Schema.String
}).annotate({ identifier: "PushSettings" })
export type PushSettings = typeof PushSettings.Type

/** What the console's Settings page shows of the push key. Read-only: it is set on Quai Cloud. */
export class PushGroup extends HttpApiGroup.make("push")
  .add(
    HttpApiEndpoint.get("pushSettings", "/push-settings", { success: PushSettings }).annotate(
      OpenApi.Identifier,
      "getPushSettings"
    )
  )
  .prefix("/console-api")
{}

export class InvalidFlow extends Schema.TaggedError<InvalidFlow>()("InvalidFlow", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/**
 * Flows, edited in the app: the full flows, the catalog to build them from, and saving, deleting,
 * resetting and testing one. Every paired iPhone edits the same flows, kept by Quai Home.
 */
export class FlowsGroup extends HttpApiGroup.make("flows")
  .add(
    HttpApiEndpoint.get("list", "/flows/all", { success: Schema.Array(Flow) }).annotate(
      OpenApi.Identifier,
      "listAllFlows"
    )
  )
  .add(
    HttpApiEndpoint.get("catalog", "/flows/catalog", { success: Schema.Array(CatalogEvent) }).annotate(
      OpenApi.Identifier,
      "getCatalog"
    )
  )
  .add(
    HttpApiEndpoint.get("actions", "/flows/actions", { success: Schema.Array(CatalogAction) })
      .annotate(OpenApi.Identifier, "getActionCatalog")
  )
  .add(
    HttpApiEndpoint.put("save", "/flows/:id", {
      params: { id: Schema.String },
      payload: Flow,
      success: Flow,
      error: InvalidFlow
    })
      .annotate(OpenApi.Identifier, "saveFlow")
  )
  .add(
    HttpApiEndpoint.delete("remove", "/flows/:id", {
      params: { id: Schema.String },
      error: [InvalidFlow, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "removeFlow")
  )
  .add(
    HttpApiEndpoint.post("reset", "/flows/:id/reset", {
      params: { id: Schema.String },
      success: Flow,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "resetFlow")
  )
  .add(
    /** Plays the flow's steps on the iPhone that asks, with its own choices for the flow. */
    HttpApiEndpoint.post("test", "/flows/:id/test", {
      params: { id: Schema.String },
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "testFlow")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
