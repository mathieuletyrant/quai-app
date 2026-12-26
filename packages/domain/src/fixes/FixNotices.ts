import {
  type DeviceId,
  type Fix,
  type Fixes as FixList,
  FixKind,
  type FixService,
  type JournalNote,
  say
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments, toOffline } from "../home/HomeLink.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { type Plain, sendPlain } from "../push/PlainNotification.ts"
import { readFixSettings } from "./settings.ts"

/**
 * `notices/fixes`: which fixes Quai Home already knows of, a home document, so a restart notifies
 * nothing again. Not under `fixes/`, where what the user hid is kept and read as such.
 */
export const noticesKey = "notices/fixes"

const dayMs = 24 * 3600_000

const KnownFix = Schema.Struct({ id: Schema.String, service: Schema.optionalKey(Schema.String) })

const Notices = Schema.Struct({
  /** The kinds wanted when the list was last worked out: a kind wanted since starts from what is there. */
  kinds: Schema.Array(FixKind),
  /** The fixes on the list then (and those hidden): one not seen again is forgotten. */
  known: Schema.Array(KnownFix),
  /** The planned deletions whose last day was notified. */
  reminded: Schema.Array(Schema.String),
  /** Written until the list was worked out every minute; no longer read. */
  checkedAt: Schema.optionalKey(Schema.Number)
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
      reminded: remindedNext
    }
  }
}

/** Whether two notices hold the same: the kinds, the fixes known and those reminded. */
const sameNotices = (left: Notices, right: Notices) =>
  JSON.stringify([left.kinds, left.known, left.reminded]) === JSON.stringify([right.kinds, right.known, right.reminded])

const dayOf = (deletesAtMs: number, now: number) => {
  const days = Math.ceil((deletesAtMs - now) / dayMs)
  if (days <= 0) return say({ en: "today", fr: "aujourd'hui" })
  if (days === 1) return say({ en: "tomorrow", fr: "demain" })
  return say({ en: `in ${days} days`, fr: `dans ${days} jours` })
}

const kindLabels: Record<FixKind, string> = {
  importBlocked: say({ en: "Import blocked", fr: "Import bloqué" }),
  plannedDeletion: say({ en: "Planned deletion", fr: "Suppression prévue" }),
  stuckRemoval: say({ en: "Stuck removal", fr: "Retrait d'un téléchargement bloqué" }),
  noSource: say({ en: "No source", fr: "Aucune source" }),
  notMonitored: say({ en: "Not monitored", fr: "Non surveillé" }),
  lowRatio: say({ en: "Low ratio", fr: "Ratio bas" }),
  ratioBack: say({ en: "Ratio back", fr: "Ratio revenu" })
}

/**
 * A notice as the notification says it: "Dune will be deleted in 7 days" for a planned deletion
 * ("tomorrow" on its last day), else "Import blocked · Dune"; the fix's reason under it.
 */
export const noticeText = ({ fix }: FixNotice, now: number): { readonly title: string; readonly body: string } => {
  const planned = plannedText(fix, now)
  if (planned !== undefined) return { title: `${fix.title} ${planned}`, body: fix.reason }
  return { title: `${kindLabels[fix.kind]} · ${fix.title}`, body: fix.reason }
}

/** "will be deleted in 7 days", for a planned deletion. */
const plannedText = ({ deletion }: Fix, now: number) => {
  if (deletion === undefined) return undefined
  const day = dayOf(deletion.deletesAt * 1000, now)
  return deletion.operation === "move"
    ? say({ en: `will be moved ${day}`, fr: `sera déplacé ${day}` })
    : say({ en: `will be deleted ${day}`, fr: `sera supprimé ${day}` })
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
  text: say({ en: `To fix · ${noticeText(notice, now).title}`, fr: `À corriger · ${noticeText(notice, now).title}` }),
  headline: notice.fix.title,
  subline: say({
    en: `To fix · ${plannedText(notice.fix, now) ?? kindLabels[notice.fix.kind]}`,
    fr: `À corriger · ${plannedText(notice.fix, now) ?? kindLabels[notice.fix.kind]}`
  }),
  title: notice.fix.title,
  metadata: [{ label: say({ en: "Reason", fr: "Raison" }), value: notice.fix.reason }]
})

/**
 * The fixes notified (Settings → To fix in the app): each working out of the To fix list (`Fixes`,
 * every 2 minutes, after an action, on a pull) tells this what it lists, and each fix new on it goes to
 * the iPhones that want its kind, once. Tapping one opens the To fix list.
 */
export class FixNotices extends Context.Service<FixNotices, {
  /**
   * Notifies what a working out of the To fix list brings. `seenBy`: the iPhone that asked for it
   * (a pull, an action, the app reading a list too old), which sees what's new and isn't notified of
   * it. Never fails: offline, nothing is sent, and the next working out tells it.
   */
  readonly after: (reading: {
    readonly list: FixList
    /** The fixes the user hid, from their documents. */
    readonly hidden: ReadonlyArray<string>
    readonly seenBy?: DeviceId | undefined
  }) => Effect.Effect<void>
}>()("quai/FixNotices") {
  static readonly layer = Layer.effect(
    FixNotices,
    Effect.gen(function*() {
      const devices = yield* Devices
      const documents = yield* HomeDocuments
      const journal = yield* Journal
      const apns = yield* Apns
      const lock = yield* Semaphore.make(1)

      const stored = Effect.map(
        Effect.mapError(documents.get(noticesKey), toOffline),
        (doc) => Option.getOrUndefined(Option.flatMap(doc, decodeNotices))
      )

      const notify = (notice: FixNotice, now: number, seenBy: DeviceId | undefined) =>
        Effect.gen(function*() {
          const recipients = yield* devices.fixRecipients(notice.fix.kind)
          yield* journal.log(noticeNote(notice, now))
          yield* sendPlain(
            { apns, devices, journal },
            recipients.filter((recipient) => recipient.deviceId !== seenBy),
            noticePlain(notice, now)
          )
        })

      const after = ({ hidden, list, seenBy }: {
        readonly list: FixList
        readonly hidden: ReadonlyArray<string>
        readonly seenBy?: DeviceId | undefined
      }) =>
        Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          // A kind the home doesn't watch is off the list: watched again, it starts from what is there.
          const { watched } = yield* readFixSettings(documents)
          const wanted = (yield* devices.fixesWanted).filter((kind) => watched.includes(kind))
          const before = yield* stored
          const { next, notices } = noticesOf(before, { list, hidden, wanted, now })
          // Written when it changes: a list that stays as it is costs nothing at each working out.
          if (before === undefined || !sameNotices(before, next)) {
            yield* Effect.mapError(documents.put(noticesKey, next), toOffline)
          }
          yield* Effect.forEach(notices, (notice) => notify(notice, now, seenBy), { discard: true })
        })).pipe(
          Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`fixes not notified: ${error.message}`))
        )

      return { after }
    })
  )
}
