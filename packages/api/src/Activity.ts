import { Schema } from "effect"
import { fitsIn } from "./Language.ts"
import { Service } from "./Service.ts"

/** What one activity follows. */
/**
 * What an alert is about (Alerts.ts): a service down, the media disk low, a problem an *arr reports,
 * the download client not connectable, the VPN down, Radarr or Sonarr with no webhook to Quai Home.
 */
export const AlertKind = Schema.Literals([
  "serviceDown",
  "diskLow",
  "arrHealth",
  "notConnectable",
  "vpnDown",
  "noWebhook"
]).annotate({ identifier: "AlertKind" })
export type AlertKind = typeof AlertKind.Type

/**
 * What can be gone (GLOSSARY): what Upcoming showed as going, done by the stack on its own. A
 * planned deletion Reclaimerr carried out (or moved), a stuck removal or a seed cleanup Cleanuparr made.
 */
export const GoneKind = Schema.Literals(["plannedDeletion", "stuckRemoval", "seedCleanup"]).annotate({
  identifier: "GoneKind"
})
export type GoneKind = typeof GoneKind.Type
export const goneKinds: ReadonlyArray<GoneKind> = GoneKind.literals

/**
 * What a fix is about, on the To fix list. Each is decided in one place in the domain, its rule
 * stated and tested there, not here:
 *
 * - `importBlocked`: a finished download Radarr or Sonarr won't import.
 * - `plannedDeletion`: a title Reclaimerr is going to delete.
 * - `stuckRemoval`: a download Cleanuparr is about to remove from the queue.
 * - `noSource`: a title nothing was grabbed for (`moviesWithoutSource`, `episodesWithoutSource`).
 * - `notMonitored`: what nothing will ever download (`moviesNotMonitored`, `unmonitoredCandidate`).
 * - `lowRatio`, `ratioBack`: a tracker's indexer to disable for its ratio, or to enable again (`ratioFixes`).
 */
export const FixKind = Schema.Literals([
  "importBlocked",
  "plannedDeletion",
  "stuckRemoval",
  "noSource",
  "notMonitored",
  "lowRatio",
  "ratioBack"
])
  .annotate({
    identifier: "FixKind"
  })
export type FixKind = typeof FixKind.Type
export const fixKinds: ReadonlyArray<FixKind> = FixKind.literals

/**
 * The fixes an iPhone that chose nothing is notified of: what goes away or stays stuck on its own
 * if nobody acts, and a tracker's ratio (an account at risk, or one to use again). No source and
 * not monitored wait as long as they need: off until turned on.
 */
export const defaultNotifiedFixKinds: ReadonlyArray<FixKind> = [
  "plannedDeletion",
  "importBlocked",
  "stuckRemoval",
  "lowRatio",
  "ratioBack"
]

export const FlowSubject = Schema.Literals(["media", "playback", "request"]).annotate({
  identifier: "FlowSubject"
})
export type FlowSubject = typeof FlowSubject.Type

/** The normalized events flows are built from. */
export const EventType = Schema.Literals([
  "media.added",
  "media.grabbed",
  "media.downloaded",
  "media.imported",
  "media.importBlocked",
  "media.available",
  "download.progress",
  "download.removed",
  "playback.started",
  "playback.progress",
  "playback.stopped",
  "request.pending",
  "request.approved",
  "request.declined"
]).annotate({ identifier: "EventType" })
export type EventType = typeof EventType.Type

/**
 * Where a catalog event comes from and where an action goes. Not every service: only those a flow
 * hears from.
 */
export const ServiceName = Service.pick([
  "radarr",
  "sonarr",
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent",
  "sabnzbd",
  "nzbget",
  "jellyfin",
  "plex",
  "silo",
  "seerr"
]).annotate({ identifier: "ServiceName" })
export type ServiceName = typeof ServiceName.Type

/** What an integration is for on the server: a service, or Quai's own checks (alerts). */
export type IntegrationSource = Service | "quai"

/** Buttons a step can offer on the Live Activity. */
export const ActionType = Schema.Literals(["playback.playPause", "playback.stop", "request.approve", "request.decline"])
  .annotate({ identifier: "ActionType" })
export type ActionType = typeof ActionType.Type

/** Live values a step can display. */
export const StepShow = Schema.Struct({
  progress: Schema.optionalKey(Schema.Boolean),
  speed: Schema.optionalKey(Schema.Boolean),
  eta: Schema.optionalKey(Schema.Boolean),
  timer: Schema.optionalKey(Schema.Boolean),
  since: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "StepShow" })
export type StepShow = typeof StepShow.Type

