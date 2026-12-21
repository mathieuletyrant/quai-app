import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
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

/** One ratio reading: the account's ratio at that hour, and its bonus points when the tracker gives them. */
export const RatioReading = Schema.Struct({
  /** Epoch milliseconds. */
  at: Schema.Finite,
  ratio: Schema.Finite,
  /** GLOSSARY: Bonus points; absent when the tracker doesn't say, and before Quai kept them. */
  bonusPoints: Schema.optionalKey(Schema.Finite)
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

/**
 * GLOSSARY: Indexer state, as Prowlarr says it. `failing`: left out after failures, since
 * `failingSince` and until `leftOutUntil` (epoch milliseconds).
 */
export const IndexerState = Schema.Struct({
  state: Schema.Literals(["works", "failing", "disabled"]),
  failingSince: Schema.optionalKey(Schema.Finite),
  leftOutUntil: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "IndexerState" })
export type IndexerState = typeof IndexerState.Type

/**
 * GLOSSARY: Standing. What a download did to the tracker's ratio: `paidBack`, it sent at least what
 * it took; `owing`, less; `free`, it took nothing counted (a cross-seed, its files on the disk).
 */
export const DownloadStanding = Schema.Literals(["paidBack", "owing", "free"]).annotate({
  identifier: "DownloadStanding"
})
export type DownloadStanding = typeof DownloadStanding.Type

/** One of a tracker's downloads (GLOSSARY: Tracker downloads), as its download client counts it. */
export const TrackerDownload = Schema.Struct({
  /** Its download id: the torrent's hash, lowercase. */
  hash: Schema.String,
  /** As the download client names it: the release. */
  name: Schema.String,
  /** Epoch milliseconds it was added to the download client. */
  addedAt: Schema.Finite,
  /** Bytes of its files. */
  sizeBytes: Schema.Finite,
  /** Bytes taken from peers: what the tracker counts against the ratio. */
  downloadedBytes: Schema.Finite,
  /** Bytes sent to peers. */
  uploadedBytes: Schema.Finite,
  standing: DownloadStanding,
  /** Its own ratio, sent over taken; absent when free. */
  ratio: Schema.optionalKey(Schema.Finite),
  /** GLOSSARY: Owed. What it still has to send to reach a ratio of 1; 0 unless owing. */
  owedBytes: Schema.Finite,
  /**
   * GLOSSARY: Ratio effect. What it did to the tracker's ratio when it was downloaded (negative);
   * absent when free, or when the tracker doesn't say what it counts.
   */
  ratioEffect: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "TrackerDownload" })
export type TrackerDownload = typeof TrackerDownload.Type

/** An indexer of Prowlarr without a ratio in Quai (GLOSSARY: Other indexers). */
export const OtherIndexer = Schema.Struct({
  /** Its id in Prowlarr. */
  id: Schema.Finite,
  /** As Prowlarr names it: "1337x". */
  name: Schema.String,
  /** What Prowlarr says it is; `usenet` whatever its privacy, as it has no ratio. Absent: it doesn't say. */
  kind: Schema.optionalKey(Schema.Literals(["public", "semiPrivate", "private", "usenet"])),
  /**
   * Why a private one has no ratio: `noKey`, only its key is missing in Quai Home's console;
   * `notSupported`, Quai can't read this tracker yet.
   */
  noRatio: Schema.optionalKey(Schema.Literals(["noKey", "notSupported"])),
  /** Absent: Prowlarr didn't say which indexers it leaves out. */
  indexerState: Schema.optionalKey(IndexerState),
  /**
   * GLOSSARY: Tracker downloads, newest first, for a private one whose site the torrents announce
   * to; absent without a download client, or while one didn't answer.
   */
  downloads: Schema.optionalKey(Schema.Array(TrackerDownload))
}).annotate({ identifier: "OtherIndexer" })
export type OtherIndexer = typeof OtherIndexer.Type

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
  /** GLOSSARY: Bonus points, at the last reading, when the tracker gives them. */
  bonusPoints: Schema.optionalKey(Schema.Finite),
  /** What its seeds earn an hour, as the tracker says it (V3X); absent when it doesn't. */
  bonusPointsPerHour: Schema.optionalKey(Schema.Finite),
  /** How many torrents the account seeds, at the last reading, when the tracker counts them. */
  seeding: Schema.optionalKey(Schema.Finite),
  /** Epoch milliseconds of the last reading. */
  readAt: Schema.optionalKey(Schema.Finite),
  /** The last read failed: the ratio, if any, is older. */
  notRead: Schema.optionalKey(RatioNotRead),
  /** The home's `lowRatio` threshold for it (`FixSettings.ratioThresholds`, else its own warning, else 1). */
  threshold: Schema.optionalKey(Schema.Finite),
  /** Its indexer is disabled in Prowlarr: Radarr and Sonarr don't download from it. */
  disabled: Schema.optionalKey(Schema.Boolean),
  /** Epoch milliseconds Quai disabled it (a `lowRatio` fix); absent when disabled by hand. */
  disabledAt: Schema.optionalKey(Schema.Finite),
  /** Its indexer's id in Prowlarr, for Test again; absent when Prowlarr has none or didn't answer. */
  indexerId: Schema.optionalKey(Schema.Finite),
  /** Its indexer's state; absent when Prowlarr has none or didn't say. */
  indexerState: Schema.optionalKey(IndexerState),
  /** Oldest first: hourly on 7 and 30 days, one a day (its last) beyond. */
  readings: Schema.Array(RatioReading),
  /**
   * GLOSSARY: Tracker downloads over the period, newest first; absent without a download client,
   * or while one didn't answer.
   */
  downloads: Schema.optionalKey(Schema.Array(TrackerDownload))
}).annotate({ identifier: "TrackerRatio" })
export type TrackerRatio = typeof TrackerRatio.Type

