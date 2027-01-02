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
  AlertKind,
  CatalogAction,
  CatalogEvent,
  FixKind,
  Flow,
  FollowedViewers,
  GoneKind,
  PerIphoneAlertSettings
} from "./Activity.ts"
import { TitleKind } from "./Title.ts"

/** Which APNs server reaches this iPhone: builds from Xcode use development, TestFlight production. */
export const ApnsEnvironment = Schema.Literals(["development", "production"]).annotate({
  identifier: "ApnsEnvironment"
})
export type ApnsEnvironment = typeof ApnsEnvironment.Type

export const DeviceId = Schema.String.pipe(Schema.brand("DeviceId"))
export type DeviceId = typeof DeviceId.Type

/** The iPhone a request comes from, once its bearer token checked out. */
export class CurrentDevice extends Context.Service<CurrentDevice, {
  readonly id: DeviceId
  readonly name: string
  /** It has a device key: it signed this request. False: known by its token alone. */
  readonly signs: boolean
}>()("quai/CurrentDevice") {}

/**
 * Quai Cloud keeps nothing: the paired iPhones, the flows and the activities live at home, in Quai
 * Home. While it isn't connected, the routes that need them answer 503.
 */
export class HomeOffline extends Schema.TaggedError<HomeOffline>()("HomeOffline", {
  message: Schema.String
}, { httpApiStatus: 503 }) {}

/**
 * Quai Cloud refused this home's Quai Home at its handshake: one of the two is too old for the
 * other's protocol (`outdated` says which to update), so nothing reaches the home until it is
 * updated. Answered by Quai Cloud instead of `HomeOffline`, with what to do in `message`.
 */
export class UpdateRequired extends Schema.TaggedError<UpdateRequired>()("UpdateRequired", {
  message: Schema.String,
  outdated: Schema.Literals(["quaiHome", "quaiCloud"])
}, { httpApiStatus: 503 }) {}

/**
 * Every route that reads or writes the home's data: answers `HomeOffline` while Quai Home isn't
 * connected, `UpdateRequired` when Quai Cloud refused it for its version.
 */
export class HomeRequired extends HttpApiMiddleware.Service<HomeRequired>()("quai/HomeRequired", {
  error: [HomeOffline, UpdateRequired]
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
    error: [HttpApiError.Unauthorized, InvalidSignature, HomeOffline, UpdateRequired],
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
  /** The language the app is shown in on this iPhone ("fr"): its notifications and Live Activities are written in it. */
  language: Schema.optionalKey(Schema.String),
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
  /** The language the app is shown in on this iPhone, told each time the app comes to the front. */
  language: Schema.optionalKey(Schema.String),
  /** The APNs device token for notifications (alerts), once the user allowed them. */
  notificationToken: Schema.optionalKey(Schema.String),
  /**
   * Quiet: a Focus with Quai's filter is on. A download starts no Live Activity on a quiet iPhone;
   * it gets a notification once ready instead.
   */
  quiet: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "UpdateDevice" })

/**
 * A Live Activity's push token, as apps before channels report it. Taken and left: a Live Activity
 * starts on a channel, where its updates and end go.
 */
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

/** What one of the Home's tiles doesn't show, by name. */
export const TileNotShown = Schema.Struct({
  tile: Schema.String,
  names: Schema.Array(Schema.String)
}).annotate({ identifier: "TileNotShown" })
export type TileNotShown = typeof TileNotShown.Type

/**
 * The Home tab's tiles as this iPhone set them (GLOSSARY: Home tiles), by name: `toFix`, `requests`,
 * `upcoming`, `alerts`, `recentlyAdded` (Added to library), `wanted`, `downloaded`, `forYou`, `spotted`, `storage`, `services`, `transfers`, `trackers`, `machine`. Names, not a closed list: an app that
 * doesn't know one skips it, and a tile missing from `order` goes last.
 */
export const HomeTiles = Schema.Struct({
  /** Top to bottom: two small tiles in a row share it, a small one before a large one stays alone on its half. */
  order: Schema.Array(Schema.String),
  hidden: Schema.Array(Schema.String),
  /** The tiles shown small, half the width; the others large. Absent: Added to library and Wanted small. */
  small: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The tiles of posters shown extra large, two rows of them. Absent: none; an app from before shows them large. */
  extraLarge: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * Its boards (GLOSSARY: Board), left to right: each one's tiles, top to bottom. Absent: one board,
   * `order`. With it, `order` is still every tile, board after board, for an app from before boards.
   */
  boards: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
  /**
   * What an iPhone took off the tiles it chose the content of (*Show*): one of the machine's measures
   * (`temperature`), a tracker by its id. A tile not listed shows all it has, and so what comes later.
   */
  notShown: Schema.optionalKey(Schema.Array(TileNotShown))
}).annotate({ identifier: "HomeTiles" })
export type HomeTiles = typeof HomeTiles.Type