const Slug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/))
const Hex = Schema.String.check(Schema.isPattern(/^#[0-9A-Fa-f]{6}$/))
const SymbolName = Schema.String.check(Schema.isPattern(/^[a-z0-9.]{1,60}$/))

/**
 * A name short enough to show: `length` characters at most, in each language when Quai Home wrote it (a built-in
 * flow's words, GLOSSARY: Text).
 */
const shortName = (length: number) =>
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.makeFilter((name: string) => fitsIn(name, length) || `at most ${length} characters`)
  )

export const FlowStep = Schema.Struct({
  id: Slug,
  label: shortName(24),
  icon: SymbolName,
  on: EventType,
  show: StepShow,
  actions: Schema.optionalKey(Schema.Array(ActionType))
}).annotate({ identifier: "FlowStep" })
export type FlowStep = typeof FlowStep.Type

/** A player's or a viewer's name in a flow's filter, as its media server gives it. */
const FollowedName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))

/**
 * The viewers (GLOSSARY) a playback flow follows the playbacks of: by name, as the media servers
 * give them (50 at most), and whether it also follows a playback whose server names no viewer.
 */
export const FollowedViewers = Schema.Struct({
  names: Schema.Array(FollowedName).check(Schema.isMaxLength(50)),
  notNamed: Schema.Boolean
}).annotate({ identifier: "FollowedViewers" })
export type FollowedViewers = typeof FollowedViewers.Type

/** Whether nothing is chosen: the flow follows everyone's playbacks, those of no named viewer too. */
export const followsEveryone = (viewers: FollowedViewers | undefined): boolean =>
  viewers === undefined || (viewers.names.length === 0 && !viewers.notNamed)

/** Whether two choices follow the same playbacks: nothing chosen and everyone are one. */
export const sameViewers = (one: FollowedViewers | undefined, other: FollowedViewers | undefined): boolean => {
  if (followsEveryone(one) || followsEveryone(other)) return followsEveryone(one) && followsEveryone(other)
  return one!.notNamed === other!.notNamed && one!.names.length === other!.names.length &&
    one!.names.every((name) => other!.names.includes(name))
}

/** Whether a flow that chose `viewers` follows a playback of `viewer` (absent: its server named none). */
export const followsViewer = (viewers: FollowedViewers | undefined, viewer: string | undefined): boolean =>
  viewers === undefined || followsEveryone(viewers) ||
  (viewer === undefined ? viewers.notNamed : viewers.names.includes(viewer))

export const FlowFilter = Schema.Struct({
  /** media and request flows: which titles. */
  mediaType: Schema.optionalKey(Schema.Literals(["any", "movie", "series"])),
  /** playback flows: the players (GLOSSARY) followed, by name, 50 at most; none or absent: every player. */
  players: Schema.optionalKey(Schema.Array(FollowedName).check(Schema.isMaxLength(50))),
  /** playback flows: the viewers (GLOSSARY) followed; nothing chosen or absent: everyone. */
  viewers: Schema.optionalKey(FollowedViewers)
}).annotate({ identifier: "FlowFilter" })
export type FlowFilter = typeof FlowFilter.Type

/** Whether a playback flow with this filter follows a playback on `player`: every player while it names none. */
export const followsPlayer = (filter: FlowFilter, player: string): boolean =>
  filter.players === undefined || filter.players.length === 0 || filter.players.includes(player)

export const Flow = Schema.Struct({
  id: Slug,
  name: shortName(40),
  builtIn: Schema.Boolean,
  enabled: Schema.Boolean,
  color: Hex,
  icon: SymbolName,
  subject: FlowSubject,
  filter: FlowFilter,
  steps: Schema.Array(FlowStep).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  /**
   * An event that ends the activity where it is, without being a step (playback stopped, a request
   * declined). Reaching the last step ends the activity too, except in a one-step flow with an end
   * event: it runs until that event (or expiry).
   */
  endOn: Schema.optionalKey(EventType),
  lingerMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 })),
  stalledAfterMinutes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 }))),
  expireAfterMinutes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 })))
}).annotate({ identifier: "Flow" })
export type Flow = typeof Flow.Type

/** One step as the iPhone draws it. */
export const ActivityStep = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  icon: Schema.String,
  actions: Schema.optionalKey(Schema.Array(ActionType))
}).annotate({ identifier: "ActivityStep" })

/** Fixed for the activity's life: pushed as APNs `attributes` on start. */
export const ActivityAttributes = Schema.Struct({
  key: Schema.String,
  flowId: Schema.String,
  title: Schema.String,
  color: Schema.String,
  icon: Schema.String,
  /** Only the steps this iPhone shows. */
  steps: Schema.Array(ActivityStep)
}).annotate({ identifier: "ActivityAttributes" })
export type ActivityAttributes = typeof ActivityAttributes.Type

export const ActivityTone = Schema.Literals(["active", "stalled", "done"]).annotate({ identifier: "ActivityTone" })

/**
 * What the activity shows now: pushed as APNs `content-state`. Values are left out when the step
 * doesn't show them (Swift reads a missing key as nil; the generator drops `anyOf [X, null]`).
 */
