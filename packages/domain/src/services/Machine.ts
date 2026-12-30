import {
  type HomeOffline,
  inLanguage,
  type Machine as MachineRead,
  type MachineHour,
  MachineNetwork,
  type MachineNow
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Semaphore } from "effect"
import { hourOf } from "../home/Day.ts"
import { HomeDocuments, HomeLink, type MachineCounters, toOffline } from "../home/HomeLink.ts"
import { hourMs } from "../storage/DiskReadings.ts"
import { addedSince, shownHours } from "./TransferReadings.ts"

// One document, `machine/readings`: the last 24 hours, all the tile shows.
const readingsKey = "machine/readings"

/** An hour's averages, and over how many milliseconds they were read. */
const StoredHour = Schema.Struct({
  at: Schema.Finite,
  measuredMs: Schema.Finite,
  cpu: Schema.Finite,
  memory: Schema.Finite,
  temperature: Schema.optionalKey(Schema.Finite),
  network: Schema.optionalKey(MachineNetwork)
})
type StoredHour = typeof StoredHour.Type
const decodeHours = Schema.decodeUnknownOption(Schema.Struct({ hours: Schema.Array(StoredHour) }))

/** The machine's counters, and when they were read. */
export interface Counted {
  readonly at: number
  readonly counters: MachineCounters
}

/** Two reads closer than this say too little: the kernel counts in hundredths of a second. */
const shortestMs = 1000
/** Two reads further apart than this are no longer "now". */
const longestMs = 15_000

/** What crossed the network between two reads; none when either has no counters, or not the same interface's. */
const networkBetween = (before: Counted, after: Counted): MachineNetwork | undefined => {
  const from = before.counters.network
  const to = after.counters.network
  if (from === undefined || to === undefined || from.interface !== to.interface) return undefined
  const seconds = (after.at - before.at) / 1000
  return {
    down: addedSince(from.receivedBytes, to.receivedBytes) / seconds,
    up: addedSince(from.sentBytes, to.sentBytes) / seconds
  }
}

/** The machine between two reads of its counters; none when no time passed, for the clock or the processor. */
export const machineBetween = (before: Counted, after: Counted): Option.Option<MachineNow> => {
  const total = after.counters.cpu.total - before.counters.cpu.total
  if (after.at <= before.at || total <= 0) return Option.none()
  const busy = after.counters.cpu.busy - before.counters.cpu.busy
  const network = networkBetween(before, after)
  const { temperature } = after.counters
  return Option.some({
    cpu: Math.min(Math.max(busy / total, 0), 1),
    memory: after.counters.memory,
    ...(temperature === undefined ? {} : { temperature }),
    ...(network === undefined ? {} : { network })
  })
}

/** The hours the tile shows at `now`, oldest first. */
const lastDayOf = (hours: ReadonlyArray<StoredHour>, now: number) => {
  const currentHour = hourOf(now)
  return hours.filter((hour) => hour.at > currentHour - shownHours * hourMs && hour.at <= currentHour)
}

/** The hours with these `measuredMs` more averaged into the hour of `at`; those before the last 24 are let go. */
export const withMeasured = (
  hours: ReadonlyArray<StoredHour>,
  at: number,
  measuredMs: number,
  now: MachineNow
): ReadonlyArray<StoredHour> => {
  const hour = hourOf(at)
  const keptHour = hours.find((storedHour) => storedHour.at === hour)
  const mean = (before: number | undefined, measured: number) =>
    keptHour === undefined || before === undefined
      ? measured
      : (before * keptHour.measuredMs + measured * measuredMs) / (keptHour.measuredMs + measuredMs)
  const network = now.network === undefined ? keptHour?.network : {
    down: mean(keptHour?.network?.down, now.network.down),
    up: mean(keptHour?.network?.up, now.network.up)
  }
  const temperature = now.temperature === undefined
    ? keptHour?.temperature
    : mean(keptHour?.temperature, now.temperature)
  const averaged: StoredHour = {
    at: hour,
    measuredMs: (keptHour?.measuredMs ?? 0) + measuredMs,
    cpu: mean(keptHour?.cpu, now.cpu),
    memory: mean(keptHour?.memory, now.memory.usedBytes / now.memory.totalBytes),
    ...(temperature === undefined ? {} : { temperature }),
    ...(network === undefined ? {} : { network })
  }
  return [...lastDayOf(hours, at).filter((storedHour) => storedHour.at !== hour), averaged]
    .sort((left, right) => left.at - right.at)
}

