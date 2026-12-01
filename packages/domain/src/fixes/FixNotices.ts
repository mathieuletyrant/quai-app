import { type Fix, type Fixes as FixList, FixKind, type FixService, type JournalNote } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Semaphore } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, toOffline } from "../home/HomeLink.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { type Plain, sendPlain } from "../push/PlainNotification.ts"
import { Fixes, hiddenIdOf, hiddenPrefix } from "./Fixes.ts"

/**
 * `notices/fixes`: which fixes Quai Home already knows of, a home document, so a restart notifies
 * nothing again. Not under `fixes/`, where what the user hid is kept and read as such.
 */
export const noticesKey = "notices/fixes"

/**
 * How often the To fix list is worked out while an iPhone wants a kind notified. One cadence for
 * every kind: the list is one computation over Radarr's, Sonarr's, Reclaimerr's and Cleanuparr's
 * reads (no source reads 30 days of grab history). Every 10 minutes: a planned deletion is days
 * ahead, a stuck removal one queue cleaning or more, an import blocked waits for someone; none needs
 * the minute, and the reads stay a handful an hour.
 */
export const checkEveryMs = 10 * 60_000

const dayMs = 24 * 3600_000

const KnownFix = Schema.Struct({ id: Schema.String, service: Schema.optionalKey(Schema.String) })

const Notices = Schema.Struct({
  /** The kinds wanted when the list was last worked out: a kind wanted since starts from what is there. */
  kinds: Schema.Array(FixKind),
  /** The fixes on the list then (and those hidden): one not seen again is forgotten. */
  known: Schema.Array(KnownFix),
  /** The planned deletions whose last day was notified. */
  reminded: Schema.Array(Schema.String),
  checkedAt: Schema.Number
})
export type Notices = typeof Notices.Type
const decodeNotices = Schema.decodeUnknownOption(Notices)

/** One notification to send: a new fix, or the last day of a planned deletion. */
export interface FixNotice {
  readonly fix: Fix
  readonly lastDay: boolean
}

const isLastDay = (fix: Fix, now: number) => fix.deletion !== undefined && fix.deletion.deletesAt * 1000 - now <= dayMs

/**
 * What a new reading of the To fix list notifies, and what is known after it. A fix is notified
 * once, when it first appears, if its kind was already wanted; a kind wanted since the last reading
 * (or the first reading) starts from what is there, without a word. A planned deletion is notified
 * again on its last day, once. What the user hid (`hidden`) is known: it says nothing when it shows
 * again. A fix of a service that couldn't be read is kept known until it is read again.
 */
export const noticesOf = (
  before: Notices | undefined,
  reading: {
    readonly list: FixList
    /** The fixes the user hid, from their documents. */
    readonly hidden: ReadonlyArray<string>
    /** The kinds an iPhone wants. */
    readonly wanted: ReadonlyArray<FixKind>
    readonly now: number
  }
): { readonly notices: ReadonlyArray<FixNotice>; readonly next: Notices } => {
  const { hidden, list, now, wanted } = reading
  const known = new Set((before?.known ?? []).map((fix) => fix.id))
  const reminded = new Set(before?.reminded ?? [])
  const wantedBefore = new Set(before?.kinds ?? [])
  const unavailable = new Set<string>(list.unavailable)
  const notices: Array<FixNotice> = []
  const remindedNext: Array<string> = []
  for (const fix of list.items) {
    const lastDay = isLastDay(fix, now)
    const watched = wanted.includes(fix.kind) && wantedBefore.has(fix.kind)
    if (watched && !known.has(fix.id)) notices.push({ fix, lastDay })
    else if (watched && lastDay && !reminded.has(fix.id)) notices.push({ fix, lastDay: true })
    if (lastDay) remindedNext.push(fix.id)
  }
  const listed = new Set(list.items.map((fix) => fix.id))
  const carried = (before?.known ?? []).filter((fix) =>
    !listed.has(fix.id) && fix.service !== undefined && unavailable.has(fix.service)
  )
  return {
    notices,
    next: {
      kinds: [...wanted],
      known: [
        ...list.items.map((fix) => ({ id: fix.id, service: fix.service })),
        ...carried,
        ...hidden.filter((id) => !listed.has(id)).map((id) => ({ id }))
      ],
      reminded: remindedNext,
      checkedAt: now
    }
  }
}

const dayOf = (deletesAtMs: number, now: number) => {
  const days = Math.ceil((deletesAtMs - now) / dayMs)
  if (days <= 0) return "today"
  if (days === 1) return "tomorrow"
  return `in ${days} days`
}

const kindLabels: Record<FixKind, string> = {
  importBlocked: "Import blocked",
  plannedDeletion: "Planned deletion",
  stuckRemoval: "Stuck removal",
  noSource: "No source",
  notMonitored: "Not monitored",
  lowRatio: "Low ratio",
  ratioBack: "Ratio back"
}

