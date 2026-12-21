import { maxJournalPage, QuaiApi } from "@quai/api"
import { Clock, Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Journal } from "../journal/Journal.ts"
import { homeUpdate, ServerInfo } from "../Version.ts"

/** Seconds since the process started, never below 0. */
const uptimeSeconds = (info: ServerInfo["Service"]) =>
  Effect.map(Clock.currentTimeMillis, (now) => Math.max(0, Math.floor((now - info.startedAt) / 1000)))

export const SystemHandlers = HttpApiBuilder.group(QuaiApi, "system", (handlers) =>
  Effect.gen(function*() {
    const info = yield* ServerInfo
    return handlers.handle("health", () =>
      Effect.map(uptimeSeconds(info), (uptime) => {
        const cloudVersion = info.cloudVersion?.()
        const update = homeUpdate(info.version, cloudVersion)
        return {
          status: "ok" as const,
          version: info.version,
          uptimeSeconds: uptime,
          ...(cloudVersion === undefined ? {} : { cloudVersion }),
          ...(Option.isSome(update) ? { update: update.value } : {})
        }
      }))
  }))

/** Quai Home's part of a report: its logs and the journal's last page, every kind. */
export const ReportHandlers = HttpApiBuilder.group(QuaiApi, "report", (handlers) =>
  Effect.gen(function*() {
    const info = yield* ServerInfo
    const journal = yield* Journal
    return handlers.handle("homeReport", () =>
      Effect.all({
        uptimeSeconds: uptimeSeconds(info),
        logs: info.recentLogs ?? Effect.succeed([]),
        journal: Effect.map(journal.history({ limit: maxJournalPage }), (page) => page.entries)
      }).pipe(Effect.map((parts) => ({ version: info.version, ...parts }))))
  }))