/**
 * The machine Quai Home runs on (GLOSSARY: Machine), from its counters: what it does now, between
 * two reads a few seconds apart, and the machine readings, each hour's average, kept every 5 minutes.
 */
export class Machine extends Context.Service<Machine, {
  /** The machine now, and its last 24 hours. */
  readonly read: Effect.Effect<MachineRead, HomeOffline>
  /** Averages what the machine did since the last time into its hour. Never fails: an offline home is skipped. */
  readonly record: Effect.Effect<void>
}>()("quai/Machine") {
  static readonly make = Effect.gen(function*() {
    const link = yield* HomeLink
    const store = yield* HomeDocuments
    const reading = yield* Semaphore.make(1)
    let last: { readonly counted: Counted; readonly now: Option.Option<MachineNow> } | undefined
    let recorded: Counted | undefined

    const count = Effect.gen(function*() {
      const counters = yield* link.machine
      const at = yield* Clock.currentTimeMillis
      return Option.map(counters, (counters): Counted => ({ at, counters }))
    })

    /** The counters to compare with: the last read's, or none recent, ones read now and a second waited. */
    const countedBefore = Effect.gen(function*() {
      const age = last === undefined ? -1 : (yield* Clock.currentTimeMillis) - last.counted.at
      if (last !== undefined && age >= shortestMs && age <= longestMs) return Option.some(last.counted)
      const before = yield* count
      if (Option.isSome(before)) yield* Effect.sleep(shortestMs)
      return before
    })

    // One at a time: two iPhones following the tile share what was just read.
    const now = Effect.gen(function*() {
      const age = last === undefined ? -1 : (yield* Clock.currentTimeMillis) - last.counted.at
      if (last !== undefined && age >= 0 && age < shortestMs) return last.now
      const before = yield* countedBefore
      const after = Option.isSome(before) ? yield* count : before
      if (Option.isNone(before) || Option.isNone(after)) return Option.none<MachineNow>()
      const between = machineBetween(before.value, after.value)
      last = { counted: after.value, now: between }
      return between
    }).pipe(reading.withPermits(1))

    const hours = Effect.map(
      store.get(readingsKey),
      (value) =>
        Option.match(Option.flatMap(value, decodeHours), {
          onNone: () => [],
          onSome: (storedHours) => storedHours.hours
        })
    )

    const read = Effect.gen(function*() {
      const machine = yield* now
      const at = yield* Clock.currentTimeMillis
      // Hours that can't be read are no hours: the tile keeps what the machine does now.
      const keptHours = yield* Effect.catch(hours, () => Effect.succeed<ReadonlyArray<StoredHour>>([]))
      return {
        ...Option.match(machine, { onNone: () => ({}), onSome: (now) => ({ now }) }),
        hours: lastDayOf(keptHours, at).map(({ measuredMs: _, ...hour }): MachineHour => hour)
      }
    }).pipe(Effect.mapError(toOffline))

    const record = Effect.gen(function*() {
      const counted = Option.getOrUndefined(yield* count)
      const before = recorded
      recorded = counted
      if (before === undefined || counted === undefined) return
      const measuredMs = counted.at - before.at
      // Longer than an hour, Quai Home was asleep: what the machine did then is no hour's.
      if (measuredMs > hourMs) return
      const between = machineBetween(before, counted)
      if (Option.isNone(between)) return
      yield* store.put(readingsKey, { hours: withMeasured(yield* hours, counted.at, measuredMs, between.value) })
    }).pipe(
      Effect.catch((error) => Effect.logDebug(`machine readings not kept: ${inLanguage(error.message, "en")}`))
    )

    return { read, record }
  })

  /** Without its own loop: tests call `record` themselves. */
  static readonly layerWithoutLoop = Layer.effect(Machine, Machine.make)

  /** The hours are kept every 5 minutes. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Machine), (machine) =>
      machine.record.pipe(
        Effect.catchCause((cause) => Effect.logError("machine readings not kept", cause)),
        Effect.repeat(Schedule.spaced("5 minutes")),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(Machine.layerWithoutLoop))
}
