import { Schema } from "effect"

/** What a title is: a movie (Radarr's) or a series (Sonarr's). */
export const TitleKind = Schema.Literals(["movie", "series"]).annotate({ identifier: "TitleKind" })
export type TitleKind = typeof TitleKind.Type

/**
 * Where a title stands:
 * - `requestable`: neither in Radarr or Sonarr nor asked for;
 * - `requested`: asked for in Seerr and waiting for approval (a title Seerr names: or on its way);
 * - `partial`: a series Sonarr has with some seasons it doesn't monitor: they can still be added
 *   or requested;
 * - `available`: in Radarr or Sonarr (a series, every season monitored).
 */
export const TitleState = Schema.Literals(["requestable", "requested", "partial", "available"]).annotate({
  identifier: "TitleState"
})
export type TitleState = typeof TitleState.Type

/** A collection (GLOSSARY), named: enough to open it. */
export const CollectionRef = Schema.Struct({
  /** TMDB's collection id. */
  id: Schema.Int,
  name: Schema.String
}).annotate({ identifier: "CollectionRef" })
export type CollectionRef = typeof CollectionRef.Type

/** A season of a series, as the season picker shows it. Specials (season 0) are left out. */
export const SeasonChoice = Schema.Struct({
  number: Schema.Int,
  episodes: Schema.optionalKey(Schema.Int),
  /** `requestable`, or already asked for or there. */
  state: TitleState
}).annotate({ identifier: "SeasonChoice" })
export type SeasonChoice = typeof SeasonChoice.Type