export const Trackers = Schema.Struct({
  period: StoragePeriod,
  /** The trackers followed (a key set in Quai Home's console), in Prowlarr's priority order (1 first), then those Prowlarr doesn't rank. */
  trackers: Schema.Array(TrackerRatio),
  /** Prowlarr's other indexers, in its priority order; absent when there is no Prowlarr, or it didn't answer. */
  otherIndexers: Schema.optionalKey(Schema.Array(OtherIndexer))
}).annotate({ identifier: "Trackers" })
export type Trackers = typeof Trackers.Type

/** Prowlarr refused or failed to enable an indexer, or its test failed: its answer, in its words. */
export class TrackerActionFailed extends Schema.TaggedError<TrackerActionFailed>()("TrackerActionFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/** The trackers' ratio readings (GLOSSARY), for the app's Trackers tile and screen. */
export class TrackersGroup extends HttpApiGroup.make("trackers")
  .add(
    HttpApiEndpoint.get("trackers", "/trackers", {
      query: {
        period: Schema.optionalKey(StoragePeriod),
        /**
         * Read now, as on a pull: Prowlarr's indexers and the download clients' torrents anew, and each
         * tracker's ratio again unless it was tried in the last 5 minutes. Otherwise answers up to a
         * minute old, and the ratios of the hour.
         */
        read: Schema.optionalKey(Schema.Literal("now"))
      },
      success: Trackers
    })
      .annotate(OpenApi.Identifier, "getTrackers")
      .middleware(DeviceAuth)
  )
  .add(
    // Any time, whatever its ratio: a tracker to use again before Ratio back says it's time.
    HttpApiEndpoint.post("enable", "/trackers/:tracker/enable", {
      params: { tracker: TrackerId },
      error: [TrackerActionFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "enableTrackerIndexer")
      .middleware(DeviceAuth)
  )
  .add(
    HttpApiEndpoint.post("enableIndexer", "/indexers/:id/enable", {
      params: { id: Schema.FiniteFromString },
      error: [TrackerActionFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "enableIndexer")
      .middleware(DeviceAuth)
  )
  .add(
    // Every indexer is tested, as on the alerts; the answer is about this one.
    HttpApiEndpoint.post("testIndexerAgain", "/indexers/:id/test-again", {
      params: { id: Schema.FiniteFromString },
      error: [TrackerActionFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "testIndexerAgain")
      .middleware(DeviceAuth)
  )
  .middleware(HomeRequired)
  .prefix("/api")
{}
