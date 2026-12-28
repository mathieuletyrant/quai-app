import { describe, expect, it } from "@effect/vitest"
import { workedOutList, type WorkingOut } from "@quai/domain/home/WorkedOutList.ts"
import { Deferred, Effect, Fiber, Logger } from "effect"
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

  it.effect("what it reads changed: nothing is worked out until a reader asks, who never gets the one from before", () =>
    Effect.gen(function*() {
      let written = 0
      const why: Array<WorkingOut> = []
      const list = yield* workedOutList<number, never, never>({
        name: "numbers",
        everyMs: 60_000,
        changed: Effect.sync(() => written),
        workOut: (reason) => Effect.sync(() => why.push(reason))
      })
      yield* list.latest()
      written += 1
      yield* TestClock.adjust("1 second")
      expect(why).toEqual(["served"])
      expect((yield* list.latest()).value).toBe(2)
      expect((yield* list.latest()).value).toBe(2)
      expect(why).toEqual(["served", "served"])
    }))

  it.effect("how long a reader waited is logged; a working out nobody waited for isn't", () => {
    const lines: Array<string> = []
    const captured = Logger.layer([Logger.make(({ message }) => void lines.push(String(message)))])
    return Effect.gen(function*() {
      const list = yield* workedOutList<number, never, never>({
        name: "numbers",
        everyMs: 60_000,
        workOut: () => Effect.as(TestClock.adjust("3 seconds"), 1)
      })
      yield* list.latest()
      yield* list.latest({ pull: true })
      yield* list.check
      expect(lines).toEqual([
        "numbers worked out for a reader in 3000 ms",
        "numbers worked out for a reader in 3000 ms"
      ])
    }).pipe(Effect.provide(captured))
  })

  it.effect("what it reads changed while a working out is on its way: a reader after it never takes that one", () =>
    Effect.gen(function*() {
      const slow = yield* Deferred.make<void>()
      let workings = 0
      let written = 0
      const list = yield* workedOutList<number, never, never>({
        name: "numbers",
        everyMs: 60_000,
        changed: Effect.sync(() => written),
        workOut: () => {
          workings += 1
          const number = workings
          return number === 1 ? Effect.as(Deferred.await(slow), number) : Effect.succeed(number)
        }
      })
      const before = yield* Effect.forkChild(list.latest())
      yield* TestClock.adjust("1 second")
      written += 1
      const after = yield* Effect.forkChild(list.latest())
      yield* TestClock.adjust("1 second")
      yield* Deferred.succeed(slow, undefined)
      // Asked before the change: the working out they waited for. Asked after: a new one.
      expect((yield* Fiber.join(before)).value).toBe(1)
      expect((yield* Fiber.join(after)).value).toBe(2)
      expect((yield* list.latest()).value).toBe(2)
    }))

  it.effect("nobody asking: it is never worked out by itself", () =>
    Effect.gen(function*() {
      const { list, why } = yield* counting
      yield* list.latest()
      yield* TestClock.adjust("1 day")
      expect(why).toEqual(["served"])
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
