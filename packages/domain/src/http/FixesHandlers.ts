import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Fixes, ReaderSeesToFix } from "../fixes/Fixes.ts"
import { AppReads, readable, readableOnly } from "./AppReads.ts"

/**
 * The To fix list for the app: `/api/fixes`, behind the iPhone's token. The list as Quai Home last
 * worked it out, or worked out now on a pull (`read=now`): the iPhone that pulled isn't notified of
 * what it sees. A Widget's reading (`seen=no`) shows it nothing: it's notified as the others are.
 */
export const FixesHandlers = HttpApiBuilder.group(QuaiApi, "fixes", (handlers) =>
  Effect.gen(function*() {
    const fixes = yield* Fixes
    return handlers
      .handle("list", ({ query }) =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const list = yield* fixes.list({
            pull: query.read === "now",
            since: query.unavailable === "since",
            libraryId: query.library === "id"
          }).pipe(Effect.provideService(ReaderSeesToFix, query.seen !== "no"))
          // A fix of a service the app doesn't read (Maintainerr's planned deletions) would fail its answer.
          return {
            ...list,
            items: readableOnly(reads, list.items),
            ...(list.letGo === undefined ? {} : { letGo: readableOnly(reads, list.letGo) }),
            unavailable: list.unavailable.filter(readable(reads)),
            ...(list.unavailableSince === undefined
              ? {}
              : { unavailableSince: readableOnly(reads, list.unavailableSince) })
          }
        }))
      .handle("settings", () => fixes.settings)
      .handle("saveSettings", ({ payload }) => fixes.saveSettings(payload))
      .handle("remove", ({ params, payload }) => fixes.remove(params.id, payload.blocklist))
      .handle("importPreview", ({ params }) => fixes.importPreview(params.id))
      .handle("import", ({ params, payload }) => fixes.importDownload(params.id, payload.assignments))
      .handle("keep", ({ params }) => fixes.keep(params.id))
      .handle("letGo", ({ params }) => fixes.letGo(params.id))
      .handle("ignoreAndWait", ({ params, payload }) => fixes.ignoreAndWait(params.id, payload.days))
      .handle("monitor", ({ params, payload }) => fixes.monitor(params.id, payload.seasons ?? []))
      .handle("delete", ({ params }) => fixes.deleteTitle(params.id))
      .handle("releases", ({ params }) => fixes.releases(params.id))
      .handle("grab", ({ params, payload }) => fixes.grab(params.id, payload))
      .handle("disable", ({ params }) => fixes.disable(params.id))
      .handle("enable", ({ params }) => fixes.enable(params.id))
  }))
