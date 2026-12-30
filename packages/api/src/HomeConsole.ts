import { Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity
} from "effect/http-api"
import { HomeService } from "./Home.ts"
import { InstanceId } from "./Service.ts"
import { HomeUpdate } from "./System.ts"
import { TrackerId } from "./Trackers.ts"

/**
 * The routes Quai Home serves its console itself (`/home-api`): the sign-in, where the home stands
 * and the services' addresses and keys, which never leave home. The rest of the console
 * (`/console-api`) is Quai Cloud's, relayed by Quai Home over its link. Not part of `QuaiApi`: the
 * iPhone app never calls these.
 */

/** The console's session cookie, set by `signIn`. */
export const consoleSession = HttpApiSecurity.apiKey({ in: "cookie", key: "quai_session" })

/** Every route but the sign-in itself: a valid session cookie, or 401. */
export class ConsoleSession extends HttpApiMiddleware.Service<ConsoleSession>()("quai-home/ConsoleSession", {
  error: HttpApiError.Unauthorized,
  security: { cookie: consoleSession }
}) {}

/**
 * Whether the console can be opened: `locked` while `QUAI_HOME_PASSWORD` isn't set (nothing to sign
 * in with), else signed in or not.
 */
export const ConsoleAccess = Schema.Struct({
  state: Schema.Literals(["locked", "signedOut", "signedIn"])
}).annotate({ identifier: "ConsoleAccess" })
export type ConsoleAccess = typeof ConsoleAccess.Type

export class WrongPassword extends Schema.TaggedError<WrongPassword>()("WrongPassword", {
  message: Schema.String
}, { httpApiStatus: 401 }) {}

export class SessionGroup extends HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("access", "/session", { success: ConsoleAccess }))
  .add(HttpApiEndpoint.post("signIn", "/session", {
    payload: Schema.Struct({ password: Schema.String }),
    success: HttpApiSchema.NoContent,
    error: WrongPassword
  }))
  .add(HttpApiEndpoint.delete("signOut", "/session", { success: HttpApiSchema.NoContent }))
  .prefix("/home-api")
{}

/** Something that happened to the link to Quai Cloud: in words, and when (epoch milliseconds). */
export const LinkEvent = Schema.Struct({
  reason: Schema.String,
  at: Schema.Finite
}).annotate({ identifier: "LinkEvent" })
export type LinkEvent = typeof LinkEvent.Type

/** Quai Cloud turned this home away at its handshake: why, when, and when Quai Home tries again. */
export const LinkRefusal = Schema.Struct({
  reason: Schema.String,
  at: Schema.Finite,
  retryAt: Schema.Finite
}).annotate({ identifier: "LinkRefusal" })
export type LinkRefusal = typeof LinkRefusal.Type

/** The Quai Cloud this home links to: `QUAI_CLOUD_URL`, set on Quai Home only. */
export const CloudLink = Schema.Struct({
  /** Whether `QUAI_CLOUD_URL` is set. */
  configured: Schema.Boolean,
  /** Whether the Cloud welcomed this home on the current connection. */
  linked: Schema.Boolean,
  /** The Cloud's version, as it said when it last welcomed this home. Absent until then, and from an older Cloud. */
  version: Schema.optionalKey(Schema.String),
  /**
   * Where the iPhone app reaches the Cloud at home, put in the pairing QR code:
   * `QUAI_CLOUD_APP_URL`, else `QUAI_CLOUD_URL` in http(s) without its `/home`.
   */
  url: Schema.optionalKey(Schema.String),
  /**
   * The Cloud this home linked to before, when it isn't this one: the paired iPhones still talk to
   * that one, and must be paired again. Gone once acknowledged.
   */
  previousUrl: Schema.optionalKey(Schema.String),
  /** Since when the current connection is linked (epoch milliseconds). */
  linkedSince: Schema.optionalKey(Schema.Finite),
  /** Why the link last went down, and when. */
  lastDrop: Schema.optionalKey(LinkEvent),
  /** Quai Cloud refused this home the last time it tried; gone once welcomed. */
  refused: Schema.optionalKey(LinkRefusal),
  /** How many times Quai Home tried to link since it was last welcomed. */
  attempts: Schema.optionalKey(Schema.Int)
}).annotate({ identifier: "CloudLink" })
export type CloudLink = typeof CloudLink.Type

