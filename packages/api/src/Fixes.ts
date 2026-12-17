import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { FixKind, fixKinds } from "./Activity.ts"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { Service } from "./Service.ts"
import { TrackerId } from "./Trackers.ts"

/**
 * The To fix list: problems found by fixed rules (no AI) in what Quai Home reads, each with its own
 * one-tap fix (its kinds: `FixKind`, Activity.ts). A worked-out list: Quai Home works it out every
 * minute, after an action and on a pull, and the app and the notifications read that one list. Of
 * the problems, only which were notified is kept at home, with what the user chose to hide (ignored
 * for now, let go).
 */

export const FixService = Service.pick(["radarr", "sonarr", "reclaimerr", "cleanuparr", "prowlarr"]).annotate({
  identifier: "FixService"
})
export type FixService = typeof FixService.Type

/**
 * What a problem offers:
 * - `remove`: take the download out of the queue and the download client (optionally blocklist it);
 * - `importAnyway`: import its files as Radarr or Sonarr matched them (or to the episodes chosen);
 * - `keep`: protect the title in Reclaimerr, for good; or exclude the download from Cleanuparr's
 *   queue cleaner, for good;
 * - `letGo`: let the deletion or the removal happen, or leave the movie not monitored, and stop showing it;
 * - `searchReleases`: list the releases the indexers have, to grab one;
 * - `ignoreAndWait`: hide it until a release is grabbed, or for some days;
 * - `monitor`: monitor the movie, or the series and the seasons chosen, and search for them;
 * - `delete`: delete the movie or the series from Radarr or Sonarr (its files stay on disk); an app that
 *   reads `libraryId` deletes it as from its page instead (`deleteLibraryTitle`);
 * - `disable`: disable the tracker's indexer in Prowlarr (Radarr and Sonarr stop downloading from it);
 * - `enable`: enable it again.
 */
export const FixAction = Schema.Literals([
  "remove",
  "importAnyway",
  "keep",
  "letGo",
  "searchReleases",
  "ignoreAndWait",
  "monitor",
  "delete",
  "disable",
  "enable"
])
  .annotate({
    identifier: "FixAction"
  })
export type FixAction = typeof FixAction.Type

/** `importBlocked`: the download in the queue, and what Radarr or Sonarr says about it. */
export const BlockedDownload = Schema.Struct({
  /** The release, as the download client names it. */
  release: Schema.String,
  /** Every message the *arr gave, in order (the first one is the fix's `reason`). */
  messages: Schema.Array(Schema.String),
  downloadClient: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "BlockedDownload" })

/** `plannedDeletion`: when Reclaimerr deletes (or moves) the title. */
export const PlannedDeletion = Schema.Struct({
  /** Epoch seconds: the run of Reclaimerr's deletion task that takes it. In the past: its next run. */
  deletesAt: Schema.Finite,
  /** False when Quai doesn't know the task's schedule: `deletesAt` is then the earliest it goes. */
  exact: Schema.Boolean,
  operation: Schema.Literals(["delete", "move"])
}).annotate({ identifier: "PlannedDeletion" })
export type PlannedDeletion = typeof PlannedDeletion.Type

/**
 * Why Cleanuparr strikes a download: stalled, downloading too slowly (or too long), an import that
 * keeps failing, stuck on its metadata, or in error in the download client.
 */
export const RemovalReason = Schema.Literals(["stalled", "slow", "failedImport", "downloadingMetadata", "errored"])
  .annotate({
    identifier: "RemovalReason"
  })
export type RemovalReason = typeof RemovalReason.Type

/** `stuckRemoval`: the download, its strikes, and when Cleanuparr strikes again. */
export const StuckRemoval = Schema.Struct({
  /** The release, as the download client names it. */
  release: Schema.String,
  reason: RemovalReason,
  /** "2 of 3": the strikes it has for this reason, and the number that removes it. */
  strikes: Schema.Int,
  maxStrikes: Schema.Int,
  /** Epoch seconds of Cleanuparr's next queue cleaning, when it's scheduled: the strike that removes it. */
  removesAt: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "StuckRemoval" })
export type StuckRemoval = typeof StuckRemoval.Type

/** `noSource`: what has no file. A series' missing episodes are grouped by season. */
export const MissingMedia = Schema.Struct({
  /** "S02E03", one per missing episode; empty for a movie. */
  episodes: Schema.Array(Schema.String)
}).annotate({ identifier: "MissingMedia" })

