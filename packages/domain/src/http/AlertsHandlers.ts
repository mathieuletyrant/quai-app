import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AlertActions } from "../alerts/AlertActions.ts"
import { Alerts } from "../alerts/Alerts.ts"
import { Hub } from "../integrations/Hub.ts"
import { AppReads } from "./AppReads.ts"

/** The app's Home: the alerts still going; the home's alert settings, set in the app. */
export const AlertsHandlers = HttpApiBuilder.group(QuaiApi, "alerts", (handlers) =>
  Effect.gen(function*() {
    const alerts = yield* Alerts
    const actions = yield* AlertActions
    const hub = yield* Hub
    return handlers
      .handle("active", () =>
        Effect.flatMap(AppReads.ofRequest, (appReads) =>
          Effect.map(alerts.active, (activeAlerts) =>
            appReads.readableAlerts(activeAlerts))))
      .handle("settings", () =>
        Effect.flatMap(AppReads.ofRequest, (appReads) =>
          Effect.map(alerts.settings, (settings) =>
            appReads.readableAlertSettings(settings))))
      // A kind turned on or off changes what Quai Home watches.
      .handle("saveSettings", ({ payload }) =>
        Effect.flatMap(AppReads.ofRequest, (appReads) =>
          Effect.map(
            Effect.tap(alerts.saveSettings(payload), () =>
              hub.sync),
            (savedSettings) =>
              appReads.readableAlertSettings(savedSettings)
          )))
      .handle("testAgain", ({ params }) =>
        actions.testAgain(params.id))
      .handle("restartVpn", ({ params }) => actions.restartVpn(params.id))
  }))