/**
 * The Seerr lists (GLOSSARY) on this iPhone's Search tab, before a search: whether it shows them,
 * and the ones it unchecked, by id. A list it never unchecked shows: one new in Seerr does.
 */
export const SeerrListsOnSearch = Schema.Struct({
  shown: Schema.Boolean,
  unchecked: Schema.Array(Schema.String)
}).annotate({ identifier: "SeerrListsOnSearch" })
export type SeerrListsOnSearch = typeof SeerrListsOnSearch.Type

/** What this iPhone set for itself. Its flows are its own documents (`FlowsGroup`), not preferences. */
export const DevicePreferences = Schema.Struct({
  /**
   * The kinds of alert this iPhone is notified of, when one starts and when it's over. Absent: as
   * it chose before (`alerts`, else every kind but those in `mutedAlerts`). An alert it isn't
   * notified of still shows on its Home: what is an alert is the home's (`AlertSettings`).
   */
  notifiedAlerts: Schema.optionalKey(Schema.Array(AlertKind)),
  /**
   * Its alert settings while they were per iPhone (app 3.8): read only, for `notifiedAlerts` (each
   * kind's `enabled`). Answered with the home's thresholds and this iPhone's notifications, for that app.
   */
  alerts: Schema.optionalKey(PerIphoneAlertSettings),
  /**
   * Alerts this iPhone muted before it had its own settings: read only, for `notifiedAlerts`. Kinds
   * as they were then: those no longer an alert's (`plannedDeletion`) are ignored.
   */
  mutedAlerts: Schema.optionalKey(Schema.Array(Schema.String)),
  /** What this iPhone wants notified once gone. Absent: nothing, Gone is off until turned on. */
  gone: Schema.optionalKey(Schema.Array(GoneKind)),
  /**
   * The time of day ("09:00", in the home's time) this iPhone is notified of today's releases at.
   * Absent: it isn't.
   */
  todaysReleasesAt: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
  /**
   * The fixes this iPhone wants notified when a new one appears on the To fix list. Absent:
   * `defaultNotifiedFixKinds` (planned deletion, import blocked, stuck removal).
   */
  fixes: Schema.optionalKey(Schema.Array(FixKind)),
  /**
   * Spotted: whether this iPhone is notified of what Spotarr spotted in a link it shared itself, once
   * its Identification ended. Absent: it is.
   */
  spotted: Schema.optionalKey(Schema.Boolean),
  /** Whether this iPhone is notified when a tracker's freeleech starts. Absent: it is. */
  freeleech: Schema.optionalKey(Schema.Boolean),
  /** The Seerr user this iPhone requests as, through Seerr. Absent: it adds titles straight to Radarr and Sonarr. */
  seerrUserId: Schema.optionalKey(Schema.Int),
  /**
   * Temporary (docs/temporary-code.md): the viewers an app from before chose for the whole iPhone.
   * Its playback flows whose filter names none follow them (`followingChosenViewers`).
   */
  viewers: Schema.optionalKey(FollowedViewers),
  /** The Home tab's tiles, ordered and hidden. Absent: every tile, in the app's order. */
  homeTiles: Schema.optionalKey(HomeTiles),
  /** The Seerr lists on its Search tab. Absent: shown, every one. */
  seerrListsOnSearch: Schema.optionalKey(SeerrListsOnSearch)
}).annotate({ identifier: "DevicePreferences" })
export type DevicePreferences = typeof DevicePreferences.Type

/** A viewer (GLOSSARY) an iPhone can choose to follow. */
export const Viewer = Schema.Struct({
  /** As its media server names it, and as the iPhone's preferences list it. */
  name: Schema.String
}).annotate({ identifier: "Viewer" })
export type Viewer = typeof Viewer.Type

/** A player (GLOSSARY) a playback flow can follow. */
export const Player = Schema.Struct({
  /** As its media server names it, and as a flow's filter lists it. */
  name: Schema.String
}).annotate({ identifier: "Player" })
export type Player = typeof Player.Type

