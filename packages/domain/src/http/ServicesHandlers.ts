import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Services } from "../services/Services.ts"

/** The app's Services screen: `/api/services`, behind the iPhone's token. */
export const ServicesHandlers = HttpApiBuilder.group(QuaiApi, "servicesScreen", (handlers) =>
  Effect.gen(function*() {
    const services = yield* Services
    return handlers
      .handle("overview", () => services.overview)
      .handle("setControl", ({ params, payload }) => services.setControl(params.id, payload.on))
  }))
