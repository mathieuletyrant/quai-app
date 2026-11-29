import type { HomeOffline, HomeProtocol, ServiceControl } from "@quai/api"
import { Effect, Option } from "effect"
import { radarrQueue } from "../fixes/movies.ts"
import { sonarrQueue } from "../fixes/series.ts"
import type { HomeReads } from "../home/HomeReads.ts"
import { strikesRead } from "../integrations/cleanuparr.ts"
import { jellyfinSummary, playingFrom, sessionsRead } from "../integrations/jellyfin.ts"
import { indexerControls, indexersRead, indexersSummary, indexerStatusRead } from "../integrations/prowlarr.ts"
import { downloadsPaused, qbittorrentSummary, speed, torrentsRead, transferRead } from "../integrations/qbittorrent.ts"
import { libraryMovie, radarrMoviesRead } from "../integrations/radarr.ts"
import { candidatesRead } from "../integrations/reclaimerr.ts"
import { pendingRead } from "../integrations/seerr.ts"
import { librarySeries, sonarrSeriesRead } from "../integrations/sonarr.ts"
import * as ControlId from "./ControlId.ts"

/** What the Services screen says of a service that answered. */
export interface Figures {
  readonly summary?: string
  readonly attention: boolean
  readonly controls: ReadonlyArray<ServiceControl>
  readonly controlsTitle?: string
  /** Its part of the Home tile's line, when it has one. */
  readonly glance?: string
}

type Reads = HomeReads["Service"]
/** A service's figures, read now; None when it didn't answer. */
type FiguresOf = (reads: Reads, now: number) => Effect.Effect<Option.Option<Figures>, HomeOffline>

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Only whether it answers: what other screens show of it isn't repeated (ADR 4). */
const answersOnly = (read: Parameters<Reads["read"]>[0]): FiguresOf => (reads) =>
  Effect.map(reads.read(read), Option.map((): Figures => ({ attention: false, controls: [] })))

/** "812 movies · 14 missing · 1 in queue": the titles, the wanted ones as the Library says, the queue. */
export const titlesSummary = (titles: string, wanted: number, queued: number) =>
  `${titles} · ${wanted} missing · ${queued} in queue`

const radarr: FiguresOf = (reads) =>
  Effect.map(
    Effect.all([reads.read(radarrMoviesRead), reads.read(radarrQueue)], { concurrency: "unbounded" }),
    ([movies, queue]) =>
      Option.map(Option.all([movies, queue]), ([movies, queue]): Figures => ({
        summary: titlesSummary(
          plural(movies.length, "movie", "movies"),
          movies.filter((movie) => libraryMovie(movie).status === "wanted").length,
          queue.records.length
        ),
        attention: false,
        controls: []
      }))
  )

const sonarr: FiguresOf = (reads) =>
  Effect.map(
    Effect.all([reads.read(sonarrSeriesRead), reads.read(sonarrQueue)], { concurrency: "unbounded" }),
    ([series, queue]) =>
      Option.map(Option.all([series, queue]), ([series, queue]): Figures => ({
        summary: titlesSummary(
          plural(series.length, "series", "series"),
          series.filter((one) => librarySeries(one).status === "wanted").length,
          queue.records.length
        ),
        attention: false,
        controls: []
      }))
  )

const prowlarr: FiguresOf = (reads, now) =>
  Effect.map(
    Effect.all([reads.read(indexersRead), reads.read(indexerStatusRead)], { concurrency: "unbounded" }),
    ([indexers, statuses]) =>
      Option.map(indexers, (indexers): Figures => {
        // Without the statuses, no indexer is known to be paused: the switches still show.
        const controls = indexerControls(indexers, Option.getOrElse(statuses, () => []), now)
        return { summary: indexersSummary(controls), attention: false, controls, controlsTitle: "Indexers" }
      })
  )

const qbittorrent: FiguresOf = (reads) =>
  Effect.map(
    Effect.all([reads.read(transferRead), reads.read(torrentsRead)], { concurrency: "unbounded" }),
    ([transfer, torrents]) =>
      Option.map(Option.all([transfer, torrents]), ([transfer, torrents]): Figures => {
        const { text, attention } = qbittorrentSummary(transfer, torrents)
        const paused = downloadsPaused(torrents)
        return {
          summary: text,
          attention,
          controls: [{ id: ControlId.pauseDownloads, label: "Pause every download", on: paused, onScreen: true }],
          glance: paused
            ? "qBittorrent paused"
            : `↓ ${speed(transfer.dl_info_speed)} · ↑ ${speed(transfer.up_info_speed)}`
        }
      })
  )

const jellyfin: FiguresOf = (reads) =>
  Effect.map(
    reads.read(sessionsRead),
    Option.map((sessions): Figures => {
      const playing = playingFrom(sessions).length
      return {
        summary: jellyfinSummary(sessions),
        attention: false,
        controls: [],
        ...(playing === 0 ? {} : { glance: `${playing} playing` })
      }
    })
  )

/**
 * Each service's figures and controls, in the order the Services screen lists them. Every one is
 * read now: one that didn't answer is said so, whatever its alert says.
 */
export const figuresOf: ReadonlyArray<readonly [HomeProtocol.HomeService, FiguresOf]> = [
  ["radarr", radarr],
  ["sonarr", sonarr],
  ["prowlarr", prowlarr],
  ["qbittorrent", qbittorrent],
  ["jellyfin", jellyfin],
  ["seerr", answersOnly(pendingRead)],
  ["reclaimerr", answersOnly(candidatesRead)],
  ["cleanuparr", answersOnly(strikesRead)]
]
