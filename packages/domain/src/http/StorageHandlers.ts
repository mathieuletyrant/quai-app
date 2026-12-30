import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { FreeUpSpace } from "../storage/FreeUpSpace.ts"
import { Storage } from "../storage/Storage.ts"
import { AppReads } from "./AppReads.ts"

export const StorageHandlers = HttpApiBuilder.group(QuaiApi, "storage", (handlers) =>
  Effect.gen(function*() {
    const storage = yield* Storage
    const freeUpSpace = yield* FreeUpSpace
    return handlers
      .handle("storage", ({ query }) =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          const storageRead = yield* storage.read(query.period ?? "30d", {
            freeUpSpaceMarks: query.marks === "withFreeUpSpace"
          })
          return {
            ...storageRead,
            disks: storageRead.disks.map((disk) => ({ ...disk, marks: appReads.readableEntries(disk.marks) }))
          }
        }))
      .handle("seedingOnly", ({ query }) =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          const seedingOnlyList = appReads.readableUnavailableNames(
            yield* freeUpSpace.list({
              posters: query.with === "posters",
              now: query.read === "now",
              checkedAt: query.checked === "at",
              since: query.unavailable === "since",
              seedTime: query.seed === "time"
            })
          )
          return { ...seedingOnlyList, ...appReads.readableUnavailable(seedingOnlyList) }
        }))
      .handle("removeSeedingOnly", ({ payload }) => freeUpSpace.remove(payload.ids))
  }))
