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
    const refused = (message: string) => new TrackerActionFailed({ message })
    const missing = () => new HttpApiError.NotFound()
    return handlers
      .handle("trackers", ({ query }) => readings.read(query.period ?? "30d"))
      .handle("enable", ({ params }) =>
        trackerAdapter(params.tracker) === undefined
          ? Effect.fail(new HttpApiError.NotFound())
          : changes.changing(
            "trackerSwitched",
            setIndexerEnabled(
              { reads, documents },
              params.tracker,
              true,
              refused
            )
          ))
      .handle("enableIndexer", ({ params }) =>
        changes.changing(
          "trackerSwitched",
          enableIndexer<TrackerActionFailed | HttpApiError.NotFound>({ reads, documents }, params.id, refused, missing)
        ))
      .handle("testIndexerAgain", ({ params }) =>
        Effect.gen(function*() {
          yield* testIndexerAgain<TrackerActionFailed | HttpApiError.NotFound>(
            { reads, journal },
            params.id,
            refused,
            missing
          )
          // Its indexer alert ends now, not at the next watch.
          yield* hub.refresh("prowlarr")
        }))
  }))
