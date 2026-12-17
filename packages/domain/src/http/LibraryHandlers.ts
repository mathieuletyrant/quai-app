import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { DeleteTitle } from "../library/DeleteTitle.ts"
import { Library } from "../library/Library.ts"

export const LibraryHandlers = HttpApiBuilder.group(QuaiApi, "library", (handlers) =>
  Effect.gen(function*() {
    const library = yield* Library
    const deleteTitle = yield* DeleteTitle
    return handlers
      .handle("library", () => Effect.flatMap(CurrentDevice, (device) => library.list(device.id)))
      .handle("title", ({ params }) => library.title(params.id))
      .handle("torrents", ({ params }) => library.torrents(params.id))
      .handle("search", ({ params }) => library.search(params.id))
      .handle("add", ({ payload }) => Effect.flatMap(CurrentDevice, (device) => library.add(device, payload)))
      .handle("monitor", ({ params }) => library.monitor(params.id))
      .handle("deletion", ({ params }) =>
        Effect.flatMap(CurrentDevice, (device) => deleteTitle.deletion(device, params.id)))
      .handle("delete", ({ params, payload }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          deleteTitle.delete(device, params.id, payload)))
  }))
