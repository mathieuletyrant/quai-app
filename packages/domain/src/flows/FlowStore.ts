import {
  builtInFlows,
  type DeviceId,
  type Flow,
  Flow as FlowSchema,
  flowProblem,
  type HomeOffline,
  InvalidFlow
} from "@quai/api"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, isStoreKey, toOffline } from "../home/HomeLink.ts"
import { ownedFlowId } from "./Owned.ts"

const decode = Schema.decodeUnknownOption(FlowSchema)

const flowsPrefix = "flows/"

/** `flows/<deviceId>/<flowId>`: one of an iPhone's flows. */
export const flowKey = (deviceId: string, id: string) => `${flowsPrefix}${deviceId}/${id}`

/**
 * `flows-seeded/<deviceId>`: the iPhone got its copies of the built-in flows, once. After that, a
 * flow it deleted stays deleted: an iPhone that wants no flow has none. `tookOver` once its flows
 * took over the activities already running (`withNewcomers`).
 */
export const seededKey = (deviceId: string) => `flows-seeded/${deviceId}`

const Seeded = Schema.Struct({ tookOver: Schema.Boolean })
const decodeSeeded = Schema.decodeUnknownOption(Seeded)

const isBuiltIn = (id: string) => builtInFlows.some((shipped) => shipped.id === id)

/**
 * The labels a built-in flow's step was shipped with before, by flow and step event: an iPhone's
 * copy that still has one reads the label shipped now. Its own words on that step are kept.
 */
const labelsBefore: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = {
  // "Importing" showed from the import done on, while the media server was awaited.
  download: { "media.imported": ["Importing"] }
}

/** An iPhone's flow with the labels shipped now, where it kept those shipped before. */
export const relabelled = (flow: Flow): Flow => {
  const before = labelsBefore[flow.id]
  const shipped = builtInFlows.find((builtIn) => builtIn.id === flow.id)
  if (before === undefined || shipped === undefined) return flow
  return {
    ...flow,
    steps: flow.steps.map((step) => {
      const now = shipped.steps.find((candidate) => candidate.on === step.on)
      return now !== undefined && before[step.on]?.includes(step.label) === true ? { ...step, label: now.label } : step
    })
  }
}

/** A key under `flows/` and what it holds: one iPhone's flow, or a flow of the home from before (one segment). */
const keyParts = (key: string): { readonly deviceId: string; readonly id: string } | null => {
  const [deviceId, id, ...rest] = key.slice(flowsPrefix.length).split("/")
  return deviceId === undefined || id === undefined || rest.length > 0 ? null : { deviceId, id }
}

/**
 * Every iPhone's flows, kept as home documents (GLOSSARY: Flow). A paired iPhone starts with its
 * own copies of the built-in flows; it edits, deletes and resets its own, and only its own. The
 * engine runs them all together, each by its owned id (`ownedFlowId`), so an activity is one
 * iPhone's.
 */
