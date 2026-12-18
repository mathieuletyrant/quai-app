import type { AlertState } from "../alerts/Alerts.ts"

/**
 * A condition that lasts since the first reading that said it (a download client not connectable,
 * the VPN down), as the alerts read one: going since the first answer of the streak that wasn't
 * fine (said at each answer and each tick, so the home's minutes are reached as time passes), over
 * on the first answer that is fine, and on the first answer at all, which ends one left from before
 * a restart. An answer that says nothing (`undefined`) changes nothing. The service no longer
 * answering ends the streak without a notification, in two steps (marked silent, then over at the
 * next tick): Service down tells it, not both.
 */
export const makeLastingState = <Said>(words: {
  /** What was read is fine: the condition is over. */
  readonly fine: (said: Said) => boolean
  /** The condition going since `since`, as last said; `silenced`: ending next without a notification. */
  readonly going: (since: number, said: Said, silenced: boolean) => AlertState
  readonly over: AlertState
}) => {
  let streak: { readonly since: number; readonly said: Said } | undefined
  let ending = false
  return {
    observe: (said: Said | undefined, now: number): ReadonlyArray<AlertState> => {
      if (said === undefined) return []
      ending = false
      if (words.fine(said)) {
        streak = undefined
        return [words.over]
      }
      streak = { since: streak?.since ?? now, said }
      return [words.going(streak.since, said, false)]
    },
    notAnswering: (): ReadonlyArray<AlertState> => {
      if (streak === undefined) return []
      const silenced = words.going(streak.since, streak.said, true)
      streak = undefined
      ending = true
      return [silenced]
    },
    going: (): ReadonlyArray<AlertState> => {
      if (ending) {
        ending = false
        return [words.over]
      }
      return streak === undefined ? [] : [words.going(streak.since, streak.said, false)]
    }
  }
}
