/**
 * The push requests each home made lately, in memory only: how the Cloud holds a home to its limit.
 * Counted per home, not per connection: a home that reconnects keeps its count. Lost on a restart.
 */
export const makePushLedger = (options: { readonly limit: number; readonly windowMs: number }) => {
  /** When each push request of the last `windowMs` was made, per home. */
  const askedAt = new Map<string, Array<number>>()
  const recent = (homeId: string, now: number) =>
    (askedAt.get(homeId) ?? []).filter((at) => now - at < options.windowMs)

  return {
    /** How many push requests this home made in the last `windowMs`. */
    countOf: (homeId: string, now: number) => recent(homeId, now).length,
    /** Whether this home may ask for one more push now, which then counts: at most `limit` in `windowMs`. */
    mayPush: (homeId: string, now: number): boolean => {
      const kept = recent(homeId, now)
      if (kept.length >= options.limit) return false
      kept.push(now)
      askedAt.set(homeId, kept)
      return true
    },
    /** Forgets the homes that asked for nothing in the last `windowMs`: a home gone leaves nothing behind. */
    forgetQuiet: (now: number) => {
      for (const homeId of askedAt.keys()) if (recent(homeId, now).length === 0) askedAt.delete(homeId)
    },
    /** The homes whose push requests are remembered. */
    homeIds: (): ReadonlyArray<string> => [...askedAt.keys()]
  }
}
