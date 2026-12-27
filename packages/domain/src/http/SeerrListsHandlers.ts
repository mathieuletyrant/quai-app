import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SeerrLists } from "../seerrLists/SeerrLists.ts"

/** The Seerr lists: `/api/seerr-lists`, behind the iPhone's token. */
export const SeerrListsHandlers = HttpApiBuilder.group(QuaiApi, "seerrLists", (handlers) =>
  Effect.gen(function*() {
    const lists = yield* SeerrLists
    return handlers
      .handle("list", ({ query }) => lists.list({ pull: query.read === "now" }))
      .handle("page", ({ params, query }) => lists.page(params.id, query.page))
  }))
