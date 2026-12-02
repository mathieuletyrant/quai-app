import type { ApnsEnvironment } from "@quai/api"
import { type Apns, ApnsError } from "@quai/domain/push/Apns.ts"
import { Effect } from "effect"

/**
 * The channels one home may hold open at once. APNs keeps at most 10,000 per app, for every home
 * this Cloud serves: no home may take them all. A few iPhones following a few downloads, a playback
 * and the day's releases stay far under it; past it a Live Activity doesn't start, and its iPhone
 * is notified once the download is ready.
 */
export const maxChannelsPerHome = 32

export const Timing = {
  /** A home gone this long left its channels open: the Cloud closes them (no Live Activity outlives 12 hours). */
  abandonedMs: 12 * 60 * 60_000
} as const

/** One channel a home holds, as the Cloud closes it. */
export interface HeldChannel {
  readonly homeId: string
  readonly channelId: string
  readonly environment: ApnsEnvironment
}

/**
 * The channels each home opened through this Cloud, in memory only: who holds which, how many, and
 * since when a home is gone. Nothing of it is the home's data: it is how the Cloud shares APNs'
 * channels between homes. Lost on a restart: a home then claims its channels again by using them.
 */
export const makeChannelLedger = () => {
  const held = new Map<string, HeldChannel>()
  /** Since when each home with channels is disconnected. */
  const goneSince = new Map<string, number>()
  const countOf = (homeId: string) => [...held.values()].filter((channel) => channel.homeId === homeId).length

  return {
    /** Whether this home may open one more channel. */
    mayOpen: (homeId: string) => countOf(homeId) < maxChannelsPerHome,
    opened: (channel: HeldChannel) => void held.set(channel.channelId, channel),
    /**
     * Whether this home may broadcast on, or close, this channel: one it holds, or one this Cloud
     * doesn't know (opened before a restart), which it then holds. Never another home's.
     */
    claim: (channel: HeldChannel): boolean => {
      const holder = held.get(channel.channelId)
      if (holder !== undefined) return holder.homeId === channel.homeId
      held.set(channel.channelId, channel)
      return true
    },
    /** Closed with APNs, or gone there. */
    released: (channelId: string) => {
      const holder = held.get(channelId)
      held.delete(channelId)
      if (holder !== undefined && countOf(holder.homeId) === 0) goneSince.delete(holder.homeId)
    },
    connected: (homeId: string) => void goneSince.delete(homeId),
    disconnected: (homeId: string, at: number) => {
      if (countOf(homeId) > 0) goneSince.set(homeId, at)
    },
    /** The channels of the homes gone for `Timing.abandonedMs` or longer. */
    abandoned: (now: number): ReadonlyArray<HeldChannel> =>
      [...held.values()].filter((channel) => {
        const since = goneSince.get(channel.homeId)
        return since !== undefined && now - since >= Timing.abandonedMs
      })
  }
}

export type ChannelLedger = ReturnType<typeof makeChannelLedger>

/**
 * APNs for one home that pushes without a Quai Cloud in front (the demo for App Review): the same
 * limit of channels a home has through the Cloud, so every iPhone paired to it can't drain APNs'.
 */
export const limitedToOneHome = (apns: Apns["Service"]): Apns["Service"] => {
  const ledger = makeChannelLedger()
  const home = "home"
  return {
    ...apns,
    openChannel: (environment) =>
      ledger.mayOpen(home)
        ? Effect.tap(apns.openChannel(environment), (channelId) =>
          Effect.sync(() => ledger.opened({ homeId: home, channelId, environment })))
        : Effect.fail(
          new ApnsError({
            status: null,
            reason: `too many channels open: at most ${maxChannelsPerHome} per home`,
            tokenGone: false
          })
        ),
    closeChannel: (environment, channelId) =>
      apns.closeChannel(environment, channelId).pipe(
        Effect.tap(() => Effect.sync(() => ledger.released(channelId))),
        Effect.tapError((error) => Effect.sync(() => error.tokenGone && ledger.released(channelId)))
      )
  }
}
