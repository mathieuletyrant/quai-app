import { type AlertAction, AlertActionFailed, type HomeOffline, journalSourceNames, say } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads } from "../home/HomeReads.ts"
import {
  type ArrService,
  checkHealthCall,
  commandCall,
  commandIdOf,
  commandOver,
  healthCheckedAfter,
  isArr,
  testAgainCalls
} from "../integrations/arrHealth.ts"
import { vpnRestartTimeoutMs, vpnStatusCall } from "../integrations/gluetun.ts"
import { Hub } from "../integrations/Hub.ts"
import { Journal } from "../journal/Journal.ts"
import { Alerts, whatOf } from "./Alerts.ts"

type AlertActionError = HomeOffline | HttpApiError.NotFound | AlertActionFailed

/** How often a health check running is asked how it goes. */
const healthCheckPollMs = 1_000
/**
 * How long it is followed at most, however long each ask takes: a proxy that doesn't answer takes
 * its timeout (FlareSolverr's: about 30 s) before the check ends, and the app waits a minute for
 * its answer.
 */
const healthCheckFollowedFor = "1 minute"

/**
 * The *arr's health check, run now and followed until it's over, or for a minute at most: a check
 * still running then is read later, at the next watch. Refused: the *arr's reason.
 */
const checkHealth = (reads: HomeReads["Service"], arr: ArrService, refused: (message: string) => AlertActionFailed) =>
  Effect.gen(function*() {
    const id = commandIdOf(yield* reads.write(checkHealthCall(arr), refused))
    if (id === undefined) return
    // Its answer comes from `write`, never kept: each ask reads how it goes now.
    const over = reads.write(commandCall(arr, id), refused).pipe(
      Effect.map(commandOver),
      Effect.catchTag("AlertActionFailed", () => Effect.succeed(false))
    )
    yield* Effect.timeoutOption(
      Effect.gen(function*() {
        while (!(yield* over)) yield* Effect.sleep(healthCheckPollMs)
      }),
      healthCheckFollowedFor
    )
  })

/** The buttons of the alerts on the app's Home. */
export class AlertActions extends Context.Service<AlertActions, {
  /**
   * *Test again*: the *arr tests the providers its alert is about (on an indexer alert, each *arr
   * reached, Prowlarr first, stopping at the first still failing), then runs its health check when
   * only that clears the alert (Prowlarr's proxies, a check about no provider); not found when it's
   * over or doesn't offer it.
   */
  readonly testAgain: (id: string) => Effect.Effect<void, AlertActionError>
  /**
   * *Restart the VPN*: Gluetun stops its VPN, then starts it again, each once the one before is
   * done; not found when the alert is over or doesn't offer it. Refused: Gluetun's reason (a role
   * that doesn't allow the route answers 401).
   */
  readonly restartVpn: (id: string) => Effect.Effect<void, AlertActionError>
}>()("quai/AlertActions") {
  static readonly layer = Layer.effect(
    AlertActions,
    Effect.gen(function*() {
      const alerts = yield* Alerts
      const reads = yield* HomeReads
      const journal = yield* Journal
      const hub = yield* Hub
      /** The alert going on that offers this button; not found when it's over or doesn't. */
      const offering = (id: string, action: AlertAction) =>
        Effect.flatMap(
          alerts.going(id),
          (going) =>
            Option.isSome(going) && going.value.actions?.includes(action) === true
              ? Effect.succeed(going.value)
              : Effect.fail(new HttpApiError.NotFound())
        )
      return {
        restartVpn: (id) =>
          Effect.gen(function*() {
            yield* offering(id, "restartVpn")
            const refused = (message: string) =>
              new AlertActionFailed({ message: say({ en: `Gluetun: ${message}`, fr: `Gluetun\u00a0: ${message}` }) })
            const put = (status: "stopped" | "running") =>
              reads.write(vpnStatusCall(status), refused, { timeoutMs: vpnRestartTimeoutMs })
            yield* journal.outcome(
              {
                level: "info",
                source: "gluetun",
                kind: "alert.restartVpn",
                text: say({ en: "Restarted the VPN", fr: "VPN redémarré" })
              },
              Effect.andThen(put("stopped"), put("running"))
            )
            // Its status is read again now: running, the alert is over.
            yield* hub.refresh("gluetun")
          }),
        testAgain: (id) =>
          Effect.gen(function*() {
            const alert = yield* offering(id, "testAgain")
            const calls = testAgainCalls(alert.scope, whatOf(alert), yield* reads.services)
            const checked = healthCheckedAfter(alert.scope, whatOf(alert))
            // Its providers' *arr, else the one whose health check says it again.
            const service = calls[0]?.service ?? checked
            if (service === undefined || !isArr(service)) return yield* Effect.fail(new HttpApiError.NotFound())
            // Several *arrs tested: the reason says which one still fails.
            const refused = (arr: string) => (message: string) =>
              new AlertActionFailed({
                message: calls.length > 1 && isArr(arr)
                  ? say({
                    en: `${journalSourceNames[arr]}: ${message}`,
                    fr: `${journalSourceNames[arr]}\u00a0: ${message}`
                  })
                  : message
              })
            yield* journal.outcome(
              {
                level: "info",
                source: service,
                kind: "alert.testAgain",
                text: say({ en: `Tested again: ${alert.title}`, fr: `Testé de nouveau\u00a0: ${alert.title}` })
              },
              Effect.gen(function*() {
                yield* Effect.forEach(calls, (call) => reads.write(call, refused(call.service)), { discard: true })
                if (checked !== undefined) yield* checkHealth(reads, checked, refused(checked))
              })
            )
            // The health of each *arr tested is read again now: a provider that passed is no longer failing.
            yield* hub.refresh(service, ...calls.map((call) => call.service))
          })
      }
    })
  )
}