/**
 * A notice as the notification says it: "Dune will be deleted in 7 days" for a planned deletion
 * ("tomorrow" on its last day), else "Import blocked · Dune"; the fix's reason under it.
 */
export const noticeText = ({ fix }: FixNotice, now: number): { readonly title: string; readonly body: string } => {
  const deletion = fix.deletion
  if (deletion !== undefined) {
    const verb = deletion.operation === "move" ? "moved" : "deleted"
    return { title: `${fix.title} will be ${verb} ${dayOf(deletion.deletesAt * 1000, now)}`, body: fix.reason }
  }
  return { title: `${kindLabels[fix.kind]} · ${fix.title}`, body: fix.reason }
}

/** Fixes whose notification has buttons: the category the app declares for them. */
const categories: Partial<Record<FixKind, string>> = { plannedDeletion: "fix.plannedDeletion" }

/**
 * A fix's notification: its text, the To fix list when tapped, and for a planned deletion Keep and
 * Let it go, which act on that fix without opening the app.
 */
export const noticePlain = (notice: FixNotice, now: number): Plain => {
  const category = categories[notice.fix.kind]
  return {
    ...noticeText(notice, now),
    thread: `fix.${notice.fix.kind}`,
    open: "fixes",
    ...(category === undefined ? {} : { category, fix: notice.fix.id })
  }
}

/** The journal's line for a fix notified: "To fix · Import blocked · Dune". */
export const noticeNote = (notice: FixNotice, now: number): JournalNote => ({
  level: "info",
  source: notice.fix.service as FixService,
  kind: "fix.found",
  text: `To fix · ${noticeText(notice, now).title}`,
  title: notice.fix.title
})

/**
 * The fixes notified (Settings → To fix in the app): Quai Home works out the To fix list on its own,
 * every `checkEveryMs` while an iPhone that can be notified wants a kind, and sends each new fix to
 * the iPhones that want its kind, once. Tapping one opens the To fix list.
 */
export class FixNotices extends Context.Service<FixNotices, {
  /** Works the list out if it's time and an iPhone wants a kind; never fails (offline: next time). */
  readonly check: Effect.Effect<void>
}>()("quai/FixNotices") {
  static readonly make = Effect.gen(function*() {
    const fixes = yield* Fixes
    const devices = yield* Devices
    const documents = yield* HomeDocuments
    const journal = yield* Journal
    const apns = yield* Apns
    const lock = yield* Semaphore.make(1)

    const stored = Effect.map(
      Effect.mapError(documents.get(noticesKey), toOffline),
      (doc) => Option.getOrUndefined(Option.flatMap(doc, decodeNotices))
    )
    const hiddenIds = Effect.map(
      Effect.mapError(documents.list(hiddenPrefix), toOffline),
      (docs) => docs.flatMap((doc) => Option.toArray(Option.fromNullishOr(hiddenIdOf(doc.key))))
    )

    const notify = (notice: FixNotice, now: number) =>
      Effect.gen(function*() {
        const recipients = yield* devices.fixRecipients(notice.fix.kind)
        yield* journal.log(noticeNote(notice, now))
        yield* sendPlain({ apns, devices, journal }, recipients, noticePlain(notice, now))
      })

    const check = Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      // A kind the home doesn't watch is off the list: watched again, it starts from what is there.
      const { watched } = yield* fixes.settings
      const wanted = (yield* devices.fixesWanted).filter((kind) => watched.includes(kind))
      const before = yield* stored
      if (wanted.length === 0) {
        // Remembered as wanting nothing: a kind wanted or watched again starts from what is there.
        if (before !== undefined && before.kinds.length > 0) {
          yield* Effect.mapError(documents.put(noticesKey, { ...before, kinds: [] }), toOffline)
        }
        return
      }
      if (before !== undefined && now - before.checkedAt < checkEveryMs) return
      const hidden = yield* hiddenIds
      const list = yield* fixes.list
      const { next, notices } = noticesOf(before, { list, hidden, wanted, now })
      yield* Effect.mapError(documents.put(noticesKey, next), toOffline)
      yield* Effect.forEach(notices, (notice) => notify(notice, now), { discard: true })
    })).pipe(
      Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`fixes not checked: ${error.message}`))
    )

    return { check }
  })

  /** Without its own loop: tests call `check` themselves. */
  static readonly layerWithoutLoop = Layer.effect(FixNotices, FixNotices.make)

  /** Checked every minute; `check` works the list out every `checkEveryMs`. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(FixNotices), (notices) =>
      notices.check.pipe(
        Effect.catchCause((cause) => Effect.logError("fixes not checked", cause)),
        Effect.repeat(Schedule.spaced("1 minute")),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(FixNotices.layerWithoutLoop))
}