/** `notMonitored` on a series: a season with aired episodes missing, one Monitor can take. */
export const UnmonitoredSeason = Schema.Struct({
  seasonNumber: Schema.Int,
  /** Its aired episodes without a file. */
  missingEpisodes: Schema.Int
}).annotate({ identifier: "UnmonitoredSeason" })
export type UnmonitoredSeason = typeof UnmonitoredSeason.Type

/** `lowRatio` and `ratioBack`: the tracker, its ratio and the home's threshold for it. */
export const RatioFix = Schema.Struct({
  tracker: TrackerId,
  /** The last ratio read. */
  ratio: Schema.Finite,
  /** The home's threshold for this tracker; `ratioBack` is over it by 0.10. */
  threshold: Schema.Finite,
  /** The tracker's own warning level, when it says one (V3X). */
  trackerWarning: Schema.optionalKey(Schema.Finite),
  /** `ratioBack`: epoch milliseconds Quai disabled its indexer. */
  disabledAt: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "RatioFix" })
export type RatioFix = typeof RatioFix.Type

export const Fix = Schema.Struct({
  /**
   * Stable while the problem lasts: `blocked-radarr-<queue id>`, `deletion-<candidate id>`,
   * `removal-<Cleanuparr download item id>`, `missing-movie-<id>`, `unmonitored-movie-<id>`,
   * `missing-season-<series>-<season>`, `unmonitored-series-<id>`, `low-ratio-<tracker>`,
   * `ratio-back-<tracker>`.
   */
  id: Schema.String,
  kind: FixKind,
  service: FixService,
  /** The title it is about: "Dune: Part Two", "Severance · S02E03". */
  title: Schema.String,
  year: Schema.optionalKey(Schema.Int),
  /** The poster's public URL, when the service lists one. */
  posterUrl: Schema.optionalKey(Schema.String),
  /** Why, in the service's words when it gives them: "Not an upgrade for existing movie file". */
  reason: Schema.String,
  /** Epoch seconds the problem started, when known: the download was added, the title became available. */
  since: Schema.optionalKey(Schema.Finite),
  /** The actions offered, the main one first. */
  actions: Schema.Array(FixAction),
  download: Schema.optionalKey(BlockedDownload),
  deletion: Schema.optionalKey(PlannedDeletion),
  removal: Schema.optionalKey(StuckRemoval),
  missing: Schema.optionalKey(MissingMedia),
  /** `notMonitored` on a series: its seasons with aired episodes missing, by number. */
  seasons: Schema.optionalKey(Schema.Array(UnmonitoredSeason)),
  ratio: Schema.optionalKey(RatioFix),
  /** `notMonitored`: the title's library id, to delete it. Sent when asked (`library=id`). */
  libraryId: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "Fix" })
export type Fix = typeof Fix.Type

/** A service that didn't answer, and since when (epoch seconds): what it gave last is still listed. */
export const UnavailableSince = Schema.Struct({
  service: FixService,
  since: Schema.Finite
}).annotate({ identifier: "UnavailableSince" })
export type UnavailableSince = typeof UnavailableSince.Type

export const Fixes = Schema.Struct({
  items: Schema.Array(Fix),
  /** How many fixes are hidden for now (ignored for now, or let go). */
  hidden: Schema.Int,
  /**
   * Services Quai Home reaches that didn't answer the last working out: their problems are those
   * they gave last, if any.
   */
  unavailable: Schema.Array(FixService),
  /** Since when each of `unavailable` hasn't answered, in its order. Sent when asked (`unavailable=since`). */
  unavailableSince: Schema.optionalKey(Schema.Array(UnavailableSince))
}).annotate({ identifier: "Fixes" })
export type Fixes = typeof Fixes.Type

/**
 * The home's To fix list, set in the app (Settings → To fix → This home), the same for every
 * iPhone: the kinds Quai watches. A kind not watched isn't on the list, so no iPhone is notified of
 * it. Which of them an iPhone is notified of is its own (`DevicePreferences.fixes`).
 */
/** One tracker's `lowRatio` threshold, as the home set it. */
export const RatioThreshold = Schema.Struct({
  tracker: TrackerId,
  threshold: Schema.Finite
}).annotate({ identifier: "RatioThreshold" })
export type RatioThreshold = typeof RatioThreshold.Type

