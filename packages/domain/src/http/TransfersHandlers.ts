import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Transfers } from "../services/Transfers.ts"
import { AppReads, readable } from "./AppReads.ts"

/** The Home's Transfers tile, `/api/transfers`, and the torrents its screen lists, behind the iPhone's token. */
export const TransfersHandlers = HttpApiBuilder.group(QuaiApi, "transfers", (handlers) =>
  Effect.gen(function*() {
    const transfers = yield* Transfers
    return handlers.handle("transfers", () =>
      Effect.gen(function*() {
        const reads = yield* AppReads
        const read = yield* transfers.read
        // A client the app can't read would fail its whole answer: its speeds stay, its name doesn't.
        return { ...read, notAnswering: read.notAnswering.filter(readable(reads)) }
      })).handle("torrents", () =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const read = yield* transfers.torrents
          return {
            torrents: read.torrents.filter((torrent) => readable(reads)(torrent.client)),
            unavailable: read.unavailable.filter(readable(reads))
          }
        })).handle("act", ({ params, payload }) => transfers.act(params.action, payload))
  }))
