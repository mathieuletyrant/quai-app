import type { Flow } from "@quai/api"
import type { Push } from "../flows/Engine.ts"
import type { Delivery } from "../flows/Targeting.ts"
import type { PushTarget } from "../home/Devices.ts"
import type { ApnsError } from "./Apns.ts"
import { Timing as ChannelTiming } from "./Channels.ts"

export const Timing = {
  /** The first wait after Apple said TooManyRequests; it doubles after each refusal, up to `maxWaitMs`. */
  firstWaitMs: 30_000,
  maxWaitMs: 5 * 60_000,
  /** Refusals in a row before a held update is dropped; an end is kept as long as its channel can live. */
  updateAttempts: 6,
  /** Once Apple refused one of a Live Activity's pushes, its progress goes this often at most, until its end. */
  slowedProgressMs: 5 * 60_000
} as const

/** One push of a Live Activity to one iPhone, ready to send. */
export interface LiveActivityPush {
  readonly target: PushTarget
  readonly delivery: Exclude<Delivery, { _tag: "None" }>
  readonly push: Push
  readonly flow: Flow
}

/** A push kept to go once `dueAt` is past, unless a newer one of its Live Activity takes its place. */
export interface HeldPush extends LiveActivityPush {
  /** Refusals in a row so far; 0 for a progress that only waits for its turn. */
  readonly refusals: number
  readonly dueAt: number
}

const keyOf = (target: PushTarget, push: Push) => `${target.deviceId}|${push.activity.key}`

const isStoredEnd = (value: unknown): value is HeldPush => {
  const heldPush = value as Partial<HeldPush> | null
  return heldPush?.delivery?._tag === "End" && typeof heldPush.target?.deviceId === "string" &&
    typeof heldPush.push?.activity?.key === "string" && heldPush.flow !== undefined &&
    typeof heldPush.refusals === "number" && typeof heldPush.dueAt === "number"
}

/**
 * The held pushes (GLOSSARY), one at most per Live Activity on one iPhone: the newest that Apple
 * refused for sending too much, or that came while it waited. Without them, a refused end leaves
 * the Live Activity on its last step for hours.
 */
export class HeldPushes {
  private readonly heldPushes = new Map<string, HeldPush>()
  /** When Apple last took a push of each Live Activity it refused one of before. */
  private readonly slowedSince = new Map<string, number>()

  isHeld(target: PushTarget, push: Push): boolean {
    return this.heldPushes.has(keyOf(target, push))
  }

  /** Apple refused this Live Activity's last push: it hasn't taken one since. */
  isRefused(target: PushTarget, push: Push): boolean {
    return (this.heldPushes.get(keyOf(target, push))?.refusals ?? 0) > 0
  }

  /** The push as it goes in the held one's place: a progress keeps the priority of what it replaces. */
  inPlaceOfHeld(next: LiveActivityPush): LiveActivityPush {
    const heldPush = this.heldPushes.get(keyOf(next.target, next.push))
    return heldPush === undefined || next.push.progress !== "between" || heldPush.push.progress === "between"
      ? next
      : { ...next, push: { ...next.push, progress: "ten" } }
  }

  /**
   * Whether the push waits rather than being sent now, and is held then: any while Apple asks to
   * slow down, and a progress until its turn on a Live Activity slowed since.
   */
  holdsBack(next: LiveActivityPush, now: number): boolean {
    if (next.delivery._tag === "Start") return false
    const key = keyOf(next.target, next.push)
    const isProgress = next.push.progress !== undefined
    const heldPush = this.heldPushes.get(key)
    const refusals = heldPush?.refusals ?? 0
    const slowedSince = this.slowedSince.get(key)
    const dueAt = heldPush?.dueAt ?? (slowedSince === undefined ? now : slowedSince + Timing.slowedProgressMs)
    if (dueAt <= now || (refusals === 0 && !isProgress)) return false
    // An update that takes an end's place (the title grabbed again) has its own tries: it only waits as long.
    const isNewRun = heldPush?.delivery._tag === "End" && next.delivery._tag === "Update"
    this.heldPushes.set(key, { ...next, refusals: isNewRun ? 1 : refusals, dueAt })
    return true
  }

  /** Apple took it: nothing is left to send again. */
  taken({ delivery, push, target }: LiveActivityPush, now: number): void {
    const key = keyOf(target, push)
    const wasSlowed = this.slowedSince.has(key) || this.isRefused(target, push)
    this.heldPushes.delete(key)
    if (wasSlowed && delivery._tag === "Update") this.slowedSince.set(key, now)
    else this.slowedSince.delete(key)
  }

  /**
   * Apple refused it. TooManyRequests holds it, waiting longer each time; any other refusal forgets
   * it, but an end already held, which only a channel that is gone does. True when it was given up
   * after too many refusals.
   */
  refused(refusedPush: LiveActivityPush, error: ApnsError, now: number): boolean {
    const { delivery, push, target } = refusedPush
    const key = keyOf(target, push)
    const isEnd = delivery._tag === "End"
    const isWorthRetrying = error.asksToSlowDown || (isEnd && this.isRefused(target, push) && !error.tokenGone)
    if (delivery._tag === "Start" || !isWorthRetrying) {
      this.heldPushes.delete(key)
      return false
    }
    const heldPush = this.heldPushes.get(key)
    const isNewRun = heldPush?.delivery._tag === "End" && !isEnd
    const refusals = (isNewRun ? 0 : heldPush?.refusals ?? 0) + 1
    const isGivenUp = isEnd
      ? now - (push.activity.endedAt ?? now) >= ChannelTiming.lifetimeMs
      : refusals >= Timing.updateAttempts
    if (isGivenUp) {
      this.heldPushes.delete(key)
      // Dropped, it was refused all the same: the next progress doesn't start over at full pace.
      this.slowedSince.set(key, now)
      return true
    }
    const waitMs = Math.min(Timing.firstWaitMs * 2 ** (refusals - 1), Timing.maxWaitMs)
    this.heldPushes.set(key, { ...refusedPush, refusals, dueAt: now + waitMs })
    return false
  }

  due(now: number): ReadonlyArray<HeldPush> {
    return [...this.heldPushes.values()].filter((heldPush) => heldPush.dueAt <= now)
  }

  /** What a restart must not lose: no later push says again that an activity ended. */
  get ends(): ReadonlyArray<HeldPush> {
    return [...this.heldPushes.values()].filter((heldPush) => heldPush.delivery._tag === "End")
  }

  /** Takes back the ends kept before a restart, but where something newer is held already. */
  restoreEnds(stored: unknown): void {
    if (!Array.isArray(stored)) return
    for (const heldPush of stored.filter(isStoredEnd)) {
      const key = keyOf(heldPush.target, heldPush.push)
      if (!this.heldPushes.has(key)) this.heldPushes.set(key, heldPush)
    }
  }
}
