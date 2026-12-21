import { QuaiApi, TrackerActionFailed } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { HomeChanges } from "../home/HomeChanges.ts"
import { HomeDocuments } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { Journal } from "../journal/Journal.ts"
import { trackerAdapter } from "../trackers/All.ts"
import { RatioReadings } from "../trackers/RatioReadings.ts"
import { enableIndexer, setIndexerEnabled, testIndexerAgain } from "../trackers/TrackerIndexers.ts"

export const TrackersHandlers = HttpApiBuilder.group(QuaiApi, "trackers", (handlers) =>
  Effect.gen(function*() {
    const readings = yield* RatioReadings
    const reads = yield* HomeReads
    const documents = yield* HomeDocuments
    const changes = yield* HomeChanges
    const journal = yield* Journal
    const hub = yield* Hub
    return handlers
      .handle("trackers", ({ query }) => readings.read(query.period ?? "30d", { now: query.read === "now" }))
      .handle("enable", ({ params }) =>
        trackerAdapter(params.tracker) === undefined
          ? Effect.fail(new HttpApiError.NotFound())
          : changes.changing(
            "trackerSwitched",
            setIndexerEnabled(
              { reads, documents },
              params.tracker,
              true,
              (message) => new TrackerActionFailed({ message })
            )
          ))
      // Not a `trackerSwitched`: the app's other indexers have no ratio, so no fix in To fix.
      .handle("enableIndexer", ({ params }) => enableIndexer({ reads, documents }, params.id))
      .handle("testIndexerAgain", ({ params }) =>
        // Passed or not, every indexer was tested: the alerts of those that passed end now, not at the next watch.
        Effect.ensuring(testIndexerAgain({ reads, journal }, params.id), hub.refresh("prowlarr", "radarr", "sonarr")))
  }))
