import { Context, Effect, Layer } from "effect"
import type { SeenSeed } from "./SpaceBack.ts"

/** How many planned deletions are remembered, more than Reclaimerr lists. */
const rememberedAtMost = 1000

/** How many finished torrents are remembered, more than a home seeds. */
const seedsAtMost = 5000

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
  /**
   * The finished torrents as their clients just listed them, with Upcoming's space back for their
   * seed cleanups (by lowercase hash). One no longer listed is kept, as gone from its client: the
   * download cleaner's events don't say what a torrent weighed. Nothing back never replaces a space
   * Upcoming was sure of before.
   */
  readonly rememberSeeds: (
    torrents: ReadonlyArray<{ readonly hash: string; readonly size: number }>,
    frees: ReadonlyMap<string, number>
  ) => Effect.Effect<void>
  /** Every finished torrent remembered, by lowercase hash. */
  readonly seeds: Effect.Effect<ReadonlyMap<string, SeenSeed>>
}>()("quai/ShownSpaceBack") {
  static readonly layer = Layer.sync(ShownSpaceBack, () => {
    const shown = new Map<number, number>()
    const seeds = new Map<string, SeenSeed>()
    return {
      rememberSeeds: (torrents, frees) =>
        Effect.sync(() => {
          for (const [hash, seed] of seeds) if (seed.present) seeds.set(hash, { ...seed, present: false })
          for (const torrent of torrents) {
            const hash = torrent.hash.toLowerCase()
            const sure = frees.get(hash) ?? 0
            const known = sure > 0 ? sure : seeds.get(hash)?.frees
            // Remembered again at the end, so the longest gone are the first let go.
            seeds.delete(hash)
            seeds.set(hash, { size: torrent.size, frees: known, present: true })
          }
          for (const hash of [...seeds.keys()].slice(0, Math.max(0, seeds.size - seedsAtMost))) seeds.delete(hash)
        }),
      seeds: Effect.sync(() => new Map(seeds)),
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
