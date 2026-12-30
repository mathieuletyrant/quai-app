import { inLanguage, type TransferHour } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Semaphore } from "effect"
import { hourOf } from "../home/Day.ts"
import { HomeDocuments, HomeLink } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import type { Transfer } from "../integrations/downloadClient.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"
import { hourMs, monthOf } from "../storage/DiskReadings.ts"

// Documents: `transfers/readings/<yyyy-mm>`, a month of hours with each client's counters at its last
// read. One document, so the hours and the counters they were worked out from are written together:
// neither can advance without the other. A month is a few KB.

const readingsKey = (at: number) => `transfers/readings/${monthOf(at)}`

/** A client's counters when they were last read: `[epoch milliseconds, uploaded bytes, downloaded bytes]`. */
const Counted = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
type Counted = typeof Counted.Type
const Counters = Schema.Record(Schema.String, Counted)
type Counters = typeof Counters.Type

/** `[epoch milliseconds the hour starts, uploaded bytes, downloaded bytes]`: a tuple, so a year stays small. */
const StoredHour = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Month = Schema.Struct({ hours: Schema.Array(StoredHour), counters: Schema.optionalKey(Counters) })
type Month = typeof Month.Type
type Hours = Pick<Month, "hours">

const decodeOr = <A>(schema: Schema.Codec<A, unknown>, fallback: A) => (value: Option.Option<unknown>): A =>
  Option.getOrElse(Option.flatMap(value, Schema.decodeUnknownOption(schema)), () => fallback)

/** How many hours the tile shows. */
export const shownHours = 24

/** What a counter added since `before`. One lower than before counts from zero again: its client restarted. */
export const addedSince = (before: number, now: number) => now >= before ? now - before : now

/**
 * What a client sent and took since its last read, from its counters now. Nothing the first time,
 * nor after more than an hour without a read (Quai Home was off): what moved then is no hour's.
 */
export const addedBy = (
  before: Counted | undefined,
  at: number,
  counted: { readonly uploaded: number; readonly downloaded: number }
) =>
  before === undefined || at - before[0] > hourMs
    ? { uploaded: 0, downloaded: 0 }
    : { uploaded: addedSince(before[1], counted.uploaded), downloaded: addedSince(before[2], counted.downloaded) }

/**
 * A month with this added to the hour of `at`, its hours kept in order; null when it changes nothing
 * (an hour already kept, nothing added). The hour is found, not assumed the last: a clock set back
 * reads an hour before it.
 */
export const withAdded = (month: Hours, at: number, uploaded: number, downloaded: number): Hours | null => {
  const hour = hourOf(at)
  const keptHour = month.hours.find((storedHour) => storedHour[0] === hour)
  if (keptHour !== undefined && uploaded === 0 && downloaded === 0) return null
  const addedHour: typeof StoredHour.Type = [hour, (keptHour?.[1] ?? 0) + uploaded, (keptHour?.[2] ?? 0) + downloaded]
  return {
    hours: [...month.hours.filter((storedHour) => storedHour[0] !== hour), addedHour].sort((left, right) =>
      left[0] - right[0]
    )
  }
}

/**
 * The last 24 hours, oldest first, the hour of `now` last, one nothing was kept for at zero. None
 * while no hour of them was kept.
 */
export const lastDayOf = (months: ReadonlyArray<Hours>, now: number): Option.Option<ReadonlyArray<TransferHour>> => {
  const currentHour = hourOf(now)
  const keptHours = new Map(months.flatMap((month) => month.hours).map((hour) => [hour[0], hour] as const))
  const hours = Array.from({ length: shownHours }, (_, index): TransferHour => {
    const at = currentHour - (shownHours - 1 - index) * hourMs
    const hour = keptHours.get(at)
    return { at, uploadedBytes: hour?.[1] ?? 0, downloadedBytes: hour?.[2] ?? 0 }
  })
  return hours.some((hour) => keptHours.has(hour.at)) ? Option.some(hours) : Option.none()
}

