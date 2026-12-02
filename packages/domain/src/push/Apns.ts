import type { ApnsEnvironment, PushSettings } from "@quai/api"
import { Context, Data, type Effect } from "effect"

export class ApnsError extends Data.TaggedError("ApnsError")<{
  readonly status: number | null
  readonly reason: string
  /** APNs says the token (or the channel) is gone for good: stop sending to it. */
  readonly tokenGone: boolean
}> {}

export interface ApnsRequest {
  /** A Live Activity's start, or a plain notification (an alert). Absent: a Live Activity. */
  readonly pushType?: "liveactivity" | "alert"
  readonly environment: ApnsEnvironment
  readonly deviceToken: string
  readonly body: object
  readonly priority: 5 | 10
}

/** A Live Activity's update or end, broadcast on the channel it started on. */
export interface BroadcastRequest {
  readonly environment: ApnsEnvironment
  readonly channelId: string
  readonly body: object
  readonly priority: 5 | 10
}

/**
 * What sends a home's pushes to APNs. The key is Quai Cloud's, never home data: the domain builds
 * each push and names the iPhone's token or the channel, and only says whether a key is there.
 */
export class Apns extends Context.Service<Apns, {
  readonly configured: Effect.Effect<boolean>
  /** What the console's Settings page shows: never the key itself. */
  readonly settings: PushSettings
  readonly send: (request: ApnsRequest) => Effect.Effect<void, ApnsError>
  readonly broadcast: (request: BroadcastRequest) => Effect.Effect<void, ApnsError>
  /** A new channel, for one Live Activity to start on: its id. */
  readonly openChannel: (environment: ApnsEnvironment) => Effect.Effect<string, ApnsError>
  readonly closeChannel: (environment: ApnsEnvironment, channelId: string) => Effect.Effect<void, ApnsError>
}>()("quai/Apns") {}
