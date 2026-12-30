import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Collections } from "../collections/Collections.ts"
import { Requests } from "../requests/Requests.ts"
import { Suggestions } from "../suggestions/Suggestions.ts"
import { AppReads } from "./AppReads.ts"

/** Seerr for the app: `/api/requests`, `/api/search` and For you (`/api/suggestions`), behind the iPhone's token. */
export const RequestsHandlers = HttpApiBuilder.group(QuaiApi, "requests", (handlers) =>
  Effect.gen(function*() {
    const requests = yield* Requests
    const suggestions = yield* Suggestions
    const collections = yield* Collections
    return handlers
      .handle(
        "list",
        ({ query }) => requests.list({ pull: query.read === "now", since: query.unavailable === "since" })
      )
      .handle("approve", ({ params }) => requests.decide(params.id, "approve"))
      .handle("decline", ({ params }) => requests.decide(params.id, "decline"))
      .handle("create", ({ payload }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const createdRequest = yield* requests.create(device, payload)
          if (payload.kind === "movie") yield* collections.requested(payload.tmdbId)
          return createdRequest
        }))
      .handle("users", () => requests.users)
      .handle("search", ({ query }) => requests.search(query.query))
      .handle("seasons", ({ params }) => requests.seasons(params.tmdbId))
      .handle("titleInfo", ({ params, query }) =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          return appReads.readableCollection(yield* requests.info(params.kind, params.tmdbId, query.region))
        }))
      .handle("person", ({ params }) => requests.person(params.id))
      .handle("collections", ({ query }) => collections.incomplete({ pull: query.read === "now" }))
      .handle("collection", ({ params }) => requests.collection(params.id))
      .handle(
        "suggestions",
        ({ query }) => suggestions.list({ pull: query.read === "now", since: query.unavailable === "since" })
      )
      .handle("hideSuggestion", ({ params }) => suggestions.hide(params.id))
      .handle("setAsideIdeaSource", ({ params }) => suggestions.setAside(params.id))
      .handle("bringBackIdeaSource", ({ params }) => suggestions.bringBack(params.id))
  }))
