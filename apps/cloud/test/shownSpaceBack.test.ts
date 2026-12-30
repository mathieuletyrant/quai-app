import { describe, expect, it } from "@effect/vitest"
import { HomeDocuments, HomeError } from "@quai/domain/home/HomeLink.ts"
import { ShownSpaceBack, shownSpaceBackKey } from "@quai/domain/upcoming/ShownSpaceBack.ts"
import { Effect, Layer, Option } from "effect"

/** On documents of its own, in memory. */
const Shown = ShownSpaceBack.layer.pipe(Layer.provide(HomeDocuments.memory))

describe("the space back Upcoming last showed", () => {
  it.effect("by candidate: the last one shown, nothing for one never sure", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      expect(yield* shown.of("deletion-7")).toBeUndefined()
      yield* shown.remember(new Map([["deletion-7", 24_000_000_000], ["deletion-8", 42_000_000_000]]))
      yield* shown.remember(new Map([["deletion-7", 5_000_000_000]]))
      expect(yield* shown.of("deletion-7")).toBe(5_000_000_000)
      // A later list without it doesn't forget it: it may be the one being carried out.
      expect(yield* shown.of("deletion-8")).toBe(42_000_000_000)
    }).pipe(Effect.provide(Shown)))

  it.effect("nothing back is never remembered: it would hide a size shown before", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.remember(new Map([["deletion-7", 24_000_000_000]]))
      yield* shown.remember(new Map([["deletion-7", 0], ["deletion-9", 0]]))
      expect(yield* shown.of("deletion-7")).toBe(24_000_000_000)
      expect(yield* shown.of("deletion-9")).toBeUndefined()
    }).pipe(Effect.provide(Shown)))

  it.effect("the torrents holding a deletion's files: the last said, none once it gives its space back", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      expect(yield* shown.heldBy("deletion-7")).toEqual([])
      yield* shown.remember(new Map(), new Map([["deletion-7", ["aaa", "bbb"]]]))
      yield* shown.remember(new Map(), new Map([["deletion-7", ["aaa"]]]))
      expect(yield* shown.heldBy("deletion-7")).toEqual(["aaa"])
      // A later look without it forgets nothing: it may be the one being carried out.
      yield* shown.remember(new Map(), new Map())
      expect(yield* shown.heldBy("deletion-7")).toEqual(["aaa"])
      yield* shown.remember(new Map([["deletion-7", 5]]), new Map())
      expect(yield* shown.heldBy("deletion-7")).toEqual([])
    }).pipe(Effect.provide(Shown)))

  it.effect("a torrent now holding a deletion's files: the space it gave back before is no longer said", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.remember(new Map([["deletion-7", 5]]))
      // A cross-seed added since: Upcoming says who holds the files, it isn't unsure.
      yield* shown.remember(new Map(), new Map([["deletion-7", ["aaa"]]]))
      expect(yield* shown.of("deletion-7")).toBeUndefined()
      expect(yield* shown.heldBy("deletion-7")).toEqual(["aaa"])
    }).pipe(Effect.provide(Shown)))

  it.effect("a thousand at most: the longest not shown are let go first", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.remember(new Map(Array.from({ length: 1000 }, (_, index) => [`deletion-${index}`, 1] as const)))
      yield* shown.remember(new Map([["deletion-0", 2]]))
      yield* shown.remember(new Map([["deletion-1000", 3]]))
      expect(yield* shown.of("deletion-0")).toBe(2)
      expect(yield* shown.of("deletion-1")).toBeUndefined()
      expect(yield* shown.of("deletion-1000")).toBe(3)
    }).pipe(Effect.provide(Shown)))

  it.effect("the finished torrents: one no longer listed is kept as gone from its client, with its size", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      expect((yield* shown.seeds).size).toBe(0)
      yield* shown.rememberSeeds([{ hash: "AAA", size: 2e9 }, { hash: "bbb", size: 3e9 }], new Map([["aaa", 2e9]]))
      yield* shown.rememberSeeds([{ hash: "bbb", size: 3e9 }], new Map())
      expect([...(yield* shown.seeds)]).toEqual([
        ["aaa", { size: 2e9, frees: 2e9, present: false }],
        ["bbb", { size: 3e9, frees: undefined, present: true }]
      ])
    }).pipe(Effect.provide(Shown)))

  it.effect("nothing back never replaces the space Upcoming was sure of for a seed cleanup; a new one does", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 2e9]]))
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 0]]))
      expect((yield* shown.seeds).get("aaa")?.frees).toBe(2e9)
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 1e9]]))
      expect((yield* shown.seeds).get("aaa")).toEqual({ size: 2e9, frees: 1e9, present: true })
    }).pipe(Effect.provide(Shown)))

  it.effect("five thousand torrents at most: the longest gone are let go first", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([{ hash: "old", size: 1 }], new Map())
      yield* shown.rememberSeeds(
        Array.from({ length: 5000 }, (_, index) => ({ hash: `t${index}`, size: 1 })),
        new Map()
      )
      const seeds = yield* shown.seeds
      expect(seeds.size).toBe(5000)
      expect(seeds.has("old")).toBe(false)
      expect(seeds.has("t0")).toBe(true)
    }).pipe(Effect.provide(Shown)))

  it.effect("the torrents sharing files, as the disk shows them, and whether the files are theirs alone", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      const torrents = [{ hash: "AAA", size: 2e9 }, { hash: "bbb", size: 2e9 }, { hash: "ccc", size: 3e9 }]
      yield* shown.rememberSeeds(torrents, new Map(), [
        { hashes: ["AAA", "bbb"], elsewhere: true },
        { hashes: ["ccc"], elsewhere: false }
      ])
      const seeds = yield* shown.seeds
      expect(seeds.get("aaa")).toEqual({
        size: 2e9,
        frees: undefined,
        present: true,
        shares: ["aaa", "bbb"],
        alone: false
      })
      expect(seeds.get("ccc")).toEqual({ size: 3e9, frees: undefined, present: true, shares: ["ccc"], alone: true })
    }).pipe(Effect.provide(Shown)))

  it.effect("what the disk showed a look before isn't kept for a torrent listed again: a copy may have gone since", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }, { hash: "bbb", size: 3e9 }], new Map(), [
        { hashes: ["aaa"], elsewhere: true },
        { hashes: ["bbb"], elsewhere: true }
      ])
      // The disk not read this time; bbb no longer listed keeps what was last seen of it.
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map())
      const seeds = yield* shown.seeds
      expect(seeds.get("aaa")).toEqual({ size: 2e9, frees: undefined, present: true })
      expect(seeds.get("bbb")).toEqual({ size: 3e9, frees: undefined, present: false, shares: ["bbb"], alone: false })
    }).pipe(Effect.provide(Shown)))
})

