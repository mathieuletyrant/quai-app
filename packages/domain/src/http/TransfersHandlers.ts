import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Transfers } from "../services/Transfers.ts"
import { AppReads } from "./AppReads.ts"

/** The Home's Transfers tile, `/api/transfers`, and the torrents its screen lists, behind the iPhone's token. */
export const TransfersHandlers = HttpApiBuilder.group(QuaiApi, "transfers", (handlers) =>
  Effect.gen(function*() {
    const transfers = yield* Transfers
    return handlers.handle("transfers", () =>
      Effect.gen(function*() {
        const appReads = yield* AppReads.ofRequest
        const { notAnsweringNames, silent, ...transfersRead } = yield* transfers.read
        // A client the app can't read would fail its whole answer: its speeds stay, its name doesn't.
        return {
          ...transfersRead,
          notAnswering: appReads.readableSilentServices(transfersRead.notAnswering, silent),
          ...(appReads.has("instances") && notAnsweringNames !== undefined ? { notAnsweringNames } : {})
        }
      })).handle("torrents", () =>
        Effect.gen(function*() {
          const appReads = yield* AppReads.ofRequest
          const stages = appReads.has("jobStages") && appReads.has("usenetClients")
          const { silent, ...torrentsRead } = appReads.readableUnavailableNames(yield* transfers.torrents(stages))
          const visible = torrentsRead.torrents.filter((torrent) => appReads.readsService(torrent.client))
          const jobs = stages && appReads.has("instances") && appReads.has("jobPriority")
            ? visible
            : visible.map(({ priority: _priority, ...torrent }) => torrent)
          return {
            ...torrentsRead,
            torrents: appReads.readableInstances(
              stages ? jobs : jobs.map(({ jobStage: _stage, stageProgress: _progress, ...torrent }) => torrent)
            ),
            unavailable: appReads.readableSilentServices(torrentsRead.unavailable, silent)
          }
        })).handle("act", ({ params, payload }) => transfers.act({ action: params.action, job: payload }))
      .handle("setJobPriority", ({ payload }) => transfers.act({ ...payload, action: "priority" }))
  }))
