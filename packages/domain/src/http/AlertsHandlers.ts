import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AlertActions } from "../alerts/AlertActions.ts"
import { Alerts } from "../alerts/Alerts.ts"
import { Hub } from "../integrations/Hub.ts"
import { AppReads, readableAlerts, readableAlertSettings } from "./AppReads.ts"

/** The app's Home: the alerts still going; the home's alert settings, set in the app. */
export const AlertsHandlers = HttpApiBuilder.group(QuaiApi, "alerts", (handlers) =>
  Effect.gen(function*() {
    const alerts = yield* Alerts
    const actions = yield* AlertActions
    const hub = yield* Hub
    return handlers
      .handle("active", () =>
        Effect.flatMap(AppReads, (reads) => Effect.map(alerts.active, (active) => readableAlerts(reads, active))))
      .handle("settings", () =>
        Effect.flatMap(AppReads, (reads) =>
          Effect.map(alerts.settings, (settings) =>
            readableAlertSettings(reads, settings))))
      // A kind turned on or off changes what Quai Home watches.
      .handle("saveSettings", ({ payload }) =>
        Effect.flatMap(AppReads, (reads) =>
          Effect.map(
            Effect.tap(alerts.saveSettings(payload), () =>
              hub.sync),
            (saved) =>
              readableAlertSettings(reads, saved)
          )))
      .handle("testAgain", ({ params }) =>
        actions.testAgain(params.id))
      .handle("restartVpn", ({ params }) => actions.restartVpn(params.id))
  }))
