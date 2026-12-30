import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Transfers } from "../services/Transfers.ts"
import { AppReads, readable, readableInstances, readableNames, readableSilent } from "./AppReads.ts"

/** The Home's Transfers tile, `/api/transfers`, and the torrents its screen lists, behind the iPhone's token. */
export const TransfersHandlers = HttpApiBuilder.group(QuaiApi, "transfers", (handlers) =>
  Effect.gen(function*() {
    const transfers = yield* Transfers
    return handlers.handle("transfers", () =>
      Effect.gen(function*() {
        const reads = yield* AppReads
        const { notAnsweringNames, silent, ...read } = yield* transfers.read
        // A client the app can't read would fail its whole answer: its speeds stay, its name doesn't.
        return {
          ...read,
          notAnswering: readableSilent(reads, read.notAnswering, silent),
          ...(reads.instances && notAnsweringNames !== undefined ? { notAnsweringNames } : {})
        }
      })).handle("torrents", () =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const { silent, ...read } = readableNames(reads, yield* transfers.torrents)
          return {
            ...read,
            torrents: readableInstances(reads, read.torrents.filter((torrent) => readable(reads)(torrent.client))),
            unavailable: readableSilent(reads, read.unavailable, silent)
          }
        })).handle("act", ({ params, payload }) => transfers.act(params.action, payload))
  }))
