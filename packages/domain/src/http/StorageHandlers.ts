import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { FreeUpSpace } from "../storage/FreeUpSpace.ts"
import { Storage } from "../storage/Storage.ts"
import { AppReads, readable, readableNames, readableOnly } from "./AppReads.ts"

export const StorageHandlers = HttpApiBuilder.group(QuaiApi, "storage", (handlers) =>
  Effect.gen(function*() {
    const storage = yield* Storage
    const freeUpSpace = yield* FreeUpSpace
    return handlers
      .handle("storage", ({ query }) =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const read = yield* storage.read(query.period ?? "30d", {
            freeUpSpaceMarks: query.marks === "withFreeUpSpace"
          })
          return { ...read, disks: read.disks.map((disk) => ({ ...disk, marks: readableOnly(reads, disk.marks) })) }
        }))
      .handle("seedingOnly", ({ query }) =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const list = readableNames(
            reads,
            yield* freeUpSpace.list({
              posters: query.with === "posters",
              now: query.read === "now",
              checkedAt: query.checked === "at",
              since: query.unavailable === "since",
              seedTime: query.seed === "time"
            })
          )
          return {
            ...list,
            unavailable: list.unavailable.filter(readable(reads)),
            ...(list.unavailableSince === undefined
              ? {}
              : { unavailableSince: readableOnly(reads, list.unavailableSince) })
          }
        }))
      .handle("removeSeedingOnly", ({ payload }) => freeUpSpace.remove(payload.ids))
  }))
