import { QuaiApi } from "@quai/api"
import { Clock, Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { homeUpdate, ServerInfo } from "../Version.ts"

export const SystemHandlers = HttpApiBuilder.group(QuaiApi, "system", (handlers) =>
  Effect.gen(function*() {
    const info = yield* ServerInfo
    return handlers.handle("health", () =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const cloudVersion = info.cloudVersion?.()
        const update = homeUpdate(info.version, cloudVersion)
        return {
          status: "ok" as const,
          version: info.version,
          uptimeSeconds: Math.max(0, Math.floor((now - info.startedAt) / 1000)),
          ...(cloudVersion === undefined ? {} : { cloudVersion }),
          ...(Option.isSome(update) ? { update: update.value } : {})
        }
      }))
  }))
