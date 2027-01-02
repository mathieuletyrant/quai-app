import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { DeleteTitle } from "../library/DeleteTitle.ts"
import { Library } from "../library/Library.ts"
import { TitleSubtitles } from "../library/TitleSubtitles.ts"
import { AppReads } from "./AppReads.ts"

export const LibraryHandlers = HttpApiBuilder.group(QuaiApi, "library", (handlers) =>
  Effect.gen(function*() {
    const library = yield* Library
    const deleteTitle = yield* DeleteTitle
    const subtitles = yield* TitleSubtitles
    return handlers
      .handle("library", ({ query }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const libraryAnswer = yield* library.list(device.id)
          // The library the app holds is still this one: 304, nothing is sent again.
          return query.unless === libraryAnswer.version ? undefined : libraryAnswer
        }))
      .handle("downloaded", () => library.downloaded)
      .handle("title", ({ params }) =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          return appReads.readableCollection(appReads.readableTitle(yield* library.title(params.id)))
        }))
      .handle("torrents", ({ params }) =>
        Effect.flatMap(AppReads.ofRequest, (appReads) =>
          Effect.map(library.torrents(params.id), (list) =>
            appReads.readableUnavailableNames(list))))
      .handle("subtitles", ({ params }) =>
        subtitles.read(params.id))
      .handle("searchSubtitles", ({ params }) => subtitles.search(params.id))
      .handle("search", ({ params }) => library.search(params.id))
      .handle("releases", ({ params }) =>
        // An app from before can't say that a grab replaces a file: it is offered none that would.
        Effect.flatMap(
          AppReads.ofRequest,
          (appReads) =>
            Effect.map(
              library.releases(params.id, { replacing: appReads.has("titleFiles") }),
              (releases) => appReads.readableReleases(releases)
            )
        ))
      .handle("grab", ({ params, payload }) => library.grab(params.id, payload))
      .handle("addChoices", ({ query }) => library.choices(query))
      .handle("add", ({ payload }) => Effect.flatMap(CurrentDevice, (device) => library.add(device, payload)))
      .handle("monitor", ({ params }) => library.monitor(params.id))
      .handle("setMonitored", ({ params, payload }) => library.setMonitored(params.id, payload.monitored))
      .handle("setNextSeasons", ({ params, payload }) => library.setNextSeasons(params.id, payload.monitored))
      .handle("edit", ({ params, payload }) => library.edit(params.id, payload))
      .handle(
        "deletion",
        ({ params }) => Effect.flatMap(CurrentDevice, (device) => deleteTitle.deletion(device, params.id))
      )
      .handle(
        "delete",
        ({ params, payload }) =>
          Effect.flatMap(CurrentDevice, (device) => deleteTitle.delete(device, params.id, payload))
      )
  }))
