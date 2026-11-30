import type { Flow } from "@quai/api"
import { activityKey, type EngineState } from "./Engine.ts"
import { ownerOf, ownId, runningFlow } from "./Owned.ts"

/**
 * What a newly paired iPhone's flows take over from those already running: for each of its flows,
 * the running activities of a flow with the same own id (another iPhone's copy, the built-in flow
 * run before any iPhone was paired, or the home's from before), at the same step when its flow has
 * it. A title already downloading shows in its app at once. Nothing is pushed: the iPhone never
 * started that Live Activity, so it shows on the Lock Screen from the next title on, as an iPhone
 * paired mid-download always did.
 */
export const withNewcomers = (
  state: EngineState,
  flows: ReadonlyArray<Flow>,
  newcomers: ReadonlySet<string>
): EngineState => {
  if (newcomers.size === 0) return state
  const activities = new Map(state.activities)
  const theirs = flows.filter((flow) => newcomers.has(ownerOf(flow.id)?.deviceId ?? ""))
  for (const running of state.activities.values()) {
    const source = running.endedAt === null ? runningFlow(flows, running.flowId) : undefined
    const step = source?.steps[running.stepIndex]
    if (source === undefined || step === undefined) continue
    for (const flow of theirs.filter((candidate) => ownId(candidate) === ownId(source) && candidate.enabled)) {
      const stepIndex = flow.steps.findIndex((candidate) => candidate.id === step.id)
      const key = activityKey(flow.id, running.subjectKey)
      if (stepIndex < 0 || activities.has(key)) continue
      activities.set(key, { ...running, key, flowId: flow.id, stepIndex })
    }
  }
  return { activities }
}