/** A button pressed on a Live Activity. */
export const ActivityAction = Schema.Struct({
  /** `attributes.key` of the activity. */
  key: Schema.String,
  action: ActionType
}).annotate({ identifier: "ActivityAction" })

/** A title on its way taken off this iPhone (GLOSSARY: Remove). */
export const RemoveActivity = Schema.Struct({
  /** `attributes.key` of the activity. */
  key: Schema.String
}).annotate({ identifier: "RemoveActivity" })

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

/** The title a playback is of, by the ids the library knows it by: a movie, or an episode's series. */
export const PlayedTitle = Schema.Struct({
  kind: TitleKind,
  tmdbId: Schema.optionalKey(Schema.Int),
  tvdbId: Schema.optionalKey(Schema.Int)
}).annotate({ identifier: "PlayedTitle" })
export type PlayedTitle = typeof PlayedTitle.Type

/**
 * What a playback's activity says beyond what its Live Activity shows: where it plays, who plays it,
 * what title it is of and where it is in it, whatever its flow's step shows.
 */
export const Playback = Schema.Struct({
  /** The player (GLOSSARY), as its media server names it. */
  player: Schema.String,
  /** The viewer (GLOSSARY); absent when the server names none. */
  viewer: Schema.optionalKey(Schema.String),
  /** Absent when the server knows the title by no id of the library's, or didn't answer. */
  title: Schema.optionalKey(PlayedTitle),
  /** Absent when the server doesn't know the runtime. */
  runtimeSeconds: Schema.optionalKey(Schema.Finite),
  /** While it plays: epoch seconds the timeline began, so the position is now minus it. */
  startsAt: Schema.optionalKey(Schema.Finite),
  /** While paused: where it holds. */
  positionSeconds: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "Playback" })
export type Playback = typeof Playback.Type

export const RunningActivity = Schema.Struct({
  attributes: ActivityAttributes,
  content: ActivityContent,
  /** A playback's activity alone. Absent from a Quai Home before it said so. */
  playback: Schema.optionalKey(Playback)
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
    HttpApiEndpoint.delete("leave", "/devices/me").annotate(OpenApi.Identifier, "leaveHome").middleware(DeviceAuth)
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
    HttpApiEndpoint.post("action", "/activities/actions", {
      payload: ActivityAction,
      error: [InvalidAction, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "performAction")
      .middleware(DeviceAuth)
  )
  .add(
    /** Remove: one of this iPhone's titles on its way, off it at once. Any other activity is not found. */
    HttpApiEndpoint.post("removeActivity", "/activities/remove", {
      payload: RemoveActivity,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "removeActivity")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.get("activities", "/activities", { success: Schema.Array(RunningActivity) }).annotate(
      OpenApi.Identifier,
      "listActivities"
    )
      .middleware(DeviceAuth)
  )
  .add(
    /**
     * The viewers this iPhone can choose to follow: those it chose first (known to a media server or
     * not), then every other the home's media servers name. Empty with no media server, or when none answered.
     */
    HttpApiEndpoint.get("viewers", "/viewers", { success: Schema.Array(Viewer) }).annotate(
      OpenApi.Identifier,
      "listViewers"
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

/** Routes only the console calls. They stay behind Quai Home's console sign-in. */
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
 * This iPhone's flows (GLOSSARY: Flow), edited in the app: the list, the catalog to build them
 * from, and saving, deleting, resetting and testing one. Each iPhone has its own, kept by Quai Home
 * and run for it alone: another iPhone's flow is not found.
 */
export class FlowsGroup extends HttpApiGroup.make("flows")
  .add(
    HttpApiEndpoint.get("list", "/flows", { success: Schema.Array(Flow) }).annotate(
      OpenApi.Identifier,
      "listFlows"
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
    /**
     * The players a playback flow can follow: every one the home's media servers know, a name
     * several know once. Empty with no media server, or when none answered.
     */
    HttpApiEndpoint.get("players", "/flows/players", { success: Schema.Array(Player) })
      .annotate(OpenApi.Identifier, "listPlayers")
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
    /** A built-in flow back as shipped, also one this iPhone deleted. */
    HttpApiEndpoint.post("reset", "/flows/:id/reset", {
      params: { id: Schema.String },
      success: Flow,
      error: HttpApiError.NotFound
    })
      .annotate(OpenApi.Identifier, "resetFlow")
  )
  .add(
    /** Plays the flow's steps on the iPhone that asks: one of its own flows. */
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
