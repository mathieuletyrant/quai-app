import { Clock, Effect, Schedule, Semaphore } from "effect"
import { ReadSince } from "./HomeReads.ts"

/**
 * Why a worked-out list is worked out (GLOSSARY: worked-out list): a reader found none recent
 * enough (`served`), a pull, an action that changed what it holds (`change`), or, for a list
 * something comes from while nobody looks, its own pace (`check`).
 */
export type WorkingOut = "served" | "pull" | "change" | "check"

/** A working out kept, with when it began (epoch milliseconds). */
export interface Kept<A> {
  readonly value: A
  readonly startedAt: number
}

/** One worked-out list's working out, kept, and how readers, pulls and actions get it. */
export interface WorkedOutList<A, E, R> {
  /** Works it out, one at a time; whoever waited for another takes that one if it began after they asked. */
  readonly workOut: (why: WorkingOut) => Effect.Effect<A, E, R>
  /** Works it out at its own pace (`atItsOwnPace`): a failure is a debug line, the next one may do better. */
  readonly check: Effect.Effect<void, never, R>
  /** The last working out while it is recent enough; worked out again otherwise, or on a pull. */
  readonly latest: (asked?: { readonly pull?: boolean }) => Effect.Effect<Kept<A>, E, R>
  /**
   * An action that changes what the list holds: worked out again as soon as it's done, whatever came of
   * it, without the action waiting for it. The one kept predates the action: never served again, a reader
   * waits for the new one. When that one fails, the one kept is dropped.
   */
  readonly changing: <B, F, S>(effect: Effect.Effect<B, F, S>) => Effect.Effect<B, F, S | R>
}

/**
 * Keeps a worked-out list: `workOut` reads the services (`before`: the last working out, for
 * what a silent service keeps). A working out a reader takes is at most `everyMs` old, or began
 * after they asked: a pull or an action never gets one read before it. By itself it reads nothing
 * while nobody asks: only a list something comes from while nobody looks (a notification, what is
 * remembered at night) is also worked out `atItsOwnPace`. How long a reader waited is logged.
 */
export const workedOutList = <A, E, R>(options: {
  /** What it lists, for the log: "fixes". */
  readonly name: string
  /** How long a working out serves; by what it holds, for one a silent service cut short. */
  readonly everyMs: number | ((value: A) => number)
  /**
   * How much Quai has changed what it reads so far (`HomeReads.writtenSoFar`, of the services it
   * reads): a working out from before a change is never served again, and nothing is read until a
   * reader asks, who waits for the new one.
   */
  readonly changed?: Effect.Effect<number>
  readonly workOut: (why: WorkingOut, before: Kept<A> | undefined, startedAt: number) => Effect.Effect<A, E, R>
}): Effect.Effect<WorkedOutList<A, E, R>> =>
  Effect.map(Semaphore.make(1), (oneAtATime) => {
    /** The last working out, its number (how many had begun once it did) and how much had changed by then. */
    let kept: (Kept<A> & { readonly number: number; readonly changed: number }) | undefined
    let begun = 0
    /** The last working out begun before the last action: it, and those before it, are outdated. */
    let outdated = 0
    const changed = options.changed ?? Effect.succeed(0)
    const servesMs = (value: A) => typeof options.everyMs === "number" ? options.everyMs : options.everyMs(value)
    const isRecent = (last: NonNullable<typeof kept>, now: { readonly at: number; readonly changed: number }) =>
      last.number > outdated && last.changed === now.changed && now.at - last.startedAt < servesMs(last.value)

    const workOutKept = (why: WorkingOut) =>
      Effect.gen(function*() {
        const askedAfter = begun
        return yield* Semaphore.withPermit(oneAtATime)(Effect.gen(function*() {
          const startedAt = yield* Clock.currentTimeMillis
          const now = { at: startedAt, changed: yield* changed }
          if (kept !== undefined && (kept.number > askedAfter || (why === "served" && isRecent(kept, now)))) {
            return kept
          }
          begun += 1
          const number = begun
          const value = yield* options.workOut(why, kept, startedAt)
          kept = { value, startedAt, number, changed: now.changed }
          // What an iPhone waited for: the figure to judge a list's pace on, in Quai Home's log.
          if (why === "served" || why === "pull") {
            const tookMs = (yield* Clock.currentTimeMillis) - startedAt
            yield* Effect.logInfo(`${options.name} worked out for a reader in ${tookMs} ms`)
          }
          return kept
        }))
      })

    return {
      workOut: (why) => Effect.map(workOutKept(why), (last) => last.value),
      check: workOutKept("check").pipe(
        Effect.asVoid,
        Effect.catch((error) => Effect.logDebug(`${options.name} not worked out`, error))
      ),
      latest: (asked) =>
        Effect.gen(function*() {
          const now = { at: yield* Clock.currentTimeMillis, changed: yield* changed }
          if (asked?.pull !== true && kept !== undefined && isRecent(kept, now)) return kept
          return yield* workOutKept(asked?.pull === true ? "pull" : "served")
        }),
      changing: (effect) =>
        Effect.ensuring(
          effect,
          Effect.suspend(() => {
            outdated = begun
            return workOutKept("change").pipe(
              // Not the action's pull: what the action wrote is forgotten already, the rest is read as kept.
              Effect.provideService(ReadSince, null),
              Effect.tapError(() => Effect.sync(() => (kept = undefined))),
              Effect.ignore,
              Effect.forkDetach({ startImmediately: true })
            )
          })
        )
    }
  })

/**
 * Works a list out at once, then every `everyMs`, for as long as Quai Home runs, whether anyone
 * reads it or not: only for a list something comes from while nobody looks.
 */
export const atItsOwnPace = (name: string, everyMs: number, check: Effect.Effect<void>) =>
  check.pipe(
    Effect.catchCause((cause) => Effect.logError(`${name} not worked out`, cause)),
    Effect.repeat(Schedule.spaced(everyMs)),
    Effect.forkScoped
  )
