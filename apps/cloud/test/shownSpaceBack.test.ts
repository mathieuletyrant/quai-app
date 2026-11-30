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
})
