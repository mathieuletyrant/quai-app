import { DeviceId, inLanguage, type JournalNote, say, sayCount, type Share } from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { Devices } from "../home/Devices.ts"
import { HomeDocuments } from "../home/HomeLink.ts"
import { spotarrService } from "../integrations/spotarr.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { type Plain, sendPlain } from "../push/PlainNotification.ts"

/** Where Quai Home keeps the Shares it watches, so a restart neither forgets one nor notifies it twice. */
export const watchedSharesKey = "spotted/watched"

/**
 * How long a Share is watched at most: Spotarr's longest wait for an Identification (5 minutes),
 * and a minute's margin. Past it the watch stops, whatever Spotarr says.
 */
export const watchedForMs = 6 * 60_000

/**
 * How long after its last read of a Share the iPhone that shared it still follows it: it reads it
 * every 2 to 3 seconds, so three reads missed mean its sheet is closed.
 */
export const followedForMs = 10_000

/** A Share sent through Quai whose Identification runs, and the iPhone that shared it. */
const WatchedShare = Schema.Struct({
  id: Schema.String,
  deviceId: DeviceId,
  /** When it was sent through Quai, epoch milliseconds. */
  sharedAt: Schema.Number
})
export type WatchedShare = typeof WatchedShare.Type

const Kept = Schema.Struct({ shares: Schema.Array(WatchedShare) })
const decodeKept = Schema.decodeUnknownOption(Kept)

/** Whether a Share's Identification ended: ready, no match or failed. */
export const hasEnded = (share: Pick<Share, "identification">) =>
  share.identification !== "queued" && share.identification !== "processing"

/** The names of the titles a Share's Identification spotted; none when it found nothing or failed. */
const spottedNames = (share: Pick<Share, "identification" | "candidates">) =>
  share.identification === "ready" ? share.candidates.map((candidate) => candidate.title.title) : []

/** "3 titles spotted", "1 title spotted", "Nothing spotted". */
const spottedCount = (names: ReadonlyArray<string>) => {
  if (names.length === 0) return say({ en: "Nothing spotted", fr: "Rien de repéré" })
  return sayCount(names.length, {
    en: ["1 title spotted", `${names.length} titles spotted`],
    fr: ["1 titre repéré", `${names.length} titres repérés`]
  })
}

/** The notification of an Identification that ended: "2 titles spotted", "Dune, Arrival · instagram.com". */
export const spottedNotification = (share: Pick<Share, "id" | "source" | "identification" | "candidates">): Plain => {
  const names = spottedNames(share)
  const body = [names.join(", "), share.source].filter((part) => part !== "").join(" · ")
  return {
    title: spottedCount(names),
    ...(body === "" ? {} : { body }),
    thread: "spotted",
    open: "share",
    share: { id: share.id, source: share.source }
  }
}

/** "a link from instagram.com", "a link" for a Share whose source Spotarr doesn't say. */
const linkFrom = (source: string) =>
  source === ""
    ? say({ en: "a link", fr: "un lien" })
    : say({ en: `a link from ${source}`, fr: `un lien (${source})` })

const aLink = () => say({ en: "A link", fr: "Un lien" })

/** The journal's line of a Share sent: "Julie's iPhone shared a link from instagram.com". */
export const sharedNote = (share: Pick<Share, "source">, deviceName: string): JournalNote => ({
  level: "info",
  source: spotarrService,
  kind: "spotted.shared",
  text: say({
    en: `${deviceName} shared ${linkFrom(share.source)}`,
    fr: `${deviceName} a partagé ${linkFrom(share.source)}`
  }),
  headline: share.source === "" ? aLink() : share.source,
  subline: say({ en: "Shared", fr: "Partagé" }),
  deviceName
})