describe("the space back Upcoming last showed, kept by Quai Home", () => {
  it.effect("a restart forgets nothing: deletions and torrents are read back from its documents", () =>
    Effect.gen(function*() {
      yield* Effect.gen(function*() {
        const shown = yield* ShownSpaceBack
        yield* shown.remember(new Map([["deletion-7", 24_000_000_000]]), new Map([["deletion-8", ["bbb"]]]))
        yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 2e9]]), [
          { hashes: ["aaa"], elsewhere: false }
        ])
        yield* shown.rememberSeeds([], new Map())
      }).pipe(Effect.provide(ShownSpaceBack.layer))
      // Another start of Quai Home, on the same documents.
      yield* Effect.gen(function*() {
        const shown = yield* ShownSpaceBack
        expect(yield* shown.of("deletion-7")).toBe(24_000_000_000)
        expect(yield* shown.heldBy("deletion-8")).toEqual(["bbb"])
        expect([...(yield* shown.seeds)]).toEqual([
          ["aaa", { size: 2e9, frees: 2e9, present: false, shares: ["aaa"], alone: true }]
        ])
      }).pipe(Effect.provide(ShownSpaceBack.layer))
    }).pipe(Effect.provide(HomeDocuments.memory)))

  it.effect("a document that isn't what it keeps is left aside, then replaced", () =>
    Effect.gen(function*() {
      const documents = yield* HomeDocuments
      yield* documents.put(shownSpaceBackKey, { deletions: "none" })
      const shown = yield* ShownSpaceBack
      expect(yield* shown.of("deletion-7")).toBeUndefined()
      yield* shown.remember(new Map([["deletion-7", 5]]))
      expect(Option.getOrUndefined(yield* documents.get(shownSpaceBackKey))).toEqual({
        deletions: [["deletion-7", 5]],
        held: [],
        seeds: []
      })
    }).pipe(Effect.provide(Layer.provideMerge(ShownSpaceBack.layer, HomeDocuments.memory))))

  it.effect("documents that don't answer: remembered in memory, and never written over what they keep", () =>
    Effect.gen(function*() {
      const kept = new Map<string, unknown>([[shownSpaceBackKey, { deletions: [[7, 24]], seeds: [] }]])
      let online = false
      const offline = Effect.fail(new HomeError({ reason: "offline", message: "offline" }))
      const documents: HomeDocuments["Service"] = {
        homeId: "home",
        get: (key) => online ? Effect.succeed(Option.fromNullishOr(kept.get(key))) : offline,
        list: () => offline,
        put: (key, value) => online ? Effect.sync(() => void kept.set(key, value)) : offline,
        delete: () => offline
      }
      yield* Effect.gen(function*() {
        const shown = yield* ShownSpaceBack
        yield* shown.remember(new Map([["deletion-8", 42]]))
        expect(yield* shown.of("deletion-8")).toBe(42)
        expect(yield* shown.of("deletion-7")).toBeUndefined()
        expect(kept.get(shownSpaceBackKey)).toEqual({ deletions: [[7, 24]], seeds: [] })
        // Once they answer, what they kept is read under what was remembered meanwhile, and both are written.
        online = true
        expect(yield* shown.of("deletion-7")).toBe(24)
        yield* shown.remember(new Map([["deletion-9", 1]]))
        // What was kept by Reclaimerr's candidate id, before Maintainerr was read, is that candidate's fix id.
        expect(kept.get(shownSpaceBackKey)).toEqual({
          deletions: [["deletion-7", 24], ["deletion-8", 42], ["deletion-9", 1]],
          held: [],
          seeds: []
        })
      }).pipe(Effect.provide(ShownSpaceBack.layer), Effect.provideService(HomeDocuments, documents))
    }))

  it.effect("a torrent two clients had stays so while one has it: it may not have been cleaned out of both", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      const clients = Effect.map(shown.seeds, (seeds) => [seeds.get("aaa")?.clients, seeds.get("aaa")?.present])
      const one = { hash: "AAA", size: 5 }
      yield* shown.rememberSeeds([one, { ...one, hash: "aaa" }], new Map())
      expect(yield* clients).toEqual([2, true])
      yield* shown.rememberSeeds([one], new Map())
      expect(yield* clients).toEqual([2, true])
      yield* shown.rememberSeeds([], new Map())
      expect(yield* clients).toEqual([2, false])
      // Added again since, to one client.
      yield* shown.rememberSeeds([one], new Map())
      expect(yield* clients).toEqual([undefined, true])
    }).pipe(Effect.provide(Shown)))
})