export class FlowStore extends Context.Service<FlowStore, {
  /** Every paired iPhone's flows, by owned id: what the engine runs and Quai Home watches for. */
  readonly all: Effect.Effect<ReadonlyArray<Flow>, HomeOffline>
  /** One iPhone's flows, by their own ids. */
  readonly of: (deviceId: DeviceId) => Effect.Effect<ReadonlyArray<Flow>, HomeOffline>
  readonly save: (deviceId: DeviceId, flow: Flow) => Effect.Effect<Flow, InvalidFlow | HomeOffline>
  /** False when the iPhone has no such flow. */
  readonly remove: (deviceId: DeviceId, id: string) => Effect.Effect<boolean, HomeOffline>
  /** A built-in flow back as shipped, also one the iPhone deleted; `None` for any other id. */
  readonly reset: (deviceId: DeviceId, id: string) => Effect.Effect<Option.Option<Flow>, HomeOffline>
  /** An iPhone removed: its flows go with it. */
  readonly forget: (deviceId: DeviceId) => Effect.Effect<void, HomeOffline>
  /** The iPhones just given their flows, whose flows haven't taken over the running activities yet. */
  readonly newcomers: Effect.Effect<ReadonlySet<string>, HomeOffline>
  /** Their flows took over the running activities: no newcomers anymore. */
  readonly tookOver: (deviceIds: ReadonlySet<string>) => Effect.Effect<void, HomeOffline>
}>()("quai/FlowStore") {
  static readonly layer = Layer.effect(
    FlowStore,
    Effect.gen(function*() {
      const store = yield* HomeDocuments
      const devices = yield* Devices
      const put = (key: string, value: unknown) => Effect.mapError(store.put(key, value), toOffline)
      const remove = (key: string) => Effect.mapError(store.delete(key), toOffline)

      /**
       * Gives each paired iPhone its built-in flows the first time it is seen, and drops the home's
       * flows from before flows were per iPhone (`flows/<flowId>`): they aren't carried over.
       */
      const prepared = Effect.gen(function*() {
        const docs = yield* Effect.mapError(store.list(flowsPrefix), toOffline)
        for (const doc of docs) if (keyParts(doc.key) === null) yield* remove(doc.key)
        const seeded = new Set(
          (yield* Effect.mapError(store.list("flows-seeded/"), toOffline)).map((doc) =>
            doc.key.slice("flows-seeded/".length)
          )
        )
        const paired = (yield* devices.list).map((device) => device.id)
        for (const deviceId of paired.filter((id) => !seeded.has(id))) {
          for (const shipped of builtInFlows) yield* put(flowKey(deviceId, shipped.id), shipped)
          yield* put(seededKey(deviceId), { tookOver: false })
        }
        return { paired: new Set<string>(paired) }
      })

      /** Each paired iPhone's flows, keyed by iPhone; a removed iPhone's are left out. */
      const byIphone = (paired: ReadonlySet<string>) =>
        Effect.gen(function*() {
          const flows = new Map<string, Array<Flow>>()
          for (const doc of yield* Effect.mapError(store.list(flowsPrefix), toOffline)) {
            const parts = keyParts(doc.key)
            const flow = decode(doc.value)
            if (parts === null || !paired.has(parts.deviceId) || Option.isNone(flow)) continue
            flows.set(parts.deviceId, [
              ...(flows.get(parts.deviceId) ?? []),
              relabelled({ ...flow.value, id: parts.id })
            ])
          }
          return flows
        })

      /** Built-in flows first, in their shipped order, then the iPhone's own, by name. */
      const ordered = (flows: ReadonlyArray<Flow>) => {
        const rank = (flow: Flow) => {
          const index = builtInFlows.findIndex((shipped) => shipped.id === flow.id)
          return index < 0 ? builtInFlows.length : index
        }
        return [...flows].sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name))
      }

      const of = (deviceId: DeviceId) =>
        Effect.flatMap(
          prepared,
          ({ paired }) => Effect.map(byIphone(paired), (flows) => ordered(flows.get(deviceId) ?? []))
        )

      return {
        // No iPhone paired yet: the built-in flows run for none (the journal and the Library still
        // follow the titles), as the alerts are watched with no iPhone. The first iPhone takes over.
        all: Effect.gen(function*() {
          const { paired } = yield* prepared
          if (paired.size === 0) return builtInFlows
          return [...(yield* byIphone(paired))].flatMap(([deviceId, own]) =>
            ordered(own).map((flow) => ({ ...flow, id: ownedFlowId(deviceId, flow.id) }))
          )
        }),
        of,
        save: (deviceId, input) =>
          Effect.gen(function*() {
            const flow: Flow = { ...input, builtIn: isBuiltIn(input.id) }
            if (!isStoreKey(flowKey(deviceId, flow.id))) {
              return yield* Effect.fail(
                new InvalidFlow({ message: "A flow id is lowercase letters, digits, dots, dashes or underscores." })
              )
            }
            const problem = flowProblem(flow)
            if (problem !== null) return yield* Effect.fail(new InvalidFlow({ message: problem }))
            yield* prepared
            yield* put(flowKey(deviceId, flow.id), flow)
            return flow
          }),
        remove: (deviceId, id) =>
          Effect.gen(function*() {
            if (!isStoreKey(flowKey(deviceId, id))) return false
            yield* prepared
            const existing = yield* Effect.mapError(store.get(flowKey(deviceId, id)), toOffline)
            if (Option.isNone(existing)) return false
            yield* remove(flowKey(deviceId, id))
            return true
          }),
        reset: (deviceId, id) =>
          Effect.gen(function*() {
            const shipped = builtInFlows.find((builtIn) => builtIn.id === id)
            if (shipped === undefined) return Option.none()
            yield* prepared
            yield* put(flowKey(deviceId, id), shipped)
            return Option.some(shipped)
          }),
        forget: (deviceId) =>
          Effect.gen(function*() {
            for (const doc of yield* Effect.mapError(store.list(`${flowsPrefix}${deviceId}/`), toOffline)) {
              yield* remove(doc.key)
            }
            yield* remove(seededKey(deviceId))
          }),
        newcomers: Effect.gen(function*() {
          const { paired } = yield* prepared
          const newcomers = new Set<string>()
          for (const doc of yield* Effect.mapError(store.list("flows-seeded/"), toOffline)) {
            const deviceId = doc.key.slice("flows-seeded/".length)
            const seeded = decodeSeeded(doc.value)
            if (paired.has(deviceId) && Option.isSome(seeded) && !seeded.value.tookOver) newcomers.add(deviceId)
          }
          return newcomers
        }),
        tookOver: (deviceIds) =>
          Effect.forEach(deviceIds, (deviceId) => put(seededKey(deviceId), { tookOver: true }), { discard: true })
      }
    })
  )
}
