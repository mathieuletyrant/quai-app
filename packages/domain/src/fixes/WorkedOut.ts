import type { Fix, FixService, UnavailableSince } from "@quai/api"
import { Effect } from "effect"
import { AnswersKeptFor } from "../home/HomeReads.ts"
import { grabLookbackMs } from "../integrations/arr.ts"
import type { Detected } from "./Detected.ts"
import type { Planned } from "./PlannedDeletion.ts"

/**
 * How often Quai Home works the To fix list out on its own: every 2 minutes. The app shows the
 * list as it was last worked out, and a fix is notified as it enters it, so this is how late
 * either can be; a pull and an action work it out at once.
 */
export const workedOutEveryMs = 2 * 60_000

/**
 * How old To fix's slow reads may be: the libraries, what's missing, the grabs and Cleanuparr's
 * settings, the heaviest and what moves least. The queues, the strikes and Reclaimerr's plans
 * are read at each working out; a pull and a write read everything anew, a service's webhook its own.
 */
export const slowReadsKeptMs = 10 * 60_000

/**
 * Since when To fix reads the grabs: `grabLookbackMs` back, on the hour. The grabs' path holds
 * that instant, and an answer is kept by its path: one moving each working out would never be.
 */
export const grabsLookedBackFrom = (nowMs: number) => Math.floor((nowMs - grabLookbackMs) / 3600_000) * 3600_000

/** Reads To fix's slow lists, as old as `slowReadsKeptMs` allows. */
export const slowly = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, AnswersKeptFor, slowReadsKeptMs)

/** One reading of the services by the To fix rules: what each found, or that it didn't answer. */
export interface Detection {
  /** Every fix found, whatever the home watches or the user hid, the most urgent first. */
  readonly detected: ReadonlyArray<Detected>
  /** The planned deletions, Reclaimerr's and Maintainerr's, as Upcoming and space back take them. */
  readonly planned: ReadonlyArray<Planned>
  /** The services read in full this time. */
  readonly read: ReadonlyArray<FixService>
  /** The services Quai Home reaches that didn't answer this time. */
  readonly unavailable: ReadonlyArray<FixService>
}

/**
 * The To fix list as Quai Home last worked it out (GLOSSARY: worked-out list): the To fix list,
 * the notifications of its fixes and Upcoming's planned deletions and stuck removals all come from
 * it. A service that didn't answer keeps what it found last, and since when it hasn't answered.
 */
export interface WorkedOut extends Detection {
  /** Since when (epoch milliseconds) each service of `unavailable` hasn't answered, in its order. */
  readonly since: ReadonlyArray<{ readonly service: FixService; readonly at: number }>
  /** When this working out began, epoch milliseconds: one asked before then may take it. */
  readonly startedAt: number
}

const order: Record<Fix["kind"], number> = {
  lowRatio: 0,
  plannedDeletion: 1,
  stuckRemoval: 2,
  noSource: 3,
  notMonitored: 4,
  importBlocked: 5,
  ratioBack: 6
}
const goesAt = (fix: Fix) => fix.deletion?.deletesAt ?? fix.removal?.removesAt ?? 0

/** The To fix list's order: by kind, then what goes first, then what has waited longest. */
export const byUrgency = (left: Detected, right: Detected) =>
  order[left.fix.kind] - order[right.fix.kind] ||
  goesAt(left.fix) - goesAt(right.fix) ||
  (left.fix.since ?? 0) - (right.fix.since ?? 0)

/**
 * A new reading, after the last working out: a service that didn't answer keeps the fixes (and,
 * Reclaimerr and Maintainerr, the planned deletions) it gave last, so they don't leave the list for a reading and
 * come back; since when it stopped answering is kept from the first reading it missed. A service
 * no longer reached isn't read at all: what it gave goes.
 */
export const carryOver = (before: WorkedOut | undefined, reading: Detection, startedAt: number): WorkedOut => {
  const silent = new Set(reading.unavailable)
  const found = new Set(reading.detected.map((entry) => entry.fix.id))
  const kept = (before?.detected ?? []).filter((entry) => silent.has(entry.fix.service) && !found.has(entry.fix.id))
  const sinceBefore = new Map((before?.since ?? []).map((entry) => [entry.service, entry.at]))
  return {
    detected: kept.length === 0 ? reading.detected : [...reading.detected, ...kept].sort(byUrgency),
    planned: [
      ...reading.planned,
      ...(before?.planned ?? []).filter((planned) => silent.has(planned.service))
    ].sort((left, right) => left.deletesAt - right.deletesAt),
    read: reading.read,
    unavailable: reading.unavailable,
    since: reading.unavailable.map((service) => ({ service, at: sinceBefore.get(service) ?? startedAt })),
    startedAt
  }
}

/** Since when each service that didn't answer hasn't, as the app reads it: epoch seconds. */
export const unavailableSince = (workedOut: Pick<WorkedOut, "since">): Array<UnavailableSince> =>
  workedOut.since.map((entry) => ({ service: entry.service, since: Math.floor(entry.at / 1000) }))
