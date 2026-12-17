import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { HomeDocuments } from "../home/HomeLink.ts"
import type { SeenSeed, SharedFiles } from "./SpaceBack.ts"

/** How many planned deletions are remembered, more than Reclaimerr lists. */
const rememberedAtMost = 1000

/** How many finished torrents are remembered, more than a home seeds. */
const seedsAtMost = 5000

/** Where Quai Home keeps what is remembered, so a restart forgets nothing. */
export const shownSpaceBackKey = "space-back/shown"

const Kept = Schema.Struct({
  deletions: Schema.Array(Schema.Tuple([Schema.Number, Schema.Number])),
  held: Schema.optional(Schema.Array(Schema.Tuple([Schema.Number, Schema.Array(Schema.String)]))),
  seeds: Schema.Array(Schema.Tuple([
    Schema.String,
    Schema.Struct({
      size: Schema.Number,
      frees: Schema.optional(Schema.Number),
      present: Schema.Boolean,
      shares: Schema.optional(Schema.Array(Schema.String)),
      alone: Schema.optional(Schema.Boolean)
    })
  ]))
})
const decodeKept = Schema.decodeUnknownOption(Kept)

/** What the disk showed of each torrent: the torrents sharing its files, and whether they were theirs alone. */
const sharesOf = (copies: ReadonlyArray<SharedFiles> | undefined) => {
  const shares = new Map<string, Pick<SeenSeed, "shares" | "alone">>()
  for (const set of copies ?? []) {
    const hashes = set.hashes.map((hash) => hash.toLowerCase())
    for (const hash of hashes) shares.set(hash, { shares: hashes, alone: !set.elsewhere })
  }
  return shares
}

/**
 * The space back Upcoming last worked out for each planned deletion (every 10 minutes, and each
 * time it is listed), by candidate id, and the finished torrents as last listed. What Gone says
 * when the stack carries something out and, read right then, can't say it: a service busy with the
 * deletion itself doesn't answer, a torrent cleaned is no longer listed, yet the space Upcoming was
 * sure of still comes back. Kept in Quai Home's documents: read once, written when it changes.
 */
