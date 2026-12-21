import {
  type HomeEvent,
  maxWatchSeconds,
  minWatchSeconds,
  type ReadAgain,
  type Watch
} from "@quai/domain/home/HomeLink.ts"
import { readCall, readTarget } from "@quai/domain/home/HomeReads.ts"
import { Context, Effect, FiberMap, Layer, type Scope } from "effect"
import { Calls } from "./Calls.ts"

/** What the watches tell the domain: a snapshot that changed, or why a watch can't be read. */
export type WatchEvent = Extract<HomeEvent, { readonly _tag: "Snapshot" | "WatchFailed" }>

type Send = (event: WatchEvent) => Effect.Effect<unknown>

export interface Watcher {
  /**
   * Replaces every watch: one new is read at once, one that stays keeps its pace, but for those to
   * read `again`. A watch whose period is out of range is answered `WatchFailed` and skipped.
   */
  readonly set: (watches: ReadonlyArray<Watch>, again?: ReadAgain) => Effect.Effect<void>
}

/**
 * Polls what Quai watches, on the LAN, and sends a snapshot only when it changed. The meaning
 * of a snapshot is its integration's business; this only compares status and body. Watches of the
 * same GET at the same pace are one poll (each title waiting for the media server watches its latest items):
 * a service is asked once, and each watch hears what changed for it.
 */
export class Watches extends Context.Service<Watches, {
  /** A watcher: its polls stop when the scope closes. */
  readonly make: (send: Send) => Effect.Effect<Watcher, never, Scope.Scope>
}>()("quai-home/Watches") {
  static readonly layer = Layer.effect(
    Watches,
    Effect.gen(function*() {
      const calls = yield* Calls
      return {
        make: (send) =>
          Effect.gen(function*() {
            const fibers = yield* FiberMap.make<string>()
            /** The watches of each poll going on, by its GET and pace. */
            const polls = new Map<string, ReadonlyArray<Watch>>()
            /** The last snapshot sent per watch id, with what it watched. */
            const sent = new Map<string, { readonly target: string; readonly status: number; readonly body: string }>()
            const targetOf = (watch: Watch) => `${watch.service} ${readTarget(watch)}`

            /**
             * A failed poll: each watch hears it once per failure streak, and the next success sends
             * it a snapshot even if unchanged.
             */
            const failedFor = (same: ReadonlyArray<Watch>, reason: string, streak: boolean) =>
              Effect.forEach(same, (watch) =>
                Effect.suspend(() => {
                  sent.delete(watch.id)
                  return streak ? Effect.void : send({ _tag: "WatchFailed", watchId: watch.id, reason })
                }), { discard: true })

            /** An answer: a snapshot for each watch it changed for. */
            const answeredFor = (same: ReadonlyArray<Watch>, status: number, body: string) =>
              Effect.forEach(same, (watch) =>
                Effect.suspend(() => {
                  const last = sent.get(watch.id)
                  if (last !== undefined && last.status === status && last.body === body) return Effect.void
                  sent.set(watch.id, { target: targetOf(watch), status, body })
                  return send({ _tag: "Snapshot", watchId: watch.id, status, body })
                }), { discard: true })

            /** One GET, polled for every watch of it at that pace: those `polls` has for it at each answer. */
            const poll = (key: string, first: Watch) =>
              Effect.gen(function*() {
                const call = readCall(first)
                let failing = false
                while (true) {
                  const result = yield* calls.run(call)
                  const same = polls.get(key) ?? []
                  if (result._tag === "Failed") yield* failedFor(same, result.reason, failing)
                  else yield* answeredFor(same, result.status, result.body)
                  failing = result._tag === "Failed"
                  yield* Effect.sleep(`${first.everySeconds} seconds`)
                }
              })

            /** The watches whose period is in range, by poll: the same GET at the same pace. */
            const pollsOf = (watches: ReadonlyArray<Watch>) =>
              Effect.gen(function*() {
                const wanted = new Map<string, Array<Watch>>()
                for (const watch of watches) {
                  if (!(watch.everySeconds >= minWatchSeconds && watch.everySeconds <= maxWatchSeconds)) {
                    yield* send({ _tag: "WatchFailed", watchId: watch.id, reason: "period out of range" })
                    continue
                  }
                  const key = `${targetOf(watch)} ${watch.everySeconds}`
                  wanted.set(key, [...(wanted.get(key) ?? []), watch])
                }
                return wanted
              })

            /** A poll goes on as it is, but for one asked again, or one a watch joins: it hears the answer at once. */
            const goesOn = (key: string, same: ReadonlyArray<Watch>, again: ReadAgain | undefined) => {
              const before = polls.get(key)
              if (before === undefined || again === "all" || again?.includes(same[0]!.service)) return false
              return same.every((watch) => before.some((known) => known.id === watch.id))
            }

            return {
              set: (watches, again) =>
                Effect.gen(function*() {
                  const kept = new Map(watches.map((watch) => [watch.id, targetOf(watch)]))
                  const wanted = yield* pollsOf(watches)
                  for (const key of [...polls.keys()]) {
                    if (wanted.has(key)) continue
                    polls.delete(key)
                    yield* FiberMap.remove(fibers, key)
                  }
                  for (const [id, last] of sent) if (kept.get(id) !== last.target) sent.delete(id)
                  for (const [key, same] of wanted) {
                    const leftAlone = goesOn(key, same, again)
                    polls.set(key, same)
                    if (!leftAlone) yield* FiberMap.run(fibers, key, poll(key, same[0]!))
                  }
                })
            }
          })
      }
    })
  )
}
