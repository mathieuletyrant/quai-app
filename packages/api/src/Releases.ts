import { Schema } from "effect"

/** One release an indexer offers for what a title misses. */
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
  /** Where Radarr or Sonarr ranks that quality: the higher, the better. Absent from a Quai Home older than it. */
  qualityWeight: Schema.optionalKey(Schema.Int),
  languages: Schema.Array(Schema.String),
  ageHours: Schema.Finite,
  /** Its score (GLOSSARY): what the custom formats it matches add up to. */
  customFormatScore: Schema.optionalKey(Schema.Int),
  /** The custom formats it matches. Absent from a Quai Home older than it. */
  customFormats: Schema.optionalKey(Schema.Array(Schema.String)),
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
   * How many packs were left out of `items`: they hold what is searched for and episodes already on
   * disk, which grabbing them could replace. Absent when Sonarr didn't say what is on disk, or from a
   * Quai Home older than it.
   */
  packsLeftOut: Schema.optionalKey(Schema.Int),
  /**
   * Whether something searched for is already in Radarr's or Sonarr's queue: the app asks before
   * grabbing another. Absent when the queue didn't answer, or from a Quai Home older than it.
   */
  downloading: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "Releases" })
export type Releases = typeof Releases.Type

export const GrabRelease = Schema.Struct({
  guid: Schema.String,
  indexerId: Schema.Int
}).annotate({ identifier: "GrabRelease" })
export type GrabRelease = typeof GrabRelease.Type