/** Quai's hosted Quai Cloud, as `CloudLink.url` shows it: it holds Quai's Apple key, nothing to set on it. */
export const hostedCloudUrl = "https://cloud.quai.stream"

/** Whether this home links to Quai's hosted Quai Cloud rather than one of its own. */
export const isHostedCloud = (cloud: Pick<CloudLink, "url">): boolean =>
  cloud.url?.replace(/\/+$/, "") === hostedCloudUrl

export const HomeOverview = Schema.Struct({
  homeId: Schema.String,
  version: Schema.String,
  /** The Quai Home ↔ Quai Cloud protocol this Quai Home speaks (`HomeProtocol.protocolVersion`). */
  protocol: Schema.Int,
  /** A newer Quai Home is out. */
  update: Schema.optionalKey(HomeUpdate),
  cloud: CloudLink,
  /**
   * Where the console is reached from outside the home, `QUAI_CONSOLE_PUBLIC_URL`: the pairing code
   * carries it next to the address the console was opened at, for the app's "Open the console".
   */
  consolePublicUrl: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "HomeOverview" })
export type HomeOverview = typeof HomeOverview.Type

export class HomeStatusGroup extends HttpApiGroup.make("home")
  .add(HttpApiEndpoint.get("overview", "/home", { success: HomeOverview }))
  /** The iPhones were paired again (or will be): forget the Cloud this home linked to before. */
  .add(HttpApiEndpoint.post("acknowledgeCloud", "/home/cloud-changed", { success: HttpApiSchema.NoContent }))
  .middleware(ConsoleSession)
  .prefix("/home-api")
{}

/** What reaching a service with its address and key gave. */
export const ServiceCheck = Schema.Struct({
  outcome: Schema.Literals(["ok", "refused", "unreachable", "failed"]),
  /** In words: "Radarr 6.0.4", "Radarr refused the key (HTTP 401)". */
  message: Schema.String,
  /** The version the service reported, when it did: "6.0.4". */
  version: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "ServiceCheck" })
export type ServiceCheck = typeof ServiceCheck.Type

/**
 * Where a service's address and key come from: an environment variable (`QUAI_RADARR_URL`…), which
 * wins and can't be changed here; the console's Services page, kept in `/data`; or nowhere yet.
 */
export const ServiceSource = Schema.Literals(["environment", "saved", "none"])
export type ServiceSource = typeof ServiceSource.Type

/**
 * Where an iPhone opens a service's own site, its web addresses: `webUrl` at home (on the home's
 * network), `publicUrl` from outside (behind the user's own proxy or tunnel). Either may be left out.
 */
export const WebAddresses = Schema.Struct({
  webUrl: Schema.optionalKey(Schema.String),
  publicUrl: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "WebAddresses" })
export type WebAddresses = typeof WebAddresses.Type

/** One of a service's two web addresses. */
export const WebAddressField = Schema.Literals(["webUrl", "publicUrl"])
export type WebAddressField = typeof WebAddressField.Type

/**
 * What tells one instance (GLOSSARY) of a service from the others: its name, absent while it has
 * Quai's own ("qBittorrent 2"), and whether its files are on another server.
 */
export const InstanceSettings = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  /** GLOSSARY: Files on another server. Absent for a client that seeds nothing: no space is counted of its files. */
  filesOnAnotherServer: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "InstanceSettings" })
export type InstanceSettings = typeof InstanceSettings.Type

/** One of an instance's settings. */
export const InstanceField = Schema.Literals(["name", "filesOnAnotherServer"])
export type InstanceField = typeof InstanceField.Type

