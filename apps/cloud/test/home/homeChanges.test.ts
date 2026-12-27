import { describe, expect, it } from "@effect/vitest"
import { HomeChanges } from "@quai/domain/home/HomeChanges.ts"
import { Effect } from "effect"
import { settle } from "../fakeHome.ts"

/** Two lists: one whose working out the action waits for, one only outdated for its next reader. */
const followed = Effect.gen(function*() {
  const changes = yield* HomeChanges
  const log: Array<string> = []
  const say = (what: string) => Effect.sync(() => void log.push(what))
  yield* changes.follow(["titleDeleted", "trackerSwitched"], {
    waited: (action) => Effect.ensuring(action, say("To fix"))
  })
  yield* changes.follow(["titleDeleted", "titleAdded"], { outdated: say("For you outdated") })
  return { changes, log, say }
})

describe("home changes", () => {
  it.effect("the lists that follow a change: worked out again, or outdated, before the action answers", () =>
    Effect.gen(function*() {
      const { changes, log, say } = yield* followed
      expect(yield* changes.changing("titleDeleted", Effect.as(say("deleted"), 3))).toBe(3)
      yield* say("answered")
      expect(log).toEqual(["deleted", "To fix", "For you outdated", "answered"])
    }).pipe(Effect.provide(HomeChanges.layer)))

  it.effect("a list that doesn't follow a change is left as it is", () =>
    Effect.gen(function*() {
      const { changes, log } = yield* followed
      yield* changes.changing("trackerSwitched", Effect.void)
      yield* changes.changing("requestDecided", Effect.void)
      yield* settle
      expect(log).toEqual(["To fix"])
    }).pipe(Effect.provide(HomeChanges.layer)))

  it.effect("an action that fails says so: only the lists waited for are worked out again, none is outdated", () =>
    Effect.gen(function*() {
      const { changes, log } = yield* followed
      expect(yield* Effect.flip(changes.changing("titleDeleted", Effect.fail("refused")))).toBe("refused")
      yield* settle
      expect(log).toEqual(["To fix"])
    }).pipe(Effect.provide(HomeChanges.layer)))
})
