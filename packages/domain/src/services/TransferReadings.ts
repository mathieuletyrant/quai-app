import { inLanguage, type TransferHour } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Semaphore } from "effect"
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

const hourOf = (at: number) => Math.floor(at / hourMs) * hourMs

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
  const kept = month.hours.find((known) => known[0] === hour)
  if (kept !== undefined && uploaded === 0 && downloaded === 0) return null
  const added: typeof StoredHour.Type = [hour, (kept?.[1] ?? 0) + uploaded, (kept?.[2] ?? 0) + downloaded]
  return {
    hours: [...month.hours.filter((known) => known[0] !== hour), added].sort((left, right) => left[0] - right[0])
  }
}

/**
 * The last 24 hours, oldest first, the hour of `now` last, one nothing was kept for at zero. None
 * while no hour of them was kept.
 */
export const lastDayOf = (months: ReadonlyArray<Hours>, now: number): Option.Option<ReadonlyArray<TransferHour>> => {
  const last = hourOf(now)
  const kept = new Map(months.flatMap((month) => month.hours).map((hour) => [hour[0], hour] as const))
  const hours = Array.from({ length: shownHours }, (_, index): TransferHour => {
    const at = last - (shownHours - 1 - index) * hourMs
    const hour = kept.get(at)
    return { at, uploadedBytes: hour?.[1] ?? 0, downloadedBytes: hour?.[2] ?? 0 }
  })
  return hours.some((hour) => kept.has(hour.at)) ? Option.some(hours) : Option.none()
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
    const countersBefore = (kept: Month, at: number) =>
      kept.counters !== undefined || monthOf(at - hourMs) === monthOf(at)
        ? Effect.succeed(kept.counters ?? {})
        : Effect.map(month(at - hourMs), (before) => before.counters ?? {})

    const record = Effect.gen(function*() {
      const home = yield* link.home
      if (Option.isNone(home)) return
      const at = yield* Clock.currentTimeMillis
      const kept = yield* month(at)
      const known = yield* countersBefore(kept, at)
      const next: Record<string, Counted> = { ...known }
      const added = { uploaded: 0, downloaded: 0 }
      let read = false
      for (const client of downloadClientsOf(home.value.services)) {
        const counted = Option.flatMap(yield* reads.read(client.transferRead), countedBy)
        if (Option.isNone(counted)) continue
        const by = addedBy(known[client.service], at, counted.value)
        added.uploaded += by.uploaded
        added.downloaded += by.downloaded
        next[client.service] = [at, counted.value.uploaded, counted.value.downloaded]
        read = true
      }
      // No client that counts answered: no hour is kept, the tile draws none.
      if (!read) return
      const hours = withAdded(kept, at, added.uploaded, added.downloaded)?.hours ?? kept.hours
      yield* store.put(readingsKey(at), { hours, counters: next })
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