export class ShownSpaceBack extends Context.Service<ShownSpaceBack, {
  /**
   * Upcoming's space back for its planned deletions, and the torrents (lowercase hashes) holding
   * the files of those that give none: each replaces what was remembered for it. A deletion that
   * gives space back has no torrent left to hold its files, and one whose files a torrent holds
   * no longer gives back what it did; one Upcoming is merely unsure of keeps what was remembered.
   */
  readonly remember: (
    deletions: ReadonlyMap<number, number>,
    held?: ReadonlyMap<number, ReadonlyArray<string>>
  ) => Effect.Effect<void>
  /** The space back last worked out for the candidate; undefined when Upcoming never was sure of one. */
  readonly of: (candidateId: number) => Effect.Effect<number | undefined>
  /** The torrents Upcoming last said hold the candidate's files; none when it never said so. */
  readonly heldBy: (candidateId: number) => Effect.Effect<ReadonlyArray<string>>
  /**
   * The finished torrents as their clients just listed them, with Upcoming's space back for their
   * seed cleanups (by lowercase hash) and the torrents sharing files as the disk shows them now
   * (never those of a look before: a copy may have gone since). One no longer listed is kept, as
   * gone from its client: the download cleaner's events don't say what a torrent weighed. Nothing
   * back never replaces a space Upcoming was sure of before, unless it is `disproved` (by lowercase
   * hash): worked out for a title the torrent turned out not to be of.
   */
  readonly rememberSeeds: (
    torrents: ReadonlyArray<{ readonly hash: string; readonly size: number }>,
    frees: ReadonlyMap<string, number>,
    copies?: ReadonlyArray<SharedFiles>,
    disproved?: ReadonlySet<string>
  ) => Effect.Effect<void>
  /** Every finished torrent remembered, by lowercase hash. */
  readonly seeds: Effect.Effect<ReadonlyMap<string, SeenSeed>>
}>()("quai/ShownSpaceBack") {
  static readonly layer = Layer.effect(
    ShownSpaceBack,
    Effect.gen(function*() {
      const documents = yield* HomeDocuments
      const lock = yield* Semaphore.make(1)
      const shown = new Map<number, number>()
      const holders = new Map<number, ReadonlyArray<string>>()
      const seeds = new Map<string, SeenSeed>()
      let loaded = false
      let written = ""

      /** What Quai Home kept, read once it answers: under what was remembered meanwhile. */
      const load = Effect.gen(function*() {
        if (loaded) return
        const doc = yield* Effect.option(documents.get(shownSpaceBackKey))
        if (Option.isNone(doc)) return
        loaded = true
        const kept = Option.getOrUndefined(Option.flatMap(doc.value, decodeKept))
        if (kept === undefined) return
        const now = { shown: [...shown], holders: [...holders], seeds: [...seeds] }
        shown.clear()
        holders.clear()
        seeds.clear()
        for (const [candidateId, bytes] of [...kept.deletions, ...now.shown]) shown.set(candidateId, bytes)
        for (const [candidateId, hashes] of [...(kept.held ?? []), ...now.holders]) holders.set(candidateId, hashes)
        for (const [hash, { alone, frees, present, shares, size }] of kept.seeds) {
          seeds.set(hash, {
            size,
            frees,
            present,
            ...(shares === undefined ? {} : { shares }),
            ...(alone === undefined ? {} : { alone })
          })
        }
        for (const [hash, seed] of now.seeds) seeds.set(hash, seed)
      })

      /** Written when it changed, and only once what was kept has been read: never over it. */
      const save = Effect.gen(function*() {
        if (!loaded) return
        const kept = { deletions: [...shown], held: [...holders], seeds: [...seeds] }
        const text = JSON.stringify(kept)
        if (text === written) return
        const put = yield* Effect.option(documents.put(shownSpaceBackKey, kept))
        if (Option.isSome(put)) written = text
      })

      const changing = (change: () => void) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          yield* load
          change()
          yield* save
        }))
      const reading = <A>(read: () => A) => Semaphore.withPermits(lock, 1)(Effect.andThen(load, Effect.sync(read)))

      return {
        rememberSeeds: (torrents, frees, copies, disproved) =>
          changing(() => {
            const shared = sharesOf(copies)
            for (const [hash, seed] of seeds) if (seed.present) seeds.set(hash, { ...seed, present: false })
            for (const torrent of torrents) {
              const hash = torrent.hash.toLowerCase()
              const sure = frees.get(hash) ?? 0
              const known = sure > 0 ? sure : disproved?.has(hash) ? undefined : seeds.get(hash)?.frees
              // Remembered again at the end, so the longest gone are the first let go.
              seeds.delete(hash)
              seeds.set(hash, { size: torrent.size, frees: known, present: true, ...shared.get(hash) })
            }
            for (const hash of [...seeds.keys()].slice(0, Math.max(0, seeds.size - seedsAtMost))) seeds.delete(hash)
          }),
        seeds: reading(() => new Map(seeds)),
        remember: (deletions, held) =>
          changing(() => {
            for (const [candidateId, bytes] of deletions) {
              if (bytes <= 0) continue
              // Remembered again at the end, so the oldest are the first let go.
              shown.delete(candidateId)
              shown.set(candidateId, bytes)
              holders.delete(candidateId)
            }
            for (const [candidateId, hashes] of held ?? []) {
              holders.delete(candidateId)
              if (hashes.length === 0 || (deletions.get(candidateId) ?? 0) > 0) continue
              holders.set(candidateId, hashes)
              // Upcoming says who holds its files: the space it once gave back by itself is no longer so.
              shown.delete(candidateId)
            }
            for (const kept of [shown, holders]) {
              for (const candidateId of [...kept.keys()].slice(0, Math.max(0, kept.size - rememberedAtMost))) {
                kept.delete(candidateId)
              }
            }
          }),
        of: (candidateId) => reading(() => shown.get(candidateId)),
        heldBy: (candidateId) => reading(() => holders.get(candidateId) ?? [])
      }
    })
  )
}
