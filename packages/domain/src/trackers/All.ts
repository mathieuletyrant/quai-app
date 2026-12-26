import type { TrackerId } from "@quai/api"
import { c411 } from "./c411.ts"
import { demoTrackers } from "./demo.ts"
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
    // Its site is in English alone: its menus keep their names in French too.
    keyHint: "The Old School, My Settings → API Key."
  }),
  ...demoTrackers
]

const byId = new Map(trackerAdapters.map((adapter) => [adapter.id, adapter]))

export const trackerAdapter = (id: TrackerId): TrackerAdapter | undefined => byId.get(id)

/** An indexer of Prowlarr, as far as its order goes. */
export interface IndexerPriority {
  readonly definitionName?: string | null | undefined
  readonly priority?: number | null | undefined
}

/**
 * The trackers in Prowlarr's priority order (1 first: the indexer searched first); one Prowlarr
 * doesn't list, or without a priority, after, in `trackerAdapters`' order.
 */
export const inPriorityOrder = (
  adapters: ReadonlyArray<TrackerAdapter>,
  indexers: ReadonlyArray<IndexerPriority>
): ReadonlyArray<TrackerAdapter> => {
  const priorities = new Map<string, number>()
  for (const indexer of indexers) {
    const tracker = indexer.definitionName == null ? undefined : trackerOfDefinition(indexer.definitionName)
    if (tracker === undefined || indexer.priority == null) continue
    priorities.set(tracker.id, Math.min(indexer.priority, priorities.get(tracker.id) ?? Number.POSITIVE_INFINITY))
  }
  // Unranked after every rank; the sort is stable, so equal ranks keep the adapters' order.
  const rank = (adapter: TrackerAdapter) => priorities.get(adapter.id) ?? Number.MAX_SAFE_INTEGER
  return [...adapters].sort((left, right) => rank(left) - rank(right))
}

/** The tracker a Prowlarr definition is, if Quai reads it. */
export const trackerOfDefinition = (definition: string): TrackerAdapter | undefined =>
  trackerAdapters.find((adapter) => adapter.definitions.includes(definition.toLowerCase()))