export const ActivityContent = Schema.Struct({
  /** Index into `attributes.steps`. */
  step: Schema.Int,
  tone: ActivityTone,
  progress: Schema.optionalKey(Schema.Finite),
  bytesPerSecond: Schema.optionalKey(Schema.Finite),
  remainingSeconds: Schema.optionalKey(Schema.Finite),
  /** Epoch seconds the countdown runs to (playback end). */
  endsAt: Schema.optionalKey(Schema.Finite),
  /** Epoch seconds the timeline began: with `endsAt`, the iPhone animates the bar on its own. */
  startsAt: Schema.optionalKey(Schema.Finite),
  /** Playback paused: the bar holds at `progress` and the button shows Play. */
  paused: Schema.optionalKey(Schema.Boolean),
  /** Epoch seconds the step began, for its timer (how long a service hasn't answered). */
  since: Schema.optionalKey(Schema.Finite),
  detail: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "ActivityContent" })
export type ActivityContent = typeof ActivityContent.Type

/** An action entry, for the console's step editor. */
export const CatalogAction = Schema.Struct({
  type: ActionType,
  subject: FlowSubject,
  label: Schema.String,
  service: ServiceName
}).annotate({ identifier: "CatalogAction" })
export type CatalogAction = typeof CatalogAction.Type

/** A catalog entry, for the console's step picker. */
export const CatalogEvent = Schema.Struct({
  type: EventType,
  subject: FlowSubject,
  label: Schema.String,
  /** Data events update the current step; they can't enter a step. */
  data: Schema.Boolean,
  /** The services that produce it. */
  services: Schema.Array(ServiceName)
}).annotate({ identifier: "CatalogEvent" })
export type CatalogEvent = typeof CatalogEvent.Type

/**
 * The home's alerts, set in the app (Settings → Alerts → This home), the same for every iPhone: for
 * each kind whether Quai watches it (`enabled`), and its threshold, which decide what is an alert.
 * Which of them an iPhone is notified of is its own (`DevicePreferences.notifiedAlerts`).
 */
export const AlertSettings = Schema.Struct({
  serviceDown: Schema.Struct({
    enabled: Schema.Boolean,
    /** A service that hasn't answered for this long is down. */
    afterMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 240 }))
  }),
  diskLow: Schema.Struct({
    enabled: Schema.Boolean,
    /** Under this share of the media disk free, in percent. Over by 2 points again: over. */
    belowPercent: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
  }),
  arrHealth: Schema.Struct({
    enabled: Schema.Boolean,
    /** What Radarr, Sonarr and Prowlarr report on their System > Status page, from this level up. */
    level: Schema.Literals(["warning", "error"])
  }),
  notConnectable: Schema.Struct({
    enabled: Schema.Boolean,
    /** The download client out of reach of the other peers for this long: peers can't reach it, it hardly seeds. */
    afterMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 240 }))
  }),
  /**
   * Absent to and from an app that doesn't read the VPN (`appReads.vpn`): the home's stays as it is.
   */
  vpnDown: Schema.optionalKey(Schema.Struct({
    enabled: Schema.Boolean,
    /** The VPN not running for this long, while Gluetun answers: what goes out through it neither downloads nor seeds. */
    afterMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 240 }))
  })),
  /**
   * Radarr or Sonarr with no webhook to Quai Home: an alert at once, with no threshold. Absent to and
   * from an app that doesn't read it (`appReads.noWebhook`): the home's stays as it is.
   */
  noWebhook: Schema.optionalKey(Schema.Struct({ enabled: Schema.Boolean }))
}).annotate({ identifier: "AlertSettings" })
export type AlertSettings = typeof AlertSettings.Type

/** The home's alert settings as Quai uses them: every kind's, the defaults for one never saved. */
export type HomeAlertSettings = Required<AlertSettings>

/**
 * Alert settings as the app of 3.8 kept them, per iPhone: the kinds added since (`notConnectable`)
 * are absent, and an iPhone that kept them was notified of those by default.
 */
export const PerIphoneAlertSettings = AlertSettings.mapFields((fields) => ({
  ...fields,
  notConnectable: Schema.optionalKey(fields.notConnectable)
})).annotate({ identifier: "PerIphoneAlertSettings" })
export type PerIphoneAlertSettings = typeof PerIphoneAlertSettings.Type

export const defaultAlertSettings: HomeAlertSettings = {
  serviceDown: { enabled: true, afterMinutes: 5 },
  diskLow: { enabled: true, belowPercent: 10 },
  arrHealth: { enabled: true, level: "error" },
  notConnectable: { enabled: true, afterMinutes: 15 },
  vpnDown: { enabled: true, afterMinutes: 5 },
  noWebhook: { enabled: true }
}

/** The free space, in points above the threshold, at which a low disk is over: it doesn't flap around it. */
export const diskBackAbovePoints = 2
