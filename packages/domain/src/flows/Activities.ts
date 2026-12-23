import { Clock, Context, Effect, Layer, Option, Semaphore } from "effect"
import { HomeDocuments } from "../home/HomeLink.ts"
import type { Activity, EngineState, Push, Result } from "./Engine.ts"
import { emptyState, onDeleted, onEvent, onRemoved, onTick } from "./Engine.ts"
import type { FlowEvent } from "./Events.ts"
import { FlowStore } from "./FlowStore.ts"
import { withNewcomers } from "./Newcomers.ts"

/** `state/activities`: the running activities, an array of the engine's `Activity`. */
export const activitiesKey = "state/activities"

const fromStored = (value: unknown): EngineState => {
  if (!Array.isArray(value)) return emptyState
  const activities = new Map<string, Activity>()
  for (const item of value as ReadonlyArray<Activity>) {
    if (typeof item?.key === "string" && typeof item?.flowId === "string" && typeof item?.stepIndex === "number") {
      activities.set(item.key, item)
    }
  }
  return { activities }
}

/** Several events as one change: each one on what the one before left, their pushes in order. */
const onEvents = (
  state: EngineState,
  flows: Parameters<typeof onEvent>[1],
  events: ReadonlyArray<FlowEvent>,
  now: number
): Result =>
  events.reduce<Result>((before, event) => {
    const { pushes, state: after } = onEvent(before.state, flows, event, now)
    return { state: after, pushes: [...before.pushes, ...pushes] }
  }, { state, pushes: [] })

/** Keeps each playback's last reading as one to hear again, and drops those that stopped. */
const noteReadings = (
  readings: Map<string, { readonly event: FlowEvent; readonly at: number }>,
  events: ReadonlyArray<FlowEvent>,
  at: number
) => {
  for (const event of events) {
    if (event.subject?.kind !== "playback") continue
    if (event.type === "playback.stopped") readings.delete(event.subject.key)
    else readings.set(event.subject.key, { event: { ...event, type: "playback.progress" }, at })
  }
}

type Send = (pushes: ReadonlyArray<Push>) => Effect.Effect<void>

const keep: Send = () => Effect.void

/**
 * The engine's live state, with time from `Clock` (so tests drive it with `TestClock`) and the
 * flows from the store. It is a home document: read from the home's documents, written back after
 * every change. While no home is connected there is nothing to run: no activity, no push.
 */
export class Activities extends Context.Service<Activities, {
  /**
   * What one event does, or all those of one snapshot, in order: one change, so written once however
   * many downloads moved. `send` runs before the next change can be computed, so pushes leave in
   * the order the engine made them, whichever fiber made them (the Hub's events and its heartbeat).
   */
  readonly handle: (events: FlowEvent | ReadonlyArray<FlowEvent>, send?: Send) => Effect.Effect<ReadonlyArray<Push>>
  /**
   * Every playback's last reading, heard again: an iPhone that just changed the viewers it follows
   * gets theirs, and loses the others', without waiting for the server's next reading.
   */
  readonly playbacksAgain: (send?: Send) => Effect.Effect<ReadonlyArray<Push>>
  readonly tick: (send?: Send) => Effect.Effect<ReadonlyArray<Push>>
  /** The title of this key (`movieKey`, `seriesKey`) was deleted: its activities end and are forgotten. */
  readonly deleted: (titleKey: string, send?: Send) => Effect.Effect<ReadonlyArray<Push>>
  /** The activity of this key was removed by its iPhone (GLOSSARY: Remove): it ends and is forgotten. */
  readonly removed: (key: string, send?: Send) => Effect.Effect<ReadonlyArray<Push>>
  readonly snapshot: Effect.Effect<EngineState>
}>()("quai/Activities") {
  static readonly layer = Layer.effect(
    Activities,
    Effect.gen(function*() {
      const store = yield* HomeDocuments
      const flowStore = yield* FlowStore
      const lock = yield* Semaphore.make(1)
      // In memory only: after a restart, the next reading says what plays.
      const readings = new Map<string, { readonly event: FlowEvent; readonly at: number }>()
      const load = Effect.map(store.get(activitiesKey), (stored) => fromStored(Option.getOrUndefined(stored)))
      // No playback flow on: the media servers are no longer read, so a playback may stop unseen.
      const forgetUnwatched = (flows: Parameters<typeof onTick>[1]) => {
        if (!flows.some((flow) => flow.enabled && flow.subject === "playback")) readings.clear()
      }
      const run = (
        transition: (state: EngineState, flows: Parameters<typeof onTick>[1], now: number) => Result,
        send: Send
      ) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const flows = yield* flowStore.all
          // A newly paired iPhone's flows take over what already runs, before anything forgets it.
          const newcomers = yield* flowStore.newcomers
          const stored = yield* load
          const before = withNewcomers(stored, flows, newcomers)
          const result = transition(before, flows, now)
          const after = [...result.state.activities.values()]
          if (result.state !== stored && JSON.stringify(after) !== JSON.stringify([...stored.activities.values()])) {
            yield* store.put(activitiesKey, after)
          }
          if (newcomers.size > 0) yield* flowStore.tookOver(newcomers)
          yield* send(result.pushes)
          return result.pushes
        })).pipe(
          Effect.catchTags({
            HomeError: (error) => Effect.as(Effect.logDebug(`activities not run: ${error.message}`), []),
            HomeOffline: (error) => Effect.as(Effect.logDebug(`activities not run: ${error.message}`), [])
          })
        )
      return {
        handle: (events, send = keep) =>
          run((state, flows, now) => {
            forgetUnwatched(flows)
            noteReadings(readings, [events].flat(), now)
            return onEvents(state, flows, [events].flat(), now)
          }, send),
        playbacksAgain: (send = keep) =>
          run((state, flows, now) => {
            forgetUnwatched(flows)
            // However old: Quai Home sends a reading only when it changed, and a paused playback's doesn't.
            return onEvents(state, flows, [...readings.values()].map((reading) => reading.event), now)
          }, send),
        tick: (send = keep) =>
          run((state, flows, now) => {
            forgetUnwatched(flows)
            return onTick(state, flows, now)
          }, send),
        deleted: (titleKey, send = keep) => run((state, _flows, now) => onDeleted(state, titleKey, now), send),
        removed: (key, send = keep) => run((state, _flows, now) => onRemoved(state, key, now), send),
        snapshot: Effect.orElseSucceed(load, () => emptyState)
      }
    })
  )
}
