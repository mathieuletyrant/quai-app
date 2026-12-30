import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Upcoming } from "../upcoming/Upcoming.ts"
import { AppReads } from "./AppReads.ts"

export const UpcomingHandlers = HttpApiBuilder.group(QuaiApi, "upcoming", (handlers) =>
  Effect.gen(function*() {
    const upcoming = yield* Upcoming
    return handlers.handle(
      "list",
      ({ query }) =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          const upcomingList = yield* upcoming.list({
            pull: query.read === "now",
            since: query.unavailable === "since"
          })
          return {
            ...upcomingList,
            // A row of a service the app doesn't read (Maintainerr's planned deletions) would fail its answer.
            items: appReads.readableEntries(upcomingList.items),
            ...appReads.readableUnavailable(upcomingList)
          }
        })
    )
  }))
