import { AlertActionFailed, type HomeOffline, journalSourceNames } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads } from "../home/HomeReads.ts"
import { isArr, testAgainCalls } from "../integrations/arrHealth.ts"
import { Hub } from "../integrations/Hub.ts"
import { Journal } from "../journal/Journal.ts"
import { Alerts, whatOf } from "./Alerts.ts"

type AlertActionError = HomeOffline | HttpApiError.NotFound | AlertActionFailed

/** The buttons of the alerts on the app's Home. */
export class AlertActions extends Context.Service<AlertActions, {
  /**
   * *Test again*: the *arr tests the providers its alert is about (on an indexer alert, Prowlarr then
   * Radarr and Sonarr, stopping at the first still failing); not found when it's over or doesn't offer it.
   */
  readonly testAgain: (id: string) => Effect.Effect<void, AlertActionError>
}>()("quai/AlertActions") {
  static readonly layer = Layer.effect(
    AlertActions,
    Effect.gen(function*() {
      const alerts = yield* Alerts
      const reads = yield* HomeReads
      const journal = yield* Journal
      const hub = yield* Hub
      return {
        testAgain: (id) =>
          Effect.gen(function*() {
            const going = yield* alerts.going(id)
            if (Option.isNone(going) || going.value.actions?.includes("testAgain") !== true) {
              return yield* Effect.fail(new HttpApiError.NotFound())
            }
            const alert = going.value
            const service = alert.scope
            if (!isArr(service)) return yield* Effect.fail(new HttpApiError.NotFound())
            const calls = testAgainCalls(service, whatOf(alert), yield* reads.services)
            if (calls.length === 0) return yield* Effect.fail(new HttpApiError.NotFound())
            // Several *arrs tested: the reason says which one still fails.
            const refused = (arr: string) => (message: string) =>
              new AlertActionFailed({
                message: calls.length > 1 && isArr(arr) ? `${journalSourceNames[arr]}: ${message}` : message
              })
            yield* journal.outcome(
              { level: "info", source: service, kind: "alert.testAgain", text: `Tested again: ${alert.title}` },
              Effect.forEach(calls, (call) => reads.write(call, refused(call.service)), { discard: true })
            )
            // Its health is read again now: a provider that passed is no longer failing.
            yield* hub.refresh(service)
          })
      }
    })
  )
}
