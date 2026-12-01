import { defaultFixSettings, FixSettings, type HomeOffline } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import { type HomeDocuments, toOffline } from "../home/HomeLink.ts"

/**
 * `settings/fixes`: the kinds the home watches and its ratio thresholds (`FixSettings`), every kind
 * until saved. Not under `fixes/`, where every document is something the user hid.
 */
export const fixSettingsKey = "settings/fixes"
const decodeFixSettings = Schema.decodeUnknownOption(FixSettings)

/** The kinds in `FixKind`'s order, each once; the thresholds as they are. */
export const inKindOrder = (settings: FixSettings): FixSettings => ({
  ...settings,
  watched: defaultFixSettings.watched.filter((kind) => settings.watched.includes(kind))
})

/** The home's To fix settings, as saved or the defaults. */
export const readFixSettings = (documents: HomeDocuments["Service"]): Effect.Effect<FixSettings, HomeOffline> =>
  Effect.map(
    Effect.mapError(documents.get(fixSettingsKey), toOffline),
    (doc) => Option.getOrElse(Option.flatMap(doc, decodeFixSettings), () => defaultFixSettings)
  )
