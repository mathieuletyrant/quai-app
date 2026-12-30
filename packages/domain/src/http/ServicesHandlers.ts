import { CurrentDevice, isInstanceId, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { Restart } from "../services/Restart.ts"
import { Services } from "../services/Services.ts"
import { AppReads, readableInstances, readableOnly } from "./AppReads.ts"

/** The Home's Services tile and Restart: `/api/services`, behind the iPhone's token. */
export const ServicesHandlers = HttpApiBuilder.group(QuaiApi, "servicesTile", (handlers) =>
  Effect.gen(function*() {
    const services = yield* Services
    const restart = yield* Restart
    return handlers.handle("restart", ({ params }) =>
      Effect.flatMap(CurrentDevice, (device) =>
        isInstanceId(params.service)
          ? restart.restart(device, params.service)
          : Effect.fail(new HttpApiError.NotFound()))).handle("overview", () =>
        Effect.gen(function*() {
          const reads = yield* AppReads
          const overview = yield* services.overview
          // The VPN, like Gluetun's row, only for an app that reads it: another would fail its whole answer.
          const { vpn, ...read } = overview
          return {
            ...read,
            // Temporary (docs/temporary-code.md): a service's container, only for an app that reads it.
            items: readableInstances(reads, readableOnly(reads, overview.items)).map(({ container, ...item }) =>
              reads.restart && container !== undefined ? { ...item, container } : item
            ),
            ...(reads.vpn && vpn !== undefined ? { vpn } : {})
          }
        }))
  }))
