import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { StoragePeriod } from "./Storage.ts"

/**
 * A tracker Quai can read a ratio from (GLOSSARY: Tracker), by its adapter's id: `c411`,
 * `theoldschool`. Not a closed list: adding a tracker is adding its adapter in the domain
 * (`packages/domain/src/trackers`), the contract stays.
 */
export const TrackerId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/)).annotate({
  identifier: "TrackerId"
})
export type TrackerId = typeof TrackerId.Type

/** One ratio reading: the account's ratio at that hour. */
export const RatioReading = Schema.Struct({
  /** Epoch milliseconds. */
  at: Schema.Finite,
  ratio: Schema.Finite
}).annotate({ identifier: "RatioReading" })
export type RatioReading = typeof RatioReading.Type

/** Why the ratio couldn't be read last time, and since when it can't. */
export const RatioNotRead = Schema.Struct({
  /** "Key refused", "C411 answered HTTP 500", "Unreachable". */
  reason: Schema.String,
  /** Epoch milliseconds: the first failure of the streak. */
  since: Schema.Finite
}).annotate({ identifier: "RatioNotRead" })
export type RatioNotRead = typeof RatioNotRead.Type

/** One tracker on the Trackers screen, over the period asked. */
export const TrackerRatio = Schema.Struct({
  tracker: TrackerId,
  /** "The Old School". */
  name: Schema.String,
  /** Its last reading's; absent before the first. */
  ratio: Schema.optionalKey(Schema.Finite),
  /** Bytes, at the last reading, when the tracker gives them. */
  uploadedBytes: Schema.optionalKey(Schema.Finite),
  downloadedBytes: Schema.optionalKey(Schema.Finite),
  /** GLOSSARY: Freeleech, at the last reading; absent when the tracker doesn't say. */
  freeleech: Schema.optionalKey(Schema.Boolean),
  /** Epoch milliseconds of the last reading. */
  readAt: Schema.optionalKey(Schema.Finite),
  /** The last read failed: the ratio, if any, is older. */
  notRead: Schema.optionalKey(RatioNotRead),
  /** Oldest first: hourly on 7 and 30 days, one a day (its last) beyond. */
  readings: Schema.Array(RatioReading)
}).annotate({ identifier: "TrackerRatio" })
export type TrackerRatio = typeof TrackerRatio.Type

export const Trackers = Schema.Struct({
  period: StoragePeriod,
  /** The trackers followed (a key set in Quai Home's console), in Prowlarr's priority order (1 first), then those Prowlarr doesn't rank. */
  trackers: Schema.Array(TrackerRatio)
}).annotate({ identifier: "Trackers" })
export type Trackers = typeof Trackers.Type

/** The trackers' ratio readings (GLOSSARY), for the app's Trackers tile and screen. */
export class TrackersGroup extends HttpApiGroup.make("trackers")
  .add(
    HttpApiEndpoint.get("trackers", "/trackers", {
      query: { period: Schema.optionalKey(StoragePeriod) },
      success: Trackers
    })
      .annotate(OpenApi.Identifier, "getTrackers")
      .middleware(DeviceAuth)
  )
  .middleware(HomeRequired)
  .prefix("/api")
{}
