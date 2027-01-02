import {
  builtInFlows,
  type DeviceId,
  type Flow,
  Flow as FlowSchema,
  flowProblem,
  type FollowedViewers,
  type HomeOffline,
  inEveryLanguage,
  inLanguage,
  InvalidFlow,
  say
} from "@quai/api"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, isStoreKey, toOffline } from "../home/HomeLink.ts"
import { ownedFlowId } from "./Owned.ts"

const decode = Schema.decodeUnknownOption(FlowSchema)

// Temporary (docs/temporary-code.md): a recent iPhone can choose Imported on the very step the old app shipped that way.
// Keep the choice in the home document alone, so the migration can tell the two apart.
const choseImported = Schema.is(Schema.Struct({ choseImported: Schema.Literal(true) }))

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
 * An iPhone's download flow from before Downloaded (GLOSSARY) was an event: its copy of the step
 * shipped as Importing, on Imported, is read on Downloaded, as it ships now. Only where the copy
 * kept what was shipped (the step's id, label and event, no step on Downloaded) and another step
 * follows: last, it ends the activity once imported, which the iPhone may have chosen.
 */
export const onDownloaded = (flow: Flow): Flow => {
  const index = flow.steps.findIndex((step) =>
    // An app from before reads and saves English alone.
    step.id === "importing" && inLanguage(step.label, "en") === "Importing" && step.on === "media.imported"
  )
  const isShippedCopy = flow.id === "download" && index >= 0 && index < flow.steps.length - 1 &&
    !flow.steps.some((step) => step.on === "media.downloaded")
  return isShippedCopy
    ? { ...flow, steps: flow.steps.map((step, at) => at === index ? { ...step, on: "media.downloaded" } : step) }
    : flow
}

/**
 * A flow kept from when today's releases were one (its subject was *day*): they are a notification
 * now, and no flow follows a day. Temporary (docs/temporary-code.md).
 */
const followsDay = Schema.is(Schema.Struct({ subject: Schema.Literal("day") }))

/** A key under `flows/` and what it holds: one iPhone's flow, or a flow of the home from before (one segment). */
const keyParts = (key: string): { readonly deviceId: string; readonly id: string } | null => {
  const [deviceId, id, ...otherSegments] = key.slice(flowsPrefix.length).split("/")
  return deviceId === undefined || id === undefined || otherSegments.length > 0 ? null : { deviceId, id }
}

/**
 * Temporary (docs/temporary-code.md): a playback flow whose filter names no viewers follows those
 * an app from before chose for its whole iPhone (`DevicePreferences.viewers`), until it is saved
 * with its own.
 */
export const followingChosenViewers = (flow: Flow, chosenViewers: FollowedViewers | undefined): Flow =>
  flow.subject !== "playback" || flow.filter.viewers !== undefined || chosenViewers === undefined
    ? flow
    : { ...flow, filter: { ...flow.filter, viewers: chosenViewers } }

/**
 * Every iPhone's flows, kept as home documents (GLOSSARY: Flow). A paired iPhone starts with its
 * own copies of the built-in flows; it edits, deletes and resets its own, and only its own. The
 * engine runs them all together, each by its owned id (`ownedFlowId`), so an activity is one
 * iPhone's.
 */
export class FlowStore extends Context.Service<FlowStore, {
  /**
   * Every paired iPhone's flows, by owned id: what the engine runs and Quai Home watches for.
   */
  readonly all: Effect.Effect<ReadonlyArray<Flow>, HomeOffline>
  /** One iPhone's flows, by their own ids. */
  readonly of: (deviceId: DeviceId) => Effect.Effect<ReadonlyArray<Flow>, HomeOffline>
  readonly save: (
    deviceId: DeviceId,
    flow: Flow,
    readsDownloaded?: boolean
  ) => Effect.Effect<Flow, InvalidFlow | HomeOffline>
  /** False when the iPhone has no such flow. */
  readonly remove: (deviceId: DeviceId, id: string) => Effect.Effect<boolean, HomeOffline>
  /** A built-in flow back as shipped, also one the iPhone deleted; `None` for any other id. */
  readonly reset: (deviceId: DeviceId, id: string) => Effect.Effect<Option.Option<Flow>, HomeOffline>
  /**
   * Temporary (docs/temporary-code.md): the viewers an app from before chose for the whole iPhone
   * become its playback flows' own, where a flow names none, and are no longer its preferences'.
   * For an iPhone whose app now chooses them flow by flow.
   */
  readonly ownViewers: (deviceId: DeviceId) => Effect.Effect<void, HomeOffline>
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
       * flows from before flows were per iPhone (`flows/<flowId>`) and the flows of a day: they
       * aren't carried over.
       */
      const preparedIphones = Effect.gen(function*() {
        const docs = yield* Effect.mapError(store.list(flowsPrefix), toOffline)
        for (const doc of docs) if (keyParts(doc.key) === null || followsDay(doc.value)) yield* remove(doc.key)
        const seededDeviceIds = new Set(
          (yield* Effect.mapError(store.list("flows-seeded/"), toOffline)).map((doc) =>
            doc.key.slice("flows-seeded/".length)
          )
        )
        const pairedDeviceIds = (yield* devices.list).map((device) => device.id)
        for (const deviceId of pairedDeviceIds.filter((id) => !seededDeviceIds.has(id))) {
          for (const shipped of builtInFlows) yield* put(flowKey(deviceId, shipped.id), shipped)
          yield* put(seededKey(deviceId), { tookOver: false })
        }
        return { paired: new Set<string>(pairedDeviceIds) }
      })

      /** Each paired iPhone's flows, keyed by iPhone; a removed iPhone's are left out. */
      const byIphone = (pairedDeviceIds: ReadonlySet<string>) =>
        Effect.gen(function*() {
          const flows = new Map<string, Array<Flow>>()
          for (const doc of yield* Effect.mapError(store.list(flowsPrefix), toOffline)) {
            const parts = keyParts(doc.key)
            const flow = decode(doc.value)
            if (parts === null || !pairedDeviceIds.has(parts.deviceId) || Option.isNone(flow)) continue
            const saved = { ...flow.value, id: parts.id }
            flows.set(parts.deviceId, [
              ...(flows.get(parts.deviceId) ?? []),
              inEveryLanguage(choseImported(doc.value) ? saved : onDownloaded(saved))
            ])
          }
          return flows
        })

      /** Built-in flows first, in their shipped order, then the iPhone's own, by name. */
      const inShippedOrder = (flows: ReadonlyArray<Flow>) => {
        const rank = (flow: Flow) => {
          const index = builtInFlows.findIndex((shipped) => shipped.id === flow.id)
          return index < 0 ? builtInFlows.length : index
        }
        return [...flows].sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name))
      }

      const of = (deviceId: DeviceId) =>
        Effect.flatMap(
          preparedIphones,
          ({ paired }) => Effect.map(byIphone(paired), (flows) => inShippedOrder(flows.get(deviceId) ?? []))
        )

      return {
        // No iPhone paired yet: the built-in flows run for none (the journal and the Library still
        // follow the titles), as the alerts are watched with no iPhone. The first iPhone takes over.
        all: Effect.gen(function*() {
          const { paired } = yield* preparedIphones
          if (paired.size === 0) return builtInFlows
          const viewers = yield* devices.viewers
          return [...(yield* byIphone(paired))].flatMap(([deviceId, iphoneFlows]) => {
            const chosenViewers = viewers.get(deviceId)
            return inShippedOrder(iphoneFlows).map((flow): Flow => ({
              ...followingChosenViewers(flow, chosenViewers),
              id: ownedFlowId(deviceId, flow.id)
            }))
          })
        }),
        of,
        save: (deviceId, input, readsDownloaded = true) =>
          Effect.gen(function*() {
            const flow: Flow = { ...input, builtIn: isBuiltIn(input.id) }
            if (!isStoreKey(flowKey(deviceId, flow.id))) {
              return yield* Effect.fail(
                new InvalidFlow({
                  message: say("flowStore.invalidId")
                })
              )
            }
            const problem = flowProblem(flow)
            if (problem !== null) return yield* Effect.fail(new InvalidFlow({ message: problem }))
            yield* preparedIphones
            const key = flowKey(deviceId, flow.id)
            const keep = onDownloaded(flow) !== flow &&
              (readsDownloaded || Option.exists(yield* Effect.mapError(store.get(key), toOffline), choseImported))
            yield* put(key, keep ? { ...flow, choseImported: true } : flow)
            return flow
          }),
        remove: (deviceId, id) =>
          Effect.gen(function*() {
            if (!isStoreKey(flowKey(deviceId, id))) return false
            yield* preparedIphones
            const storedFlow = yield* Effect.mapError(store.get(flowKey(deviceId, id)), toOffline)
            if (Option.isNone(storedFlow)) return false
            yield* remove(flowKey(deviceId, id))
            return true
          }),
        reset: (deviceId, id) =>
          Effect.gen(function*() {
            const shipped = builtInFlows.find((builtIn) => builtIn.id === id)
            if (shipped === undefined) return Option.none()
            yield* preparedIphones
            yield* put(flowKey(deviceId, id), shipped)
            return Option.some(shipped)
          }),
        ownViewers: (deviceId) =>
          Effect.gen(function*() {
            const { viewers: chosenViewers, ...preferences } = yield* devices.preferences(deviceId)
            if (chosenViewers === undefined) return
            for (const flow of yield* of(deviceId)) {
              const flowWithViewers = followingChosenViewers(flow, chosenViewers)
              if (flowWithViewers !== flow) yield* put(flowKey(deviceId, flow.id), flowWithViewers)
            }
            yield* devices.setPreferences(deviceId, preferences)
          }),
        forget: (deviceId) =>
          Effect.gen(function*() {
            for (const doc of yield* Effect.mapError(store.list(`${flowsPrefix}${deviceId}/`), toOffline)) {
              yield* remove(doc.key)
            }
            yield* remove(seededKey(deviceId))
          }),
        newcomers: Effect.gen(function*() {
          const { paired } = yield* preparedIphones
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
