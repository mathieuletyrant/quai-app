import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Spotted } from "../spotted/Spotted.ts"

/** Spotted: `/api/spotted`, behind the iPhone's token. */
export const SpottedHandlers = HttpApiBuilder.group(QuaiApi, "spotted", (handlers) =>
  Effect.gen(function*() {
    const spotted = yield* Spotted
    return handlers
      .handle("list", () => spotted.list)
      .handle("share", ({ params }) => spotted.share(params.id))
      .handle("send", ({ payload }) => spotted.send(payload))
      .handle("retry", ({ params, payload }) => spotted.retry(params.id, payload))
      .handle("remove", ({ params }) => spotted.remove(params.id))
  }))
