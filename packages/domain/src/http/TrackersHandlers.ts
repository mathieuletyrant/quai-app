import { QuaiApi, TrackerActionFailed } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { HomeChanges } from "../home/HomeChanges.ts"
import { HomeDocuments } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { trackerAdapter } from "../trackers/All.ts"
import { RatioReadings } from "../trackers/RatioReadings.ts"
import { setIndexerEnabled } from "../trackers/TrackerIndexers.ts"

export const TrackersHandlers = HttpApiBuilder.group(QuaiApi, "trackers", (handlers) =>
  Effect.gen(function*() {
    const readings = yield* RatioReadings
    const reads = yield* HomeReads
    const documents = yield* HomeDocuments
    const changes = yield* HomeChanges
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
              (message) => new TrackerActionFailed({ message })
            )
          ))
  }))
