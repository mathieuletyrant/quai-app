import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Spotted } from "../spotted/Spotted.ts"

/** Spotted: `/api/spotted`, behind the iPhone's token. */
export const SpottedHandlers = HttpApiBuilder.group(QuaiApi, "spotted", (handlers) =>
  Effect.gen(function*() {
    const spotted = yield* Spotted
    return handlers
      .handle("list", () => Effect.flatMap(CurrentDevice, (device) => spotted.list(device.id)))
      .handle("share", ({ params }) => Effect.flatMap(CurrentDevice, (device) => spotted.share(params.id, device.id)))
      .handle("send", ({ payload }) => Effect.flatMap(CurrentDevice, (device) => spotted.send(payload, device)))
      .handle("retry", ({ params, payload }) => spotted.retry(params.id, payload))
      .handle("remove", ({ params }) => spotted.remove(params.id))
  }))
