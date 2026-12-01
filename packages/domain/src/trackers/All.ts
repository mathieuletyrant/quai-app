import type { TrackerId } from "@quai/api"
import { c411 } from "./c411.ts"
import type { TrackerAdapter } from "./TrackerAdapter.ts"
import { unit3d } from "./unit3d.ts"
import { v3x } from "./v3x.ts"

/** Every tracker Quai reads, in the order the console and the app list them. A new one goes here. */
export const trackerAdapters: ReadonlyArray<TrackerAdapter> = [
  c411,
  v3x,
  unit3d({
    id: "theoldschool",
    name: "The Old School",
    origin: "https://theoldschool.cc",
    definitions: ["theoldschool-api", "theoldschool"],
    keyHint: "The Old School, My Settings → API Key."
  })
]

const byId = new Map(trackerAdapters.map((adapter) => [adapter.id, adapter]))

export const trackerAdapter = (id: TrackerId): TrackerAdapter | undefined => byId.get(id)

/** The tracker a Prowlarr definition is, if Quai reads it. */
export const trackerOfDefinition = (definition: string): TrackerAdapter | undefined =>
  trackerAdapters.find((adapter) => adapter.definitions.includes(definition.toLowerCase()))
