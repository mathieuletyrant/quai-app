import type { HomeProtocol } from "@quai/api"
import type { Apns, ApnsError } from "@quai/domain/push/Apns.ts"
import { type Plain, plainRequest } from "@quai/domain/push/PlainNotification.ts"
import { Clock, Effect, Result } from "effect"

/** One iPhone to notify, by its notification token alone. */
export type OfflineRecipient = HomeProtocol.OfflineRecipients["recipients"][number]

export const Timing = {
  /**
   * A home gone this long is offline for its iPhones: past a restart of its server, an update, a
   * router starting again, the hosted Cloud's short drops and its releases, which cut every link.
   */
  offlineMs: 30 * 60_000,
  /** This long after its iPhones were told, a home still offline is forgotten, its recipients with it. */
  keptMs: 24 * 60 * 60_000,
  /** How often the Cloud looks for the homes gone long enough. */
  sweepMs: 60_000
} as const

const offlineMinutes = Timing.offlineMs / 60_000

const offlineNotice: Plain = {
  title: "Quai Home is offline",
  body: `No answer for ${offlineMinutes} minutes, so no alerts until it's back. Check your server.`,
  thread: "offline"
}

const backNotice: Plain = {
  title: "Quai Home is back",
  body: "Alerts and Live Activities work again.",
  thread: "offline"
}

/** What the Cloud holds of one home, to say that it is offline. */
interface Watched {
  readonly recipients: ReadonlyArray<OfflineRecipient>
  /** Since when it is disconnected; null while it is linked. */
  readonly goneSince: number | null
  /** The iPhones told that it is offline; null until they are. */
  readonly told: ReadonlyArray<OfflineRecipient> | null
}

/**
 * The iPhones to notify when a home's Quai Home is offline, and when it's back: one notification
 * each per outage. In memory only: lost when the Cloud restarts, each Quai Home says its own again
 * once it links, and an outage going on then is never said, nor its end.
 */
export const makeOfflineNotices = (apns: Apns["Service"]) => {
  const homes = new Map<string, Watched>()

  /** Sends one notification to each: those Apple took it for. None is tried again: a late one would say what's over. */
  const notify = (recipients: ReadonlyArray<OfflineRecipient>, notice: Plain) =>
    Effect.gen(function*() {
      const sent = yield* Effect.forEach(
        recipients,
        (recipient) =>
          apns.send(plainRequest({ apnsEnvironment: recipient.environment, token: recipient.deviceToken }, notice))
            .pipe(
              Effect.tapError((error: ApnsError) => Effect.logWarning(`"${notice.title}" not sent: ${error.reason}`)),
              Effect.result
            ),
        { concurrency: 4 }
      )
      return recipients.filter((_, index) => Result.isSuccess(sent[index]!))
    })

  return {
    /** The iPhones this linked home says to notify. */
    recipients: (homeId: string, recipients: ReadonlyArray<OfflineRecipient>) =>
      void homes.set(homeId, { recipients, goneSince: null, told: null }),
    disconnected: (homeId: string, at: number) => {
      const home = homes.get(homeId)
      if (home !== undefined) homes.set(homeId, { ...home, goneSince: at })
    },
    /**
     * Linked again, from this call on (a drop right after counts as a new one); the effect tells the
     * iPhones told that it was offline that it's back.
     */
    connected: (homeId: string): Effect.Effect<void> => {
      const home = homes.get(homeId)
      if (home === undefined) return Effect.void
      // Its recipients stand until it says them again: it may drop before.
      homes.set(homeId, { ...home, goneSince: null, told: null })
      return Effect.asVoid(notify(home.told ?? [], backNotice))
    },
    /** Tells the iPhones of the homes gone for `Timing.offlineMs`, and forgets those told `Timing.keptMs` ago. */
    sweep: Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      for (const homeId of [...homes.keys()]) {
        // As it stands now: it may be back since the sweep began, while another's iPhones were being told.
        const home = homes.get(homeId)
        if (home === undefined || home.goneSince === null) continue
        const goneMs = now - home.goneSince
        if (home.told !== null) {
          if (goneMs >= Timing.offlineMs + Timing.keptMs) homes.delete(homeId)
          continue
        }
        if (goneMs < Timing.offlineMs) continue
        const telling = { ...home, told: home.recipients }
        homes.set(homeId, telling)
        const told = yield* notify(home.recipients, offlineNotice)
        // Back while its iPhones were being told: `connected` took it from there.
        if (homes.get(homeId) === telling) homes.set(homeId, { ...telling, told })
        yield* Effect.logInfo(`home ${homeId} offline: ${told.length} of ${home.recipients.length} iPhones told`)
      }
    })
  }
}
