import { CurrentDevice, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AlertActions } from "../alerts/AlertActions.ts"
import { Alerts } from "../alerts/Alerts.ts"

/** The app's Home: the alerts still going, for the iPhone that asks. */
export const AlertsHandlers = HttpApiBuilder.group(QuaiApi, "alerts", (handlers) =>
  Effect.gen(function*() {
    const alerts = yield* Alerts
    const actions = yield* AlertActions
    return handlers
      .handle("active", () => Effect.flatMap(CurrentDevice, (device) => alerts.active(device.id)))
      .handle("testAgain", ({ params }) => actions.testAgain(params.id))
  }))
