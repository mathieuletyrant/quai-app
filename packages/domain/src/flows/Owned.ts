import { builtInFlows, type DeviceId, type Flow } from "@quai/api"

/**
 * A flow belongs to one iPhone (GLOSSARY: Flow). The engine runs every iPhone's flows together, so
 * the id it knows a flow by is its iPhone's and its own: `<deviceId>:<flowId>`. Its activities are
 * that iPhone's alone; two iPhones following one title each have their own.
 */
export const ownedFlowId = (deviceId: string, flowId: string) => `${deviceId}:${flowId}`

/** Whose flow an engine id is, and the flow's own id; null for one `ownedFlowId` didn't make. */
export const ownerOf = (ownedId: string): { readonly deviceId: DeviceId; readonly flowId: string } | null => {
  const colon = ownedId.indexOf(":")
  return colon <= 0 ? null : { deviceId: ownedId.slice(0, colon) as DeviceId, flowId: ownedId.slice(colon + 1) }
}

/**
 * Whether an activity run by this engine id is this iPhone's: its own flow's, or one of no
 * iPhone's (run before any was paired), which any iPhone may see and act on.
 */
export const isOwnedBy = (flowId: string, deviceId: string): boolean => {
  const owner = ownerOf(flowId)
  return owner === null || owner.deviceId === deviceId
}

/** A flow's id as its iPhone knows it: in its Live Activities, its notifications, the journal. */
export const ownId = (flow: Pick<Flow, "id">) => ownerOf(flow.id)?.flowId ?? flow.id

/**
 * The flow an engine id runs: one of the engine's, else, for an id of no iPhone's, the built-in
 * flow (run before any iPhone was paired, or the home's from before flows were each iPhone's).
 */
export const runningFlow = (flows: ReadonlyArray<Flow>, flowId: string): Flow | undefined =>
  flows.find((flow) => flow.id === flowId) ??
    (ownerOf(flowId) === null ? builtInFlows.find((flow) => flow.id === flowId) : undefined)

/** A flow as its iPhone knows it: its own id. */
export const asOwnFlow = (flow: Flow): Flow => ({ ...flow, id: ownId(flow) })
