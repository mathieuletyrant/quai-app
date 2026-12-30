import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Upcoming } from "../upcoming/Upcoming.ts"
import { AppReads, readable, readableOnly } from "./AppReads.ts"

export const UpcomingHandlers = HttpApiBuilder.group(QuaiApi, "upcoming", (handlers) =>
  Effect.gen(function*() {
    const upcoming = yield* Upcoming
    return handlers.handle(
      "list",
      ({ query }) =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const list = yield* upcoming.list({ pull: query.read === "now", since: query.unavailable === "since" })
          return {
            ...list,
            // A row of a service the app doesn't read (Maintainerr's planned deletions) would fail its answer.
            items: readableOnly(reads, list.items),
            unavailable: list.unavailable.filter(readable(reads)),
            ...(list.unavailableSince === undefined
              ? {}
              : {
                // Temporary (docs/temporary-code.md): an app from before several instances reads no name.
                unavailableSince: readableOnly(reads, list.unavailableSince).map(({ name, ...entry }) =>
                  reads.instances && name !== undefined ? { ...entry, name } : entry
                )
              })
          }
        })
    )
  }))