/** The journal's line of an Identification that ended: "Spotarr spotted 2 titles in a link from instagram.com: Dune, Arrival". */
export const identifiedNote = (
  share: Pick<Share, "source" | "identification" | "candidates" | "error">
): JournalNote => {
  const names = spottedNames(share)
  const link = linkFrom(share.source)
  const spotted = names.length === 0
    ? say({ en: `Spotarr spotted nothing in ${link}`, fr: `Spotarr n'a rien repéré dans ${link}` })
    : sayCount(names.length, {
      en: [`Spotarr spotted 1 title in ${link}`, `Spotarr spotted ${names.length} titles in ${link}`],
      fr: [`Spotarr a repéré 1 titre dans ${link}`, `Spotarr a repéré ${names.length} titres dans ${link}`]
    })
  const failed = share.identification === "failed"
  // The titles' names, or Spotarr's own words for what failed.
  const why = names.length > 0 ? names.join(", ") : failed ? share.error ?? "" : ""
  return {
    level: failed ? "warn" : "info",
    source: spotarrService,
    kind: "spotted.identified",
    text: why === "" ? spotted : say({ en: `${spotted}: ${why}`, fr: `${spotted}\u00a0: ${why}` }),
    headline: share.source === "" ? aLink() : share.source,
    subline: spottedCount(names)
  }
}

/**
 * The Shares Quai Home watches (GLOSSARY: Watch): those sent through Quai, while their
 * Identification runs, each with the iPhone that shared it. When one ends, that iPhone is notified,
 * unless it still follows the Share and read the result itself. Kept in Quai Home's documents only
 * until then. Never fails: a home offline or a refused push is logged.
 */
