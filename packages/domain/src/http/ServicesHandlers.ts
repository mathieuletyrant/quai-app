import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Services } from "../services/Services.ts"
import { AppReads, readableOnly } from "./AppReads.ts"

/** The Home's Services tile: `/api/services`, behind the iPhone's token. */
export const ServicesHandlers = HttpApiBuilder.group(QuaiApi, "servicesTile", (handlers) =>
  Effect.gen(function*() {
    const services = yield* Services
    return handlers.handle("overview", () =>
      Effect.gen(function*() {
        const reads = yield* AppReads
        const overview = yield* services.overview
        return { ...overview, items: readableOnly(reads, overview.items) }
      }))
  }))
