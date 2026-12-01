import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { RatioReadings } from "../trackers/RatioReadings.ts"

export const TrackersHandlers = HttpApiBuilder.group(QuaiApi, "trackers", (handlers) =>
  Effect.gen(function*() {
    const readings = yield* RatioReadings
    return handlers.handle("trackers", ({ query }) => readings.read(query.period ?? "30d"))
  }))
