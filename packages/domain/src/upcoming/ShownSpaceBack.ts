import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import * as FixId from "../fixes/FixId.ts"
import { HomeDocuments } from "../home/HomeLink.ts"
import type { SeenSeed, SharedFiles } from "./SpaceBack.ts"

/** How many planned deletions are remembered, more than Reclaimerr lists. */
const rememberedAtMost = 1000

/** How many finished torrents are remembered, more than a home seeds. */
const seedsAtMost = 5000

/** Where Quai Home keeps what is remembered, so a restart forgets nothing. */
export const shownSpaceBackKey = "space-back/shown"

/**
 * A planned deletion's key: its fix id. What was kept before Maintainerr was read is by Reclaimerr's
 * candidate id, a number: read as that candidate's fix id.
 */
const DeletionKey = Schema.Union([Schema.Number, Schema.String])
const keyOf = (kept: number | string) => typeof kept === "number" ? FixId.deletion("reclaimerr", kept) : kept

const Kept = Schema.Struct({
  deletions: Schema.Array(Schema.Tuple([DeletionKey, Schema.Number])),
  held: Schema.optional(Schema.Array(Schema.Tuple([DeletionKey, Schema.Array(Schema.String)]))),
  seeds: Schema.Array(Schema.Tuple([
    Schema.String,
    Schema.Struct({
      size: Schema.Number,
      frees: Schema.optional(Schema.Number),
      present: Schema.Boolean,
      clients: Schema.optional(Schema.Number),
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

/** How many clients have each torrent (lowercase hash), at the most since it is listed (`SeenSeed.clients`). */
const clientsHaving = (torrents: ReadonlyArray<{ readonly hash: string }>, seeds: ReadonlyMap<string, SeenSeed>) => {
  const clients = new Map<string, number>()
  for (const { hash } of torrents) clients.set(hash.toLowerCase(), (clients.get(hash.toLowerCase()) ?? 0) + 1)
  for (const [hash, now] of clients) {
    const seed = seeds.get(hash)
    if (seed?.present === true) clients.set(hash, Math.max(now, seed.clients ?? 1))
  }
  return clients
}

/**
 * The space back Upcoming last worked out for each planned deletion (every 10 minutes, and each
 * time it is listed), by fix id, and the finished torrents as last listed. What Gone says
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
    deletions: ReadonlyMap<string, number>,
    held?: ReadonlyMap<string, ReadonlyArray<string>>
  ) => Effect.Effect<void>
  /** The space back last worked out for the planned deletion; undefined when Upcoming never was sure of one. */
  readonly of: (deletion: string) => Effect.Effect<number | undefined>
  /** The torrents Upcoming last said hold the planned deletion's files; none when it never said so. */
  readonly heldBy: (deletion: string) => Effect.Effect<ReadonlyArray<string>>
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
      const shown = new Map<string, number>()
      const holders = new Map<string, ReadonlyArray<string>>()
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
        for (const [key, bytes] of [...kept.deletions, ...now.shown]) shown.set(keyOf(key), bytes)
        for (const [key, hashes] of [...(kept.held ?? []), ...now.holders]) holders.set(keyOf(key), hashes)
        for (const [hash, { alone, clients, frees, present, shares, size }] of kept.seeds) {
          seeds.set(hash, {
            size,
            frees,
            present,
            ...(clients === undefined ? {} : { clients }),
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
            const clients = clientsHaving(torrents, seeds)
            for (const [hash, seed] of seeds) if (seed.present) seeds.set(hash, { ...seed, present: false })
            for (const torrent of torrents) {
              const hash = torrent.hash.toLowerCase()
              const sure = frees.get(hash) ?? 0
              const known = sure > 0 ? sure : disproved?.has(hash) ? undefined : seeds.get(hash)?.frees
              // Remembered again at the end, so the longest gone are the first let go.
              seeds.delete(hash)
              const several = clients.get(hash) ?? 1
              seeds.set(hash, {
                size: torrent.size,
                frees: known,
                present: true,
                ...(several > 1 ? { clients: several } : {}),
                ...shared.get(hash)
              })
            }
            for (const hash of [...seeds.keys()].slice(0, Math.max(0, seeds.size - seedsAtMost))) seeds.delete(hash)
          }),
        seeds: reading(() => new Map(seeds)),
        remember: (deletions, held) =>
          changing(() => {
            for (const [deletion, bytes] of deletions) {
              if (bytes <= 0) continue
              // Remembered again at the end, so the oldest are the first let go.
              shown.delete(deletion)
              shown.set(deletion, bytes)
              holders.delete(deletion)
            }
            for (const [deletion, hashes] of held ?? []) {
              holders.delete(deletion)
              if (hashes.length === 0 || (deletions.get(deletion) ?? 0) > 0) continue
              holders.set(deletion, hashes)
              // Upcoming says who holds its files: the space it once gave back by itself is no longer so.
              shown.delete(deletion)
            }
            for (const kept of [shown, holders]) {
              for (const deletion of [...kept.keys()].slice(0, Math.max(0, kept.size - rememberedAtMost))) {
                kept.delete(deletion)
              }
            }
          }),
        of: (deletion) => reading(() => shown.get(deletion)),
        heldBy: (deletion) => reading(() => holders.get(deletion) ?? [])
      }
    })
  )
}
