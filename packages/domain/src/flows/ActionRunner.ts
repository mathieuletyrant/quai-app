import {
  actionCatalog,
  actionSubject,
  type ActionType,
  type DeviceId,
  type HomeOffline,
  InvalidAction,
  say
} from "@quai/api"
import { Context, Effect, Layer } from "effect"
import { HttpApiError } from "effect/http-api"
import { Hub } from "../integrations/Hub.ts"
import { Integrations } from "../integrations/Integration.ts"
import { playbackServer } from "../integrations/mediaServer.ts"
import { sourceOf } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"
import { Activities } from "./Activities.ts"
import { FlowStore } from "./FlowStore.ts"
import { isOwnedBy, runningFlow } from "./Owned.ts"
import { TestRunner } from "./TestRunner.ts"

/**
 * Runs a button pressed on a Live Activity of the iPhone that pressed it (another iPhone's activity
 * is not found): checks the activity's current step offers it, hands
 * it to the service's integration, then has Quai Home read that service again so the new state
 * reaches the iPhone in a second. A button pressed on a flow's test is the test's (`TestRunner`).
 */
export class ActionRunner extends Context.Service<ActionRunner, {
  readonly run: (
    deviceId: DeviceId,
    key: string,
    action: ActionType
  ) => Effect.Effect<void, InvalidAction | HttpApiError.NotFound | HomeOffline>
}>()("quai/ActionRunner") {
  static readonly layer = Layer.effect(
    ActionRunner,
    Effect.gen(function*() {
      const activities = yield* Activities
      const flows = yield* FlowStore
      const integrations = yield* Integrations
      const hub = yield* Hub
      const journal = yield* Journal
      const tests = yield* TestRunner
      return {
        run: (deviceId, key, action) =>
          Effect.gen(function*() {
            // A flow's test has no service behind it: its own script answers the button.
            if (yield* tests.press(deviceId, key, action)) return
            const activity = (yield* activities.snapshot).activities.get(key)
            if (activity === undefined || activity.endedAt !== null || !isOwnedBy(activity.flowId, deviceId)) {
              return yield* Effect.fail(new HttpApiError.NotFound())
            }
            const flow = runningFlow(yield* flows.all, activity.flowId)
            if (!(flow?.steps[activity.stepIndex]?.actions ?? []).includes(action)) {
              return yield* Effect.fail(
                new InvalidAction({
                  message: say({
                    en: "This activity doesn't offer that button now.",
                    fr: "Cette activité ne propose pas ce bouton pour le moment."
                  })
                })
              )
            }
            const { label, service: named } = actionCatalog.find((entry) => entry.type === action)!
            // A playback's buttons go to the media server it plays on, whichever the catalog names.
            const service = actionSubject(action) === "playback" ? playbackServer(activity.subjectKey) : named
            const handler = integrations.find((integration) => integration.service === service)?.actions[action]
            if (handler === undefined) {
              return yield* Effect.fail(
                new InvalidAction({
                  message: say({ en: `${service} can't do that.`, fr: `${service} ne peut pas faire ça.` })
                })
              )
            }
            yield* journal.outcome({
              level: "info",
              source: sourceOf(service),
              kind: `action.${action}`,
              text: say({
                en: `${label} pressed on ${activity.title}`,
                fr: `Bouton ${label} pressé sur ${activity.title}`
              }),
              subject: activity.subjectKey,
              title: activity.title,
              flowId: activity.flowId
            }, handler(activity))
            yield* hub.refresh(service)
          })
      }
    })
  )
}
