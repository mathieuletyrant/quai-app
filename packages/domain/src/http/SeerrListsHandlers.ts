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
      .handle("genres", () => lists.genres)
      .handle("shownGenres", () => lists.shownGenres)
      .handle("page", ({ params, query }) => {
        const { page, ...narrowing } = query
        return lists.page(params.id, page, narrowing)
      })
  }))