/** A service as the Services page shows it. Never its key or password: only whether one is set. */
export const ServiceSetup = Schema.Struct({
  service: HomeService,
  /** Which of its instances (GLOSSARY): the service's own id for the first. */
  id: InstanceId,
  /** A download client's, which a home may have several of. */
  instance: Schema.optionalKey(InstanceSettings),
  /** The settings of `instance` the environment sets (`QUAI_QBITTORRENT_2_NAME`…), which this page can't change. */
  instanceFromEnvironment: Schema.Array(InstanceField),
  source: ServiceSource,
  url: Schema.optionalKey(Schema.String),
  /** A download client's user name. */
  username: Schema.optionalKey(Schema.String),
  /** Whether a key (a download client: a password) is set. */
  hasSecret: Schema.Boolean,
  /** For a service not set yet: the address Quai Home's environment gives it, to fill in the form. */
  suggestedUrl: Schema.optionalKey(Schema.String),
  /** Its web addresses: each one from `QUAI_RADARR_WEB_URL`/`_PUBLIC_URL`, which wins, or from this page. */
  web: WebAddresses,
  /** The web addresses the environment sets, which this page can't change. */
  webFromEnvironment: Schema.Array(WebAddressField),
  /** The names of its access headers, for a service behind a proxy. Never their values. */
  accessHeaderNames: Schema.Array(Schema.String),
  /** Its access headers come from `QUAI_RADARR_HEADERS`, which wins: this page can't change them. */
  accessHeadersFromEnvironment: Schema.Boolean
}).annotate({ identifier: "ServiceSetup" })
export type ServiceSetup = typeof ServiceSetup.Type

/** One access header from the Services page. Its value left out keeps the one saved under that name. */
export const AccessHeaderInput = Schema.Struct({
  name: Schema.String,
  value: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "AccessHeaderInput" })
export type AccessHeaderInput = typeof AccessHeaderInput.Type

/**
 * A service's address and key, from the Services page. A secret left out keeps the one saved: the
 * page never reads a key back, it only replaces it. A download client takes a user name and
 * password, the other services a key. Its access headers, for a service behind a proxy, are sent
 * whole: left out they keep the saved ones, an empty list clears them.
 */
export const ServiceInput = Schema.Struct({
  url: Schema.String,
  secret: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  accessHeaders: Schema.optionalKey(Schema.Array(AccessHeaderInput)),
  /** A download client's; left out, the saved ones stay. An empty name is Quai's own. */
  instance: Schema.optionalKey(InstanceSettings)
}).annotate({ identifier: "ServiceInput" })
export type ServiceInput = typeof ServiceInput.Type

/** The service is set by an environment variable: change it there. */
export class SetByEnvironment extends Schema.TaggedError<SetByEnvironment>()("SetByEnvironment", {
  message: Schema.String
}, { httpApiStatus: 409 }) {}

