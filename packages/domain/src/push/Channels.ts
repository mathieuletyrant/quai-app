import type { DeviceId, HomeOffline } from "@quai/api"
import { Clock, Context, Effect, Layer } from "effect"
import { Devices, type OpenedChannel, type PushTarget } from "../home/Devices.ts"
import { Apns, type ApnsError } from "./Apns.ts"

export const Timing = {
  /**
   * No Live Activity outlives this (iOS ends one after 8 hours and takes it off the Lock Screen 4
   * hours later), so neither does its channel: one whose end never came (Quai Home stopped meanwhile)
   * closes then.
   */
  lifetimeMs: 12 * 60 * 60_000
} as const

/**
 * Whether a channel is due to close with APNs: its Live Activity is over (ended and off screen,
 * or swiped away), or it is older than any Live Activity can be.
 */
export const isDue = (channel: OpenedChannel, now: number) =>
  (channel.closesAt !== null && channel.closesAt <= now) || now - channel.openedAt >= Timing.lifetimeMs

/**
 * The channels Live Activities start on: one per Live Activity on one iPhone, opened with APNs for
 * its start, its updates and end broadcast on it, closed once it is over. APNs keeps at most 10,000
 * per app, for every home Quai Cloud serves: none is left open.
 */
export class Channels extends Context.Service<Channels, {
  /**
   * Opens a channel and has `start` start the Live Activity on it: kept for this iPhone's activity
   * once Apple took the start, closed at once when it didn't.
   */
  readonly startOn: <E>(
    target: PushTarget,
    activityKey: string,
    start: (channelId: string) => Effect.Effect<void, E>
  ) => Effect.Effect<void, E | ApnsError | HomeOffline>
  /** Closes with APNs the channels that are due; one APNs didn't close is tried again next time. */
  readonly sweep: Effect.Effect<void>
  /** Closes every channel of an iPhone about to be unpaired. */
  readonly closeAllOf: (deviceId: DeviceId) => Effect.Effect<void>
}>()("quai/Channels") {
  static readonly layer = Layer.effect(
    Channels,
    Effect.gen(function*() {
      const apns = yield* Apns
      const devices = yield* Devices

      /** Closes one channel with APNs and forgets it; one APNs no longer knows is forgotten too. */
      const close = (channel: OpenedChannel) =>
        apns.closeChannel(channel.apnsEnvironment, channel.channelId).pipe(
          Effect.catchTag("ApnsError", (error) =>
            error.tokenGone
              ? Effect.void
              : Effect.andThen(
                Effect.logDebug(`channel ${channel.channelId} not closed: ${error.reason}`),
                Effect.fail(error)
              )),
          Effect.andThen(devices.forgetChannel(channel.channelId)),
          Effect.ignore
        )

      const closeWhere = (due: (channel: OpenedChannel, now: number) => boolean) =>
        Effect.gen(function*() {
          if (!(yield* apns.configured)) return
          const now = yield* Clock.currentTimeMillis
          const channels = (yield* devices.channels).filter((channel) => due(channel, now))
          yield* Effect.forEach(channels, close, { concurrency: 4, discard: true })
        }).pipe(Effect.catchTag("HomeOffline", (error) => Effect.logDebug(`channels not swept: ${error.message}`)))

      return {
        startOn: (target, activityKey, start) =>
          Effect.gen(function*() {
            const channelId = yield* apns.openChannel(target.apnsEnvironment)
            // Not kept, it would never be closed: closed now, the Live Activity started or not.
            const closeIt = Effect.ignore(apns.closeChannel(target.apnsEnvironment, channelId))
            yield* start(channelId).pipe(Effect.tapError(() => closeIt))
            yield* devices.openedChannel(target.deviceId, activityKey, channelId).pipe(Effect.tapError(() => closeIt))
          }),
        sweep: closeWhere(isDue),
        closeAllOf: (deviceId) => closeWhere((channel) => channel.deviceId === deviceId)
      }
    })
  )
}
