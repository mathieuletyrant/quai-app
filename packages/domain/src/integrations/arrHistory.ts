import type { JournalSource } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { FlowEvent } from "../flows/Events.ts"
import type { WebhookService } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import type { Journal } from "../journal/Journal.ts"
import { epochSeconds, importedEvent, qualityName } from "./arr.ts"
import { eventFeed } from "./EventFeed.ts"
import { readSnapshot, type Watcher, watchOf } from "./Integration.ts"

/**
 * Radarr's and Sonarr's history, read in place of their webhook (GLOSSARY: No webhook): while a
 * service has no webhook to Quai Home, its latest history rows are read every minute, and a grab or
 * an import found there is the event its webhook would have sent. Later than the webhook by up to
 * that minute, and without what the history doesn't say: a title added (no Searching step), one
 * deleted, an import that waits for someone, a file's size (no disk mark).
 */

/** One row of `GET /api/v3/history`, with `includeMovie` (Radarr) or `includeSeries` + `includeEpisode` (Sonarr). */
export const HistoryRecord = Schema.Struct({
  id: Schema.Number,
  date: Schema.String,
  /** `grabbed`, `downloadFolderImported`, and others Quai doesn't follow. */
  eventType: Schema.String,
  /** The download's id: a torrent's hash. Absent for what no download made (a file renamed). */
  downloadId: Schema.optional(Schema.NullOr(Schema.String)),
  /** The release's name. */
  sourceTitle: Schema.optional(Schema.NullOr(Schema.String)),
  quality: Schema.optional(Schema.Unknown),
  data: Schema.optional(Schema.NullOr(Schema.Struct({ indexer: Schema.optional(Schema.NullOr(Schema.String)) }))),
  movie: Schema.optional(Schema.Struct({
    title: Schema.String,
    tmdbId: Schema.Number,
    imdbId: Schema.optional(Schema.NullOr(Schema.String))
  })),
  series: Schema.optional(Schema.Struct({
    title: Schema.String,
    tvdbId: Schema.Number,
    tmdbId: Schema.optional(Schema.NullOr(Schema.Number)),
    imdbId: Schema.optional(Schema.NullOr(Schema.String))
  })),
  episode: Schema.optional(Schema.Struct({ seasonNumber: Schema.Number, episodeNumber: Schema.Number }))
})
export type HistoryRecord = typeof HistoryRecord.Type

export const HistoryPage = Schema.Struct({ records: Schema.Array(HistoryRecord) })

/** How many rows are read: more than a season pack's grab and its imports between two reads. */
export const historyPageSize = 100

/** How often the history is read while it stands in for the webhook. */
export const historyEverySeconds = 60

export const historyWatchId = (service: WebhookService) => `history:${service}`

/** Whether a watch is a service's history, read instead of its webhook. */
export const isHistoryWatch = (watchId: string) => watchId.startsWith("history:")

/** A service's latest history rows, newest first, each with its title. */
export const historyRead = <S extends WebhookService>(
  service: S
): Read<typeof HistoryPage.Type> & { readonly service: S } => ({
  service,
  path: `/api/v3/history?page=1&pageSize=${historyPageSize}&sortKey=date&sortDirection=descending` +
    (service === "radarr" ? "&includeMovie=true" : "&includeSeries=true&includeEpisode=true"),
  schema: HistoryPage
})

/** The webhook event a history row stands for: a grab, an import, or none Quai follows. */
export const webhookEventOf = (record: Pick<HistoryRecord, "eventType">): "Grab" | "Download" | undefined =>
  record.eventType === "grabbed" ? "Grab" : record.eventType === importedEvent ? "Download" : undefined

/** What a grab's row says of its release, as the webhook says it. */
export const releaseOf = (record: HistoryRecord) => {
  const quality = qualityName(record.quality)
  const indexer = record.data?.indexer ?? undefined
  const releaseTitle = record.sourceTitle ?? undefined
  return {
    ...(indexer === undefined ? {} : { indexer }),
    ...(releaseTitle === undefined ? {} : { releaseTitle }),
    ...(quality === undefined ? {} : { quality })
  }
}

/**
 * Whether a service's history is read in place of its webhook now: it has none to Quai Home, and a
 * flow that follows downloads is on.
 */
export const readsHistory = (
  context: Parameters<Watcher["watches"]>[0],
  service: WebhookService
): boolean =>
  (context.noWebhook ?? []).includes(service) &&
  context.flows.some((flow) => flow.enabled && flow.subject === "media")

/**
 * The watcher that reads a service's history in place of its webhook: each grab and import taken
 * once, oldest first, as the events `eventsOf` reads the rows not taken yet into. After a restart
 * it goes on from the journal's last grab or import of that service (the last hour, without one).
 */
export const historyWatcher = (
  journal: Journal["Service"],
  service: WebhookService,
  eventsOf: (rows: ReadonlyArray<HistoryRecord>) => ReadonlyArray<FlowEvent>
): Watcher => {
  const feed = eventFeed(journal, {
    source: service satisfies JournalSource,
    kinds: ["media.grabbed", "media.imported"]
  })
  const read = historyRead(service)
  return {
    watches: (context) =>
      readsHistory(context, service) ? [watchOf(historyWatchId(service), read, historyEverySeconds)] : [],
    read: (snapshot) =>
      Effect.gen(function*() {
        const page = yield* readSnapshot(read, snapshot)
        if (Option.isNone(page)) return []
        const followed = page.value.records.flatMap((record) => {
          const at = epochSeconds(record.date)
          return webhookEventOf(record) === undefined || at === undefined
            ? []
            : [{ id: String(record.id), at: at * 1000, record }]
        })
        return eventsOf((yield* feed.fresh(followed)).map((event) => event.record))
      })
  }
}
