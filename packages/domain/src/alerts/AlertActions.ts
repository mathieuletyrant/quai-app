import { AlertActionFailed, type HomeOffline } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads } from "../home/HomeReads.ts"
import { isArr, testAgainCall } from "../integrations/arrHealth.ts"
import { Hub } from "../integrations/Hub.ts"
import { Journal } from "../journal/Journal.ts"
import { Alerts, whatOf } from "./Alerts.ts"

type AlertActionError = HomeOffline | HttpApiError.NotFound | AlertActionFailed

/** The buttons of the alerts on the app's Home. */
export class AlertActions extends Context.Service<AlertActions, {
  /** *Test again*: the *arr tests the providers its alert is about; not found when it's over or doesn't offer it. */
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
            const call = testAgainCall(service, whatOf(alert))
            if (call === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
            yield* journal.outcome(
              { level: "info", source: service, kind: "alert.testAgain", text: `Tested again: ${alert.title}` },
              reads.write(call, (message) => new AlertActionFailed({ message }))
            )
            // Its health is read again now: a provider that passed is no longer failing.
            yield* hub.refresh(service)
          })
      }
    })
  )
}
