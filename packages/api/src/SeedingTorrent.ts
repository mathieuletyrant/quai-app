import { Schema } from "effect"

/** A finished torrent, as Free up space and a title's page show it. */
export const SeedingTorrent = Schema.Struct({
  hash: Schema.String,
  /** As the download client names it: the release. */
  name: Schema.String,
  category: Schema.optionalKey(Schema.String),
  ratio: Schema.Finite,
  /** The host of the tracker it seeds to ("c411.org"); absent while no tracker works for it. */
  tracker: Schema.optionalKey(Schema.String),
  /** Its seed time (GLOSSARY): the seconds it has seeded, as the download client counts them, its pauses left out. Only when asked. */
  seedingSeconds: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "SeedingTorrent" })
export type SeedingTorrent = typeof SeedingTorrent.Type
