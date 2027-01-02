import { Schema } from "effect"

/** One release an indexer offers for a title. */
export const Release = Schema.Struct({
  /** Quai Home's own id for it, to grab it by: never the service's, which may hold the account's key on the tracker. */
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
  /** Where Radarr or Sonarr ranks that quality: the higher, the better. Absent from a Quai Home older than it. */
  qualityWeight: Schema.optionalKey(Schema.Int),
  languages: Schema.Array(Schema.String),
  ageHours: Schema.Finite,
  /** Its score (GLOSSARY): what the custom formats it matches add up to. */
  customFormatScore: Schema.optionalKey(Schema.Int),
  /** The custom formats it matches. Absent from a Quai Home older than it. */
  customFormats: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Its page on the indexer's site, without the account's key. Absent when none can be given, or from a Quai Home older than it. */
  pageUrl: Schema.optionalKey(Schema.String),
  /**
   * The share of its size the tracker doesn't count as downloaded (GLOSSARY: Freeleech): 25, 50, 75, or 100 for all.
   * Absent when all of it counts, or from a Quai Home older than it.
   */
  freeleechPercent: Schema.optionalKey(Schema.Int),
  /** The group that made it, "NTb". Absent when its name doesn't say, or from a Quai Home older than it. */
  releaseGroup: Schema.optionalKey(Schema.String),
  /** Made by the tracker's own group. Absent when it isn't, or from a Quai Home older than it. */
  internal: Schema.optionalKey(Schema.Boolean),
  /** "Director's Cut". Absent when its name says none, or from a Quai Home older than it. */
  edition: Schema.optionalKey(Schema.String),
  /** Radarr or Sonarr wouldn't grab it on its own: `rejections` says why. It can still be grabbed. */
  rejected: Schema.Boolean,
  rejections: Schema.Array(Schema.String)
}).annotate({ identifier: "Release" })
export type Release = typeof Release.Type

/** What an interactive search (GLOSSARY) found. */
export const Releases = Schema.Struct({
  /** Accepted ones first, then as Radarr or Sonarr ranks them. */
  items: Schema.Array(Release),
  /**
   * How many packs were left out of `items`: they bring what is searched for along with episodes that
   * aren't missing (on disk, not monitored). Absent from a Quai Home older than it.
   */
  packsLeftOut: Schema.optionalKey(Schema.Int),
  /**
   * Whether something searched for is already in Radarr's or Sonarr's queue: the app asks before
   * grabbing another. Absent when the queue didn't answer, or from a Quai Home older than it.
   */
  downloading: Schema.optionalKey(Schema.Boolean),
  /** What was searched for has its file: the release picked replaces it, so the app asks first. */
  replaces: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "Releases" })
export type Releases = typeof Releases.Type

export const GrabRelease = Schema.Struct({
  guid: Schema.String,
  indexerId: Schema.Int,
  /** The file on disk may be replaced, as the app asked. Without it, nothing is grabbed over a file. */
  replace: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "GrabRelease" })
export type GrabRelease = typeof GrabRelease.Type
