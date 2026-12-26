import { type HomeOffline, inLanguage, type JournalNote, say } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { dayOf, instantOf } from "../home/Day.ts"
import { Devices, type TodaysReleasesRecipient } from "../home/Devices.ts"
import { HomeDocuments, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { atItsOwnPace } from "../home/WorkedOutList.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { type Plain, sendPlain } from "../push/PlainNotification.ts"
import { releaseRows } from "../upcoming/Rows.ts"
import { dayReads, type DayRelease, dayReleases } from "./ReleaseDays.ts"

/**
 * `notices/releases`: the day each iPhone was last notified for, by iPhone, a home document, so a
 * restart notifies nothing again.
 */
export const noticesKey = "notices/releases"

const Notices = Schema.Record(Schema.String, Schema.String)
const decodeNotices = Schema.decodeUnknownOption(Notices)

export const Timing = {
  /** How often the iPhones' times are looked at. */
  everyMs: 60_000,
  /** Radarr or Sonarr not answering is asked again for this long, then the notification goes without it. */
  patienceMs: 10 * 60_000,
  /** Later than this after its time (Quai Home was off, the time was just chosen), the day's is skipped. */
  lateMs: 3600_000
} as const

/** The titles a notification names; the others are counted. */
export const namedAtMost = 5

/**
 * Today's releases as the notification says them: "Severance S02E10 is out today" for one title,
 * else "4 titles out today" and their names under it. Null when nothing is out.
 */
export const todaysReleasesPlain = (releases: ReadonlyArray<DayRelease>): Plain | null => {
  const names = releaseRows(releases.map((release) => ({ release, day: "" }))).map(({ episode, first }) =>
    episode === undefined ? first.title : `${first.title} ${episode}`
  )
  if (names.length === 0) return null
  const common = { thread: "releases.today", open: "upcoming" } as const
  if (names.length === 1) {
    return { ...common, title: say({ en: `${names[0]!} is out today`, fr: `${names[0]!} sort aujourd'hui` }) }
  }
  const left = names.length - namedAtMost
  const named = names.slice(0, namedAtMost).join(", ")
  return {
    ...common,
    title: say({ en: `${names.length} titles out today`, fr: `${names.length} titres sortent aujourd'hui` }),
    body: left > 0 ? say({ en: `${named} and ${left} more`, fr: `${named} et ${left} de plus` }) : named
  }
}

/** The journal's line: "Today's releases · 4 titles out today", their names on the app's second line. */
export const releasesNote = (notification: Plain): JournalNote => ({
  level: "info",
  source: "cloud",
  kind: "releases.today",
  text: say({ en: `Today's releases · ${notification.title}`, fr: `Sorties du jour · ${notification.title}` }),
  headline: notification.title,
  ...(notification.body === undefined ? {} : { subline: notification.body })
})

/**
 * Today's releases (GLOSSARY), notified: once a day, to each iPhone that asked for it, at the time
 * it chose, what Radarr and Sonarr have out that day, whether it already arrived or not. Nothing
 * out, nothing sent.
 */
export class TodaysReleases extends Context.Service<TodaysReleases, {
  /** Notifies the iPhones whose time has come. Never fails: offline, the next one may still do it. */
  readonly check: Effect.Effect<void>
}>()("quai/TodaysReleases") {
  /** Without its own loop: tests call `check` themselves. */
  static readonly layerWithoutLoop = Layer.effect(
    TodaysReleases,
    Effect.gen(function*() {
      const devices = yield* Devices
      const documents = yield* HomeDocuments
      const reads = yield* HomeReads
      const time = yield* HomeTime
      const journal = yield* Journal
      const apns = yield* Apns

      const stored = Effect.map(
        Effect.mapError(documents.get(noticesKey), toOffline),
        (doc) => Option.getOrElse(Option.flatMap(doc, decodeNotices), (): typeof Notices.Type => ({}))
      )

      const notify = (
        due: ReadonlyArray<TodaysReleasesRecipient>,
        day: { readonly today: string; readonly zone: string; readonly now: number },
        notified: typeof Notices.Type
      ): Effect.Effect<void, HomeOffline> =>
        Effect.gen(function*() {
          const { today, zone, now } = day
          const { episodes, movies } = dayReads(today, zone)
          const { unavailable, values } = yield* reads.all({ episodes, movies })
          const complete = unavailable.length === 0
          const recipients = complete
            ? due
            : due.filter(({ at }) => now >= instantOf(today, at, zone) + Timing.patienceMs)
          const releases = dayReleases(today, zone, {
            episodes: Option.getOrUndefined(values.episodes),
            movies: Option.getOrUndefined(values.movies)
          })
          const notification = todaysReleasesPlain(releases)
          // Nothing out, says a service, while the other didn't answer: it is asked again.
          if (recipients.length === 0 || (notification === null && !complete)) return
          // Kept before it's sent: stopped in between, one is missed rather than sent twice. Another day's go.
          const ofToday = Object.entries(notified).filter(([, notifiedDay]) => notifiedDay === today)
          yield* Effect.mapError(
            documents.put(
              noticesKey,
              Object.fromEntries([...ofToday, ...recipients.map(({ deviceId }) => [deviceId, today])])
            ),
            toOffline
          )
          if (notification === null) return
          yield* journal.log(releasesNote(notification))
          yield* sendPlain({ apns, devices, journal }, recipients, notification)
        })

      const check = Effect.gen(function*() {
        const wanting = yield* devices.todaysReleasesRecipients
        if (wanting.length === 0) return
        const now = yield* Clock.currentTimeMillis
        const zone = yield* time.zone
        const today = dayOf(now, zone)
        const timely = wanting.filter(({ at }) => {
          const since = now - instantOf(today, at, zone)
          return since >= 0 && since < Timing.lateMs
        })
        if (timely.length === 0) return
        const notified = yield* stored
        const due = timely.filter(({ deviceId }) => notified[deviceId] !== today)
        if (due.length > 0) yield* notify(due, { today, zone, now }, notified)
      }).pipe(
        Effect.catchTag(
          "HomeOffline",
          (error) => Effect.logDebug(`today's releases not notified: ${inLanguage(error.message, "en")}`)
        )
      )

      return { check }
    })
  )

  /** Looks at the iPhones' times every minute. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(
      Effect.service(TodaysReleases),
      ({ check }) => atItsOwnPace("today's releases", Timing.everyMs, check)
    )
  ).pipe(Layer.provideMerge(TodaysReleases.layerWithoutLoop))
}
