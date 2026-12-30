import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { WorkedOutQuery } from "./Fixes.ts"
import { Service } from "./Service.ts"

/**
 * What a row of Upcoming is:
 * - `releaseDay`: a monitored movie or episode without its file, out on that day (coming);
 * - `plannedDeletion`: a title Reclaimerr or Maintainerr deletes on its own (going);
 * - `stuckRemoval`: a download Cleanuparr's queue cleaner takes out at its next strike, if it's still stuck (going);
 * - `seedCleanup`: finished torrents Cleanuparr's download cleaner takes out of the download client, grouped by week (going).
 */
export const UpcomingKind = Schema.Literals(["releaseDay", "plannedDeletion", "stuckRemoval", "seedCleanup"]).annotate({
  identifier: "UpcomingKind"
})
export type UpcomingKind = typeof UpcomingKind.Type

/** Who does it: the row's tag. */
export const UpcomingService = Service.pick([
  "radarr",
  "sonarr",
  "reclaimerr",
  "maintainerr",
  "cleanuparr",
  "qbittorrent",
  "transmission",
  "deluge",
  "rtorrent"
]).annotate({
  identifier: "UpcomingService"
})
export type UpcomingService = typeof UpcomingService.Type

export const UpcomingItem = Schema.Struct({
  /** Stable while it's planned: `release-episode-<id>`, `release-movie-<id>`, `deletion-<candidate id>`, `removal-<id>`, `seed-<Monday of its week>`, `seed-ratio`. */
  id: Schema.String,
  kind: UpcomingKind,
  service: UpcomingService,
  /** The movie's or the series' title; for a seed cleanup, "14 torrents". */
  title: Schema.String,
  /** "S02E05", "S01E07–E08" */
  episode: Schema.optionalKey(Schema.String),
  posterUrl: Schema.optionalKey(Schema.String),
  /**
   * The library title the row opens: `movie:<radarr id>`, `series:<sonarr id>`. A release's; a
   * deletion's or a removal's when Radarr or Sonarr knows the title (a season's: its series).
   */
  libraryId: Schema.optionalKey(Schema.String),
  /**
   * Epoch seconds it happens at. A movie's release is a day (its midnight, `timed` false). None for
   * a seed cleanup by ratio: no date can be known.
   */
  at: Schema.optionalKey(Schema.Finite),
  /** Whether `at` has a meaningful time of day (an episode's air time, a run of Reclaimerr or Cleanuparr). */
  timed: Schema.Boolean,
  /** A range's last instant, epoch seconds: a week of seed cleanups. */
  until: Schema.optionalKey(Schema.Finite),
  /** `at` is the earliest it can happen: a stuck removal happens only if the download is still stuck then. */
  earliest: Schema.Boolean,
  /** How many torrents a seed cleanup takes. */
  count: Schema.optionalKey(Schema.Int),
  /**
   * The space that comes back on the disk at that moment, when it's known: the last copy of the
   * files goes (the library's and every torrent seeding them). None when nothing, or not sure.
   */
  freesBytes: Schema.optionalKey(Schema.Finite),
  /**
   * Its To fix card (a deletion, a stuck removal), while To fix shows it, on its list or let go: one
   * of a kind the home doesn't watch, or ignored for now, happens all the same, with none.
   */
  fixId: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "UpcomingItem" })
export type UpcomingItem = typeof UpcomingItem.Type

/** Since when (epoch seconds) a service Upcoming reads hasn't answered. */
export const UpcomingUnavailableSince = Schema.Struct({
  service: UpcomingService,
  since: Schema.Finite,
  /** Which of its instances, when one that didn't answer has its own name (GLOSSARY: Instance): each has its entry. */
  name: Schema.optionalKey(Schema.String)
}).annotate({
  identifier: "UpcomingUnavailableSince"
})
export type UpcomingUnavailableSince = typeof UpcomingUnavailableSince.Type

export const Upcoming = Schema.Struct({
  /** The time zone the days are read in: the iPhones' (IANA), else Quai Home's `QUAI_TZ`, else UTC. */
  timeZone: Schema.String,
  /** Releases cover the next 14 days, what goes every date known; by `at`, undated last. */
  items: Schema.Array(UpcomingItem),
  /**
   * Services Quai Home reaches that didn't answer the last working out: what they plan is as they
   * gave it last.
   */
  unavailable: Schema.Array(UpcomingService),
  /** Since when each service of `unavailable` hasn't answered. Sent when asked (`unavailable=since`). */
  unavailableSince: Schema.optionalKey(Schema.Array(UpcomingUnavailableSince)),
  /** Always false now (a Quai Home too old to read seed cleanups no longer links); kept for the apps that read it. */
  homeOutdated: Schema.Boolean
}).annotate({ identifier: "Upcoming" })
export type Upcoming = typeof Upcoming.Type

/** How many days of releases Upcoming shows. */
export const upcomingReleaseDays = 14

/** What the stack will do on its own, by date. Read only. */
export class UpcomingGroup extends HttpApiGroup.make("upcoming")
  .add(
    // `read=now` (a pull): the To fix list is worked out again too, its planned deletions and stuck removals with it.
    HttpApiEndpoint.get("list", "/upcoming", { query: WorkedOutQuery, success: Upcoming })
      .annotate(OpenApi.Identifier, "getUpcoming")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
