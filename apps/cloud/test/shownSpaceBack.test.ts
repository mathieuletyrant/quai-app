import { describe, expect, it } from "@effect/vitest"
import { ShownSpaceBack } from "@quai/domain/upcoming/ShownSpaceBack.ts"
import { Effect } from "effect"

describe("the space back Upcoming last showed", () => {
  it.effect("by candidate: the last one shown, nothing for one never sure", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      expect(yield* shown.of(7)).toBeUndefined()
      yield* shown.remember(new Map([[7, 24_000_000_000], [8, 42_000_000_000]]))
      yield* shown.remember(new Map([[7, 5_000_000_000]]))
      expect(yield* shown.of(7)).toBe(5_000_000_000)
      // A later list without it doesn't forget it: it may be the one being carried out.
      expect(yield* shown.of(8)).toBe(42_000_000_000)
    }).pipe(Effect.provide(ShownSpaceBack.layer)))

  it.effect("nothing back is never remembered: it would hide a size shown before", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.remember(new Map([[7, 24_000_000_000]]))
      yield* shown.remember(new Map([[7, 0], [9, 0]]))
      expect(yield* shown.of(7)).toBe(24_000_000_000)
      expect(yield* shown.of(9)).toBeUndefined()
    }).pipe(Effect.provide(ShownSpaceBack.layer)))

  it.effect("a thousand at most: the longest not shown are let go first", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.remember(new Map(Array.from({ length: 1000 }, (_, index) => [index, 1] as const)))
      yield* shown.remember(new Map([[0, 2]]))
      yield* shown.remember(new Map([[1000, 3]]))
      expect(yield* shown.of(0)).toBe(2)
      expect(yield* shown.of(1)).toBeUndefined()
      expect(yield* shown.of(1000)).toBe(3)
    }).pipe(Effect.provide(ShownSpaceBack.layer)))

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
    }).pipe(Effect.provide(ShownSpaceBack.layer)))

  it.effect("nothing back never replaces the space Upcoming was sure of for a seed cleanup; a new one does", () =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 2e9]]))
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 0]]))
      expect((yield* shown.seeds).get("aaa")?.frees).toBe(2e9)
      yield* shown.rememberSeeds([{ hash: "aaa", size: 2e9 }], new Map([["aaa", 1e9]]))
      expect((yield* shown.seeds).get("aaa")).toEqual({ size: 2e9, frees: 1e9, present: true })
    }).pipe(Effect.provide(ShownSpaceBack.layer)))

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
    }).pipe(Effect.provide(ShownSpaceBack.layer)))
})
