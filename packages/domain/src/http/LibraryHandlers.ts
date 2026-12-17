import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Fixes } from "../fixes/Fixes.ts"
import { DeleteTitle } from "../library/DeleteTitle.ts"
import { Library } from "../library/Library.ts"
import { FreeUpSpace } from "../storage/FreeUpSpace.ts"
import { Suggestions } from "../suggestions/Suggestions.ts"

export const LibraryHandlers = HttpApiBuilder.group(QuaiApi, "library", (handlers) =>
  Effect.gen(function*() {
    const library = yield* Library
    const deleteTitle = yield* DeleteTitle
    const suggestions = yield* Suggestions
    const fixes = yield* Fixes
    const freeUpSpace = yield* FreeUpSpace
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
      .handle("deletion", ({ params }) =>
        Effect.flatMap(CurrentDevice, (device) => deleteTitle.deletion(device, params.id)))
      .handle("delete", ({ params, payload }) =>
        // The app reads To fix right after: the title's fix must be gone from it.
        fixes.changing(Effect.flatMap(CurrentDevice, (device) =>
          deleteTitle.delete(device, params.id, payload))).pipe(
            // Its torrents left seeding only seed, its ideas no longer count.
            Effect.tap(() => Effect.forkDetach(Effect.all([freeUpSpace.check, suggestions.check], { discard: true })))
          ))
  }))
