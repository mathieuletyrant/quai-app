import { describe, expect, it } from "@effect/vitest"
import { workedOutList, type WorkingOut } from "@quai/domain/home/WorkedOutList.ts"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

/** A list whose working out is its number, each logged with why it was worked out. */
const counting = Effect.gen(function*() {
  const why: Array<WorkingOut> = []
  const list = yield* workedOutList<number, never, never>({
    name: "numbers",
    everyMs: 60_000,
    workOut: (reason, before) =>
      Effect.sync(() => {
        why.push(reason)
        return (before?.value ?? 0) + 1
      })
  })
  return { list, why }
})

describe("a worked-out list", () => {
  it.effect("worked out for the first reader, then the same for a minute", () =>
    Effect.gen(function*() {
      const { list, why } = yield* counting
      expect((yield* list.latest()).value).toBe(1)
      yield* TestClock.adjust("59 seconds")
      expect((yield* list.latest()).value).toBe(1)
      yield* TestClock.adjust("1 second")
      expect((yield* list.latest()).value).toBe(2)
      expect(why).toEqual(["served", "served"])
    }))

  it.effect("a pull and an action each get a working out begun after them", () =>
    Effect.gen(function*() {
      const { list, why } = yield* counting
      yield* list.latest()
      expect((yield* list.latest({ pull: true })).value).toBe(2)
      expect(yield* list.changing(Effect.succeed("done"))).toBe("done")
      expect((yield* list.latest()).value).toBe(3)
      expect(why).toEqual(["served", "pull", "change"])
    }))

  it.effect("an action doesn't wait for the working out; a reader after it does, and never gets the one before", () =>
    Effect.gen(function*() {
      const slow = yield* Deferred.make<void>()
      let workings = 0
      const list = yield* workedOutList<number, never, never>({
        name: "numbers",
        everyMs: 60_000,
        workOut: () => {
          workings += 1
          const number = workings
          return number === 1 ? Effect.succeed(number) : Effect.as(Deferred.await(slow), number)
        }
      })
      yield* list.latest()
      expect(yield* list.changing(Effect.succeed("done"))).toBe("done")
      const reader = yield* Effect.forkChild(list.latest())
      yield* TestClock.adjust("1 second")
      yield* Deferred.succeed(slow, undefined)
      expect((yield* Fiber.join(reader)).value).toBe(2)
      expect(workings).toBe(2)
    }))

  it.effect("an action that fails still works the list out again", () =>
    Effect.gen(function*() {
      const { list, why } = yield* counting
      yield* Effect.flip(list.changing(Effect.fail("refused")))
      expect(why).toEqual(["change"])
    }))

  it.effect("an action whose working out fails: the list from before it is never served", () =>
    Effect.gen(function*() {
      let offline = false
      const list = yield* workedOutList<number, string, never>({
        name: "numbers",
        everyMs: 60_000,
        workOut: (_, before) => offline ? Effect.fail("offline") : Effect.succeed((before?.value ?? 0) + 1)
      })
      yield* list.latest()
      offline = true
      yield* list.changing(Effect.void)
      expect(yield* Effect.flip(list.latest())).toBe("offline")
      offline = false
      expect((yield* list.latest()).value).toBe(1)
    }))

  it.effect("readers waiting on one working out take it rather than starting their own", () =>
    Effect.gen(function*() {
      const { list, why } = yield* counting
      const values = yield* Effect.all([list.latest(), list.latest(), list.latest()], { concurrency: "unbounded" })
      expect(values.map((kept) => kept.value)).toEqual([1, 1, 1])
      expect(why).toEqual(["served"])
    }))
})
