import { Context, Effect, Layer } from "effect"

/** How many planned deletions are remembered, more than Reclaimerr lists. */
const rememberedAtMost = 1000

/**
 * The space back Upcoming last worked out for each planned deletion (every 10 minutes, and each
 * time it is listed), by candidate id, in memory. What
 * Gone says when the deletion is carried out and the stack, read right then, can't say it: a service
 * busy with the deletion itself doesn't answer, yet the space Upcoming was sure of still comes back.
 */
export class ShownSpaceBack extends Context.Service<ShownSpaceBack, {
  /** Upcoming's space back for its planned deletions: each replaces what was remembered for it. */
  readonly remember: (deletions: ReadonlyMap<number, number>) => Effect.Effect<void>
  /** The space back last worked out for the candidate; undefined when Upcoming never was sure of one. */
  readonly of: (candidateId: number) => Effect.Effect<number | undefined>
}>()("quai/ShownSpaceBack") {
  static readonly layer = Layer.sync(ShownSpaceBack, () => {
    const shown = new Map<number, number>()
    return {
      remember: (deletions) =>
        Effect.sync(() => {
          for (const [candidateId, bytes] of deletions) {
            if (bytes <= 0) continue
            // Remembered again at the end, so the oldest are the first let go.
            shown.delete(candidateId)
            shown.set(candidateId, bytes)
          }
          for (const candidateId of [...shown.keys()].slice(0, Math.max(0, shown.size - rememberedAtMost))) {
            shown.delete(candidateId)
          }
        }),
      of: (candidateId) => Effect.sync(() => shown.get(candidateId))
    }
  })
}