/** A client's counters, when its answer gives both. */
const countedBy = (transfer: Transfer) =>
  transfer.up_info_data === undefined || transfer.dl_info_data === undefined
    ? Option.none()
    : Option.some({ uploaded: transfer.up_info_data, downloaded: transfer.dl_info_data })

/**
 * The transfer readings (GLOSSARY), kept as home documents: what the home's download clients sent
 * and took, hour by hour, for good. Their counters are read every 5 minutes, and what they added
 * since goes to the hour of the read. Recording never fails: an offline home is skipped.
 */
export class TransferReadings extends Context.Service<TransferReadings, {
  /** Reads each download client's counters, and keeps what they added since their last read. */
  readonly record: Effect.Effect<void>
  /** The last 24 hours; none while no hour of them was kept. */
  readonly lastDay: Effect.Effect<Option.Option<ReadonlyArray<TransferHour>>>
}>()("quai/TransferReadings") {
  static readonly make = Effect.gen(function*() {
    const link = yield* HomeLink
    const reads = yield* HomeReads
    const store = yield* HomeDocuments
    const lock = yield* Semaphore.make(1)

    const month = (at: number) => Effect.map(store.get(readingsKey(at)), decodeOr(Month, { hours: [] }))

    /** The counters of the last read: this month's, or on its first hour the ones the month before ended with. */
    const countersBefore = (keptMonth: Month, at: number) =>
      keptMonth.counters !== undefined || monthOf(at - hourMs) === monthOf(at)
        ? Effect.succeed(keptMonth.counters ?? {})
        : Effect.map(month(at - hourMs), (monthBefore) => monthBefore.counters ?? {})

    const record = Effect.gen(function*() {
      const home = yield* link.home
      if (Option.isNone(home)) return
      const at = yield* Clock.currentTimeMillis
      const keptMonth = yield* month(at)
      const countersKnown = yield* countersBefore(keptMonth, at)
      const countersNow: Record<string, Counted> = { ...countersKnown }
      const addedBytes = { uploaded: 0, downloaded: 0 }
      let someAnswered = false
      for (const client of downloadClientsOf(home.value)) {
        const counted = Option.flatMap(yield* reads.read(client.transferRead), countedBy)
        if (Option.isNone(counted)) continue
        const by = addedBy(countersKnown[client.id], at, counted.value)
        addedBytes.uploaded += by.uploaded
        addedBytes.downloaded += by.downloaded
        countersNow[client.id] = [at, counted.value.uploaded, counted.value.downloaded]
        someAnswered = true
      }
      // No client that counts answered: no hour is kept, the tile draws none.
      if (!someAnswered) return
      const hours = withAdded(keptMonth, at, addedBytes.uploaded, addedBytes.downloaded)?.hours ?? keptMonth.hours
      yield* store.put(readingsKey(at), { hours, counters: countersNow })
    }).pipe(
      Effect.catch((error) => Effect.logDebug(`transfer readings not kept: ${inLanguage(error.message, "en")}`)),
      lock.withPermits(1)
    )

    const lastDay = Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const from = now - (shownHours - 1) * hourMs
      // The 24 hours are in this month, and the one before on its first day.
      const months = monthOf(from) === monthOf(now) ? [yield* month(now)] : [yield* month(from), yield* month(now)]
      return lastDayOf(months, now)
    }).pipe(
      // Hours that can't be read are no hours: the tile keeps its speeds and its counts.
      Effect.catch(() => Effect.succeed(Option.none<ReadonlyArray<TransferHour>>()))
    )

    return { record, lastDay }
  })

  /** Without its own loop: tests call `record` themselves. */
  static readonly layerWithoutLoop = Layer.effect(TransferReadings, TransferReadings.make)

  /** The counters are read every 5 minutes. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(TransferReadings), (readings) =>
      readings.record.pipe(
        Effect.catchCause((cause) => Effect.logError("transfer readings not kept", cause)),
        Effect.repeat(Schedule.spaced("5 minutes")),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(TransferReadings.layerWithoutLoop))
}
