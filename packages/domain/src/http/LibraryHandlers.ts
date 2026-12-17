import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Library } from "../library/Library.ts"
import { Suggestions } from "../suggestions/Suggestions.ts"

export const LibraryHandlers = HttpApiBuilder.group(QuaiApi, "library", (handlers) =>
  Effect.gen(function*() {
    const library = yield* Library
    const suggestions = yield* Suggestions
    return handlers
      .handle("library", () => Effect.flatMap(CurrentDevice, (device) => library.list(device.id)))
      .handle("title", ({ params }) => library.title(params.id))
      .handle("torrents", ({ params }) => library.torrents(params.id))
      .handle("search", ({ params }) => library.search(params.id))
      .handle("add", ({ payload }) =>
        Effect.flatMap(CurrentDevice, (device) => library.add(device, payload)).pipe(
          // A title added: For you leaves it out, and its recommendations count, from now.
          Effect.tap(() => Effect.forkDetach(suggestions.check))
        ))
      .handle("monitor", ({ params }) => library.monitor(params.id))
  }))