export const FixSettings = Schema.Struct({
  /** In `FixKind`'s order; every kind by default. */
  watched: Schema.Array(FixKind),
  /**
   * `lowRatio`'s threshold of each tracker the home set, one each. One not set: the tracker's own
   * warning level when it says one, else `defaultRatioThreshold`.
   */
  ratioThresholds: Schema.optionalKey(Schema.Array(RatioThreshold))
}).annotate({ identifier: "FixSettings" })
export type FixSettings = typeof FixSettings.Type

export const defaultFixSettings: FixSettings = { watched: fixKinds }

/** A tracker's `lowRatio` threshold when neither the home nor the tracker says one. */
export const defaultRatioThreshold = 1

/** How far over its threshold a tracker's ratio must be for `ratioBack`: it doesn't come and go. */
export const ratioBackMargin = 0.1

/** One release an indexer offers for a title without a file. */
export const Release = Schema.Struct({
  guid: Schema.String,
  indexerId: Schema.Int,
  indexer: Schema.String,
  title: Schema.String,
  sizeBytes: Schema.Finite,
  protocol: Schema.String,
  seeders: Schema.optionalKey(Schema.Int),
  leechers: Schema.optionalKey(Schema.Int),
  /** "Bluray-1080p" */
  quality: Schema.String,
  languages: Schema.Array(Schema.String),
  ageHours: Schema.Finite,
  customFormatScore: Schema.optionalKey(Schema.Int),
  /** Radarr or Sonarr wouldn't grab it on its own: `rejections` says why. It can still be grabbed. */
  rejected: Schema.Boolean,
  rejections: Schema.Array(Schema.String)
}).annotate({ identifier: "Release" })
export type Release = typeof Release.Type

export const Releases = Schema.Struct({
  /** Accepted ones first, then by seeders. */
  items: Schema.Array(Release)
}).annotate({ identifier: "Releases" })
export type Releases = typeof Releases.Type

export const GrabRelease = Schema.Struct({
  guid: Schema.String,
  indexerId: Schema.Int
}).annotate({ identifier: "GrabRelease" })
export type GrabRelease = typeof GrabRelease.Type

export const RemoveDownload = Schema.Struct({
  /** Also blocklist the release, so it's never grabbed again. */
  blocklist: Schema.Boolean
}).annotate({ identifier: "RemoveDownload" })
export type RemoveDownload = typeof RemoveDownload.Type

export const IgnoreAndWait = Schema.Struct({
  /** Hide it this many days. Left out: until a release is grabbed for it. */
  days: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })))
}).annotate({ identifier: "IgnoreAndWait" })
export type IgnoreAndWait = typeof IgnoreAndWait.Type

export const MonitorTitle = Schema.Struct({
  /** A series' seasons to monitor, among the fix's `seasons`: at least one. Left out for a movie. */
  seasons: Schema.optionalKey(Schema.Array(Schema.Int))
}).annotate({ identifier: "MonitorTitle" })
export type MonitorTitle = typeof MonitorTitle.Type

/** One file of a blocked download, as Radarr or Sonarr's manual import sees it. */
export const ImportFile = Schema.Struct({
  /** The file's path inside the download: names it in `ImportDownload`. */
  file: Schema.String,
  sizeBytes: Schema.optionalKey(Schema.Finite),
  quality: Schema.optionalKey(Schema.String),
  /** The episodes Sonarr matched ("S01E04"); empty when it couldn't, or for a movie. */
  episodes: Schema.Array(Schema.String),
  /** Sonarr couldn't tell which episode it is: one must be chosen. */
  needsEpisodes: Schema.Boolean,
  /** Why it wasn't imported on its own; importing anyway goes past these. */
  rejections: Schema.Array(Schema.String)
}).annotate({ identifier: "ImportFile" })
export type ImportFile = typeof ImportFile.Type

/** An episode a file can be imported as: one of the series' episodes that has no file. */
export const EpisodeChoice = Schema.Struct({
  id: Schema.Int,
  seasonNumber: Schema.Int,
  episodeNumber: Schema.Int,
  title: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "EpisodeChoice" })
export type EpisodeChoice = typeof EpisodeChoice.Type

