/** The push requests each home made lately, per home and not per connection: a home that reconnects keeps its count. */
export const makePushLedger = (options: { readonly limit: number; readonly windowMs: number }) => {
  const askedAt = new Map<string, Array<number>>()
  const recent = (homeId: string, now: number) =>
    (askedAt.get(homeId) ?? []).filter((at) => now - at < options.windowMs)

  return {
    countOf: (homeId: string, now: number) => recent(homeId, now).length,
    /** A push it allows then counts. */
    mayPush: (homeId: string, now: number): boolean => {
      const kept = recent(homeId, now)
      if (kept.length >= options.limit) return false
      kept.push(now)
      askedAt.set(homeId, kept)
      return true
    },
    forgetQuiet: (now: number) => {
      for (const homeId of askedAt.keys()) if (recent(homeId, now).length === 0) askedAt.delete(homeId)
    },
    homeIds: (): ReadonlyArray<string> => [...askedAt.keys()]
  }
}
