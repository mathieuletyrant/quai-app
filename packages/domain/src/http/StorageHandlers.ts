import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { FreeUpSpace } from "../storage/FreeUpSpace.ts"
import { Storage } from "../storage/Storage.ts"

export const StorageHandlers = HttpApiBuilder.group(QuaiApi, "storage", (handlers) =>
  Effect.gen(function*() {
    const storage = yield* Storage
    const freeUpSpace = yield* FreeUpSpace
    return handlers
      .handle("storage", ({ query }) =>
        storage.read(query.period ?? "30d", { freeUpSpaceMarks: query.marks === "withFreeUpSpace" }))
      .handle("seedingOnly", ({ query }) =>
        freeUpSpace.list({
          posters: query.with === "posters",
          now: query.read === "now",
          checkedAt: query.checked === "at",
          since: query.unavailable === "since",
          seedTime: query.seed === "time"
        }))
      .handle("removeSeedingOnly", ({ payload }) =>
        freeUpSpace.remove(payload.ids))
  }))