export class WatchedShares extends Context.Service<WatchedShares, {
  /** The Shares watched now, as last read from Quai Home's documents. */
  readonly now: () => ReadonlyArray<WatchedShare>
  /** A Share sent through Quai: logged, and watched while its Identification runs. */
  readonly sent: (share: Share, by: { readonly id: DeviceId; readonly name: string }) => Effect.Effect<void>
  /**
   * An iPhone read a Share. The one that shared it follows it; once it read the result, its screen
   * showed it: the watch ends without a notification.
   */
  readonly readBy: (deviceId: DeviceId, share: Share) => Effect.Effect<void>
  /**
   * An iPhone read Spotted, the list: of the Shares it shared, it follows those the list shows
   * still `identifying`; those it shows `ended` get no notification. A Share the list doesn't
   * show says nothing: its iPhone saw neither.
   */
  readonly listReadBy: (
    deviceId: DeviceId,
    shown: { readonly identifying: ReadonlySet<string>; readonly ended: ReadonlySet<string> }
  ) => Effect.Effect<void>
  /** Spotarr's answer for a watched Share, as the watch read it; `"unknown"`: it has no such Share anymore. */
  readonly answered: (id: string, answer: Share | "unknown") => Effect.Effect<void>
  /** The Share was deleted through Quai: nothing left to watch. */
  readonly deleted: (id: string) => Effect.Effect<void>
  /** Every heartbeat: notifies what its iPhone stopped following, and stops the watches that lasted too long. */
  readonly tick: Effect.Effect<void>
}>()("quai/WatchedShares") {
  static readonly layer = Layer.effect(
    WatchedShares,
    Effect.gen(function*() {
      const documents = yield* HomeDocuments
      const devices = yield* Devices
      const apns = yield* Apns
      const journal = yield* Journal
      const lock = yield* Semaphore.make(1)
      /** By Share id. */
      const watched = new Map<string, WatchedShare>()
      /** When the iPhone that shared last read each Share. Not kept: after a restart, it reads as not following. */
      const lastRead = new Map<string, number>()
      /** The Identifications that ended while their iPhone still followed them: notified if it stops before reading the result. */
      const ended = new Map<string, Share>()
      /** The Shares whose end the list showed their iPhone before the watch read it. */
      const shownEnded = new Set<string>()
      let loaded = false

      /** What Quai Home kept, read once it answers. */
      const load = Effect.gen(function*() {
        if (loaded) return
        const doc = yield* Effect.option(documents.get(watchedSharesKey))
        if (Option.isNone(doc)) return
        loaded = true
        const kept = Option.getOrUndefined(Option.flatMap(doc.value, decodeKept))
        for (const share of kept?.shares ?? []) if (!watched.has(share.id)) watched.set(share.id, share)
      })

      /** Written only once what was kept has been read: never over it. */
      const save = Effect.suspend(() =>
        loaded ? Effect.ignore(documents.put(watchedSharesKey, { shares: [...watched.values()] })) : Effect.void
      )

      const changing = <A>(change: Effect.Effect<A>) => Semaphore.withPermits(lock, 1)(Effect.andThen(load, change))

      /** Forgets a Share, in Quai Home's documents too. */
      const forget = (id: string) =>
        Effect.suspend(() => {
          lastRead.delete(id)
          ended.delete(id)
          shownEnded.delete(id)
          return watched.delete(id) ? save : Effect.void
        })

      /** The notification, to the iPhone that shared, if it allowed notifications and didn't turn Spotted off. */
      const notify = (deviceId: DeviceId, share: Share) =>
        Effect.gen(function*() {
          const preferences = yield* devices.preferences(deviceId)
          if (preferences.spotted === false) return
          const recipient = yield* devices.notificationRecipient(deviceId)
          if (Option.isNone(recipient)) return
          yield* sendPlain({ apns, devices, journal }, [recipient.value], spottedNotification(share))
        }).pipe(Effect.catchTag("HomeOffline", (error) =>
          Effect.logWarning(`spotted not notified: ${inLanguage(error.message, "en")}`)))

      /**
       * A watched Share's Identification ended. Forgotten first, then logged and notified: a Quai
       * Home that restarts in between notifies nothing rather than twice.
       */
      const end = (share: WatchedShare, result: Share, shown: boolean) =>
        Effect.gen(function*() {
          yield* forget(share.id)
          yield* journal.log(identifiedNote(result))
          if (!shown) yield* notify(share.deviceId, result)
        })

      /** Whether the iPhone that shared read the Share recently enough to be following it still. */
      const followed = (share: WatchedShare, now: number) =>
        now - (lastRead.get(share.id) ?? share.sharedAt) <= followedForMs

      return {
        now: () => [...watched.values()],

        sent: (share, by) =>
          changing(Effect.gen(function*() {
            yield* journal.log(sharedNote(share, by.name))
            // Spotarr answered the result at once (a link that names its title): the iPhone has it in hand.
            if (hasEnded(share)) return yield* journal.log(identifiedNote(share))
            watched.set(share.id, { id: share.id, deviceId: by.id, sharedAt: yield* Clock.currentTimeMillis })
            yield* save
          })),

        readBy: (deviceId, share) =>
          changing(Effect.gen(function*() {
            const mine = watched.get(share.id)
            if (mine === undefined || mine.deviceId !== deviceId) return
            if (hasEnded(share)) return yield* end(mine, share, true)
            lastRead.set(share.id, yield* Clock.currentTimeMillis)
          })),

        listReadBy: (deviceId, shown) =>
          changing(Effect.gen(function*() {
            const now = yield* Clock.currentTimeMillis
            for (const share of [...watched.values()]) {
              if (share.deviceId !== deviceId) continue
              if (shown.identifying.has(share.id)) {
                lastRead.set(share.id, now)
                continue
              }
              if (!shown.ended.has(share.id)) continue
              const result = ended.get(share.id)
              // The list showed its end before the watch read it: remembered until the watch does.
              if (result === undefined) shownEnded.add(share.id)
              else yield* end(share, result, true)
            }
          })),

        answered: (id, answer) =>
          changing(Effect.gen(function*() {
            const share = watched.get(id)
            if (share === undefined) return
            // Deleted in Spotarr itself: nothing was spotted, and nothing is said.
            if (answer === "unknown") return yield* forget(id)
            if (!hasEnded(answer)) return
            if (shownEnded.has(id)) return yield* end(share, answer, true)
            if (followed(share, yield* Clock.currentTimeMillis)) ended.set(id, answer)
            else yield* end(share, answer, false)
          })),

        deleted: (id) => changing(forget(id)),

        tick: changing(Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          for (const share of [...watched.values()]) {
            const result = ended.get(share.id)
            if (result !== undefined) {
              if (!followed(share, now)) yield* end(share, result, false)
            } else if (now - share.sharedAt > watchedForMs) {
              yield* forget(share.id)
            }
          }
        }))
      }
    })
  )
}