/** What "Import anyway" would import, read when it's asked. */
export const ImportPreview = Schema.Struct({
  files: Schema.Array(ImportFile),
  /** For a Sonarr file that needs its episodes chosen; empty otherwise. */
  episodes: Schema.Array(EpisodeChoice)
}).annotate({ identifier: "ImportPreview" })
export type ImportPreview = typeof ImportPreview.Type

export const EpisodeAssignment = Schema.Struct({
  file: Schema.String,
  episodeIds: Schema.Array(Schema.Int).check(Schema.isMinLength(1))
}).annotate({ identifier: "EpisodeAssignment" })

export const ImportDownload = Schema.Struct({
  /** The episodes chosen for files Sonarr couldn't match. Files left out import as matched. */
  assignments: Schema.Array(EpisodeAssignment)
}).annotate({ identifier: "ImportDownload" })
export type ImportDownload = typeof ImportDownload.Type

/** The action isn't one this problem offers, or what it needs is missing (an episode to choose). */
export class InvalidFix extends Schema.TaggedError<InvalidFix>()("InvalidFix", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** The service refused or failed the fix: its answer, in its words. */
export class FixFailed extends Schema.TaggedError<FixFailed>()("FixFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

const id = { id: Schema.String }

/**
 * How a worked-out list is asked for. `read=now`: worked out now, every service read again, as on
 * a pull; otherwise the list Quai Home last worked out. `unavailable=since`: with since when each
 * service that didn't answer hasn't (`unavailableSince`); an app from before it can't read the
 * field: without this, it isn't sent.
 */
export const WorkedOutQuery = {
  read: Schema.optionalKey(Schema.Literal("now")),
  unavailable: Schema.optionalKey(Schema.Literal("since"))
}

/** The To fix list, for the app. */
export class FixesGroup extends HttpApiGroup.make("fixes")
  .add(
    HttpApiEndpoint.get("list", "/fixes", {
      // `library=id`: each not monitored title with its `libraryId`, which an app from before it can't read.
      query: { ...WorkedOutQuery, library: Schema.optionalKey(Schema.Literal("id")) },
      success: Fixes
    })
      .annotate(OpenApi.Identifier, "listFixes"),
    HttpApiEndpoint.get("settings", "/fixes/settings", { success: FixSettings })
      .annotate(OpenApi.Identifier, "getFixSettings"),
    // For every iPhone: a kind turned off leaves the list, and notifies no one.
    HttpApiEndpoint.put("saveSettings", "/fixes/settings", { payload: FixSettings, success: FixSettings })
      .annotate(OpenApi.Identifier, "saveFixSettings"),
    HttpApiEndpoint.post("remove", "/fixes/:id/remove", {
      params: id,
      payload: RemoveDownload,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "removeDownload"),
    HttpApiEndpoint.get("importPreview", "/fixes/:id/import", {
      params: id,
      success: ImportPreview,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "previewImport"),
    HttpApiEndpoint.post("import", "/fixes/:id/import", {
      params: id,
      payload: ImportDownload,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "importDownload"),
    HttpApiEndpoint.post("keep", "/fixes/:id/keep", {
      params: id,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "keepTitle"),
    HttpApiEndpoint.post("letGo", "/fixes/:id/let-go", {
      params: id,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "letGoFix"),
    HttpApiEndpoint.post("ignoreAndWait", "/fixes/:id/ignore-and-wait", {
      params: id,
      payload: IgnoreAndWait,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "ignoreAndWaitFix"),
    HttpApiEndpoint.post("monitor", "/fixes/:id/monitor", {
      params: id,
      payload: MonitorTitle,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "monitorTitle"),
    HttpApiEndpoint.post("delete", "/fixes/:id/delete", {
      params: id,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "deleteTitle"),
    HttpApiEndpoint.post("disable", "/fixes/:id/disable", {
      params: id,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "disableTracker"),
    HttpApiEndpoint.post("enable", "/fixes/:id/enable", {
      params: id,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "enableTracker"),
    HttpApiEndpoint.get("releases", "/fixes/:id/releases", {
      params: id,
      success: Releases,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "searchReleases"),
    HttpApiEndpoint.post("grab", "/fixes/:id/grab", {
      params: id,
      payload: GrabRelease,
      error: [InvalidFix, FixFailed, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "grabRelease")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