export class InvalidService extends Schema.TaggedError<InvalidService>()("InvalidService", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** A saved service, and what reaching it gave just after. */
export const SavedService = Schema.Struct({
  setup: ServiceSetup,
  check: ServiceCheck
}).annotate({ identifier: "SavedService" })

/** Docker as the Services page says it: whether Quai Home has one to ask, and whose container it found there. */
export const DockerSetup = Schema.Struct({
  /** `notSet`: no `QUAI_DOCKER_URL`. `notAnswering`: with its `reason`. */
  state: Schema.Literals(["notSet", "notAnswering", "answering"]),
  reason: Schema.optionalKey(Schema.String),
  /** The services whose container (GLOSSARY) Quai Home found: those the app offers to restart, but Gluetun. */
  services: Schema.Array(InstanceId)
}).annotate({ identifier: "DockerSetup" })
export type DockerSetup = typeof DockerSetup.Type

export class ServicesGroup extends HttpApiGroup.make("services")
  .add(HttpApiEndpoint.get("list", "/services", { success: Schema.Array(ServiceSetup) }))
  .add(HttpApiEndpoint.get("docker", "/docker", { success: DockerSetup }))
  .add(HttpApiEndpoint.put("save", "/services/:service", {
    params: { service: InstanceId },
    payload: ServiceInput,
    success: SavedService,
    error: [SetByEnvironment, InvalidService]
  }))
  .add(HttpApiEndpoint.delete("remove", "/services/:service", {
    params: { service: InstanceId },
    success: HttpApiSchema.NoContent,
    error: SetByEnvironment
  }))
  /**
   * Its web addresses, saved even when the environment sets its address and key. Empty clears one;
   * one the environment sets is left as it is.
   */
  .add(HttpApiEndpoint.put("saveWeb", "/services/:service/web", {
    params: { service: InstanceId },
    payload: WebAddresses,
    success: ServiceSetup,
    error: [SetByEnvironment, InvalidService]
  }))
  /** An instance's name and whether its files are on another server, saved even when the environment sets its address. */
  .add(HttpApiEndpoint.put("saveInstance", "/services/:service/instance", {
    params: { service: InstanceId },
    payload: InstanceSettings,
    success: ServiceSetup,
    error: [SetByEnvironment, InvalidService]
  }))
  .add(HttpApiEndpoint.post("check", "/services/:service/check", {
    params: { service: InstanceId },
    success: ServiceCheck
  }))
  .middleware(ConsoleSession)
  .prefix("/home-api")
{}

/** What reading a tracker's ratio with the account's key gave. */
export const TrackerCheck = Schema.Struct({
  outcome: Schema.Literals(["ok", "refused", "unreachable", "failed"]),
  /** In words: "Ratio 2.41", "C411 refused the key (HTTP 403)". */
  message: Schema.String,
  ratio: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "TrackerCheck" })
export type TrackerCheck = typeof TrackerCheck.Type

/**
 * A private indexer of Prowlarr as the Trackers page shows it: the tracker it is when Quai can read
 * it, and whether the account's key is set. A tracker followed whose indexer left Prowlarr is still
 * there, to stop following it.
 */
export const TrackerSetup = Schema.Struct({
  /** As Prowlarr names its indexer: "The Old School (API)"; the tracker's own name when it left Prowlarr. */
  name: Schema.String,
  /** Absent: Quai can't read this tracker yet. */
  tracker: Schema.optionalKey(TrackerId),
  /** Its indexer is enabled in Prowlarr; absent when it isn't in Prowlarr any more. */
  enabled: Schema.optionalKey(Schema.Boolean),
  /** The account's key is set: Quai reads its ratio. */
  followed: Schema.Boolean,
  /** Where the user finds the key. */
  keyHint: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "TrackerSetup" })
export type TrackerSetup = typeof TrackerSetup.Type

export const TrackerSetups = Schema.Struct({
  /** Whether Quai Home reaches Prowlarr: the list comes from its private indexers. */
  prowlarr: Schema.Boolean,
  /** Prowlarr is set but its indexers couldn't be read: why. The trackers followed still show. */
  unread: Schema.optionalKey(Schema.String),
  trackers: Schema.Array(TrackerSetup)
}).annotate({ identifier: "TrackerSetups" })
export type TrackerSetups = typeof TrackerSetups.Type

/** The account's key, from the Trackers page. Never read back: only replaced. */
export const TrackerInput = Schema.Struct({
  secret: Schema.String
}).annotate({ identifier: "TrackerInput" })
export type TrackerInput = typeof TrackerInput.Type

export class InvalidTracker extends Schema.TaggedError<InvalidTracker>()("InvalidTracker", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** The trackers whose ratio Quai reads, with the account's key on each: kept by Quai Home, never sent on. */
export class TrackersSetupGroup extends HttpApiGroup.make("trackers")
  .add(HttpApiEndpoint.get("list", "/trackers", { success: TrackerSetups }))
  .add(HttpApiEndpoint.put("save", "/trackers/:tracker", {
    params: { tracker: TrackerId },
    payload: TrackerInput,
    success: TrackerCheck,
    error: InvalidTracker
  }))
  .add(HttpApiEndpoint.delete("remove", "/trackers/:tracker", {
    params: { tracker: TrackerId },
    success: HttpApiSchema.NoContent,
    error: InvalidTracker
  }))
  .add(HttpApiEndpoint.post("check", "/trackers/:tracker/check", {
    params: { tracker: TrackerId },
    success: TrackerCheck,
    error: InvalidTracker
  }))
  .middleware(ConsoleSession)
  .prefix("/home-api")
{}

/** What Quai Home serves its console, next to the relayed `/console-api`. */
export class HomeConsoleApi
  extends HttpApi.make("quai-home").add(SessionGroup).add(HomeStatusGroup).add(ServicesGroup).add(TrackersSetupGroup)
{}
