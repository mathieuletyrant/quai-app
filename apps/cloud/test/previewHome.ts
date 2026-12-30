import { fixKinds, said } from "@quai/api"
import type { MachineCounters } from "@quai/domain/home/HomeLink.ts"
import {
  arrHealthWatchId,
  prowlarrIndexerStatusWatchId,
  prowlarrIndexersWatchId
} from "@quai/domain/integrations/arrHealth.ts"
import { torrentsWatchId as watchIdOf } from "@quai/domain/integrations/downloadClients.ts"

const torrentsWatchId = watchIdOf("qbittorrent")
import type { SeerrListTitles } from "@quai/domain/integrations/seerrLists.ts"
import { machineBetween, withMeasured } from "@quai/domain/services/Machine.ts"
import { shownHours } from "@quai/domain/services/TransferReadings.ts"
import { hourMs } from "@quai/domain/storage/DiskReadings.ts"
import { Effect, Option } from "effect"
import { type FakeHome, type FakeHomeOptions, historySince, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"

/**
 * The home the preview server (and the demo home on demo.quai.stream) shows: the demo fixtures
 * (`fixtures/demo`: open movies by the Blender Foundation, made-up series; a poster each, the films'
 * own or one drawn with the title alone, all served by the site), dates moved to today.
 */

/** The fixtures were recorded around this day. The preview moves their dates to today. */
export const recordedDay = Date.parse("2026-11-20T00:00:00Z")
export const dayMs = 24 * 60 * 60 * 1000

const isoDate = /"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)"/g

/** A fixture with every ISO date moved by whole days, so "today" is today. */
const shifted = (path: string, days: number): Recording => {
  const text = JSON.stringify(fixture(path)).replace(isoDate, (_, date: string) => {
    const moved = new Date(Date.parse(date.endsWith("Z") ? date : `${date}Z`) + days * dayMs).toISOString()
    return `"${date.endsWith("Z") ? moved : moved.replace("Z", "")}"`
  })
  return { json: JSON.parse(text) }
}

/** Letters and digits only, lowercase: how the preview's lookups match a name. */
const bare = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "")

/** What the demo's *Search* finds, Radarr's and Sonarr's: Sintel and the others, whatever is typed. */
const searchFixtures = { radarr: "demo/radarr/movie-search.json", sonarr: "demo/sonarr/series-search.json" } as const

type Looked = { readonly title: string; readonly tvdbId?: number; readonly tmdbId?: number }

/**
 * A lookup (`?term=`): by id (`tvdb:422712`, `tmdb:90228`, adding a series), the search's title with
 * it; by a name one of the search's titles holds, the whole search, as Radarr or Sonarr find more
 * than the title typed; else the titles of `path` by that name (Free up space's posters).
 */
const lookedUp = (service: keyof typeof searchFixtures, path?: string): Recording => (call) => {
  const term = new URL(call.path, "http://home").searchParams.get("term") ?? ""
  const titles = (key: string) => fixture(key) as ReadonlyArray<Looked>
  const byId = /^(tvdb|tmdb):(\d+)$/.exec(term)
  if (byId !== null) {
    const id = Number(byId[2])
    return { json: titles(searchFixtures[service]).filter((title) => title[`${byId[1] as "tvdb" | "tmdb"}Id`] === id) }
  }
  const named = bare(term)
  const searched = named !== "" &&
    Object.values(searchFixtures).some((key) => titles(key).some((title) => bare(title.title).includes(named)))
  if (searched) return { json: titles(searchFixtures[service]) }
  return { json: path === undefined ? [] : titles(path).filter((title) => bare(title.title) === named) }
}

/**
 * A Seerr list's titles (GLOSSARY: Seerr list): what is to come when the call dates it, else the
 * popular ones. One page of each, as recorded.
 */
const seerrListed = (popular: string, upcoming: string): Recording => (call) => {
  const query = new URL(call.path, "http://home").searchParams
  const dated = query.has("primaryReleaseDateGte") || query.has("firstAirDateGte")
  const page = fixture(dated ? upcoming : popular) as SeerrListTitles
  return { json: { ...page, results: discovered(page.results, query) } }
}

/** What TMDB does for Seerr of the titles it lists: one genre's, those rated so or better, in the order asked. */
const discovered = (titles: SeerrListTitles["results"], query: URLSearchParams) => {
  const genre = query.get("genre")
  const kept = titles.filter((title) =>
    (genre === null || title.genreIds?.includes(Number(genre)) === true) &&
    (title.voteAverage ?? 0) >= Number(query.get("voteAverageGte") ?? 0)
  )
  const date = (title: (typeof titles)[number]) => title.releaseDate ?? title.firstAirDate ?? ""
  switch (query.get("sortBy")) {
    case "vote_average.desc":
      return kept.toSorted((left, right) => (right.voteAverage ?? 0) - (left.voteAverage ?? 0))
    case "primary_release_date.desc":
    case "first_air_date.desc":
      return kept.toSorted((left, right) => date(right).localeCompare(date(left)))
    default:
      return kept
  }
}

/** The demo's collections (GLOSSARY: Collection), by id: their movies there or free to add. */
const collections = {
  9100: "demo/seerr/collection.json",
  9101: "demo/seerr/collection-seasons.json",
  9102: "demo/seerr/collection-machines.json"
}

/** Radarr's lookup of one movie by its TMDB id (adding it): the search's movie, one of a collection's, a 404 for any other. */
const movieByTmdbId: Recording = (call) => {
  const tmdbId = Number(new URL(call.path, "http://home").searchParams.get("tmdbId"))
  const parts = Object.values(collections).flatMap((path) =>
    (fixture(path) as { readonly parts: ReadonlyArray<{ readonly id: number; readonly title: string }> }).parts
  )
  const movie = [
    ...fixture(searchFixtures.radarr) as ReadonlyArray<Looked>,
    ...parts.map(({ id, title }) => ({ title, tmdbId: id }))
  ].find((title) => title.tmdbId === tmdbId)
  return movie === undefined ? { status: 404, json: { message: "NotFound" } } : { json: movie }
}

/**
 * What answers a query by its parent (`?movieId=12`, `?seriesId=3`): the fixture's rows of that
 * parent, their dates moved to today.
 */
const ofParent = (path: string, parameter: "movieId" | "seriesId", days: number) => {
  const { json } = shifted(path, days) as { readonly json: ReadonlyArray<Record<string, unknown>> }
  return (call: { readonly path: string }) => {
    const id = Number(new URL(call.path, "http://home").searchParams.get(parameter))
    return { json: json.filter((row) => row[parameter] === id) }
  }
}

/** The whole library's history: its grabs, the imports a title's page reads title by title, and the last days' (the Downloaded tile). */
const previewHistory = (service: "radarr" | "sonarr", titleImports: string, days: number): Recording =>
  historySince(
    [`demo/${service}/history-since.json`, titleImports, `demo/${service}/history-imports.json`].flatMap((path) =>
      (shifted(path, days) as { readonly json: ReadonlyArray<{ readonly eventType: string }> }).json
    )
  )

/** The episodes of the library's series (`episodes-library.json`), and To fix's series 9 (`episodes.json`). */
const previewEpisodes = (days: number) => {
  const library = ofParent("demo/sonarr/episodes-library.json", "seriesId", days)
  return (call: { readonly path: string }) =>
    new URL(call.path, "http://home").searchParams.get("seriesId") === "9"
      ? { json: fixture("demo/sonarr/episodes.json") }
      : library(call)
}

interface PreviewTorrent {
  readonly hash: string
  readonly name: string
  readonly size: number
  readonly save_path: string
}
/** The torrents of titles in the library (a title's page shows them): `history-movie.json` and `history-series.json` name them. */
const libraryTorrents = fixture("demo/qbittorrent/torrents-library.json") as ReadonlyArray<PreviewTorrent>
/** The finished torrents: `torrents-real.json`, each with its one file, and the library's. */
const previewTorrents = [
  ...fixture("demo/qbittorrent/torrents-real.json") as ReadonlyArray<PreviewTorrent>,
  ...libraryTorrents
]
/**
 * The torrents, those of the demo's trackers added `days` later than recorded, as the rest of the
 * demo moves to today: each tracker's downloads fall in its last days.
 */
const previewTorrentsOn = (days: number) =>
  previewTorrents.map((torrent) => {
    const { added_on, tracker } = torrent as { readonly tracker?: string; readonly added_on?: number }
    if (tracker === undefined || added_on === undefined) return torrent
    return { ...torrent, added_on: added_on + days * dayMs / 1000 }
  })
/** The torrent that downloads: Big Buck Bunny, the one the watch's snapshots follow. */
export const previewDownloading = (fixture("demo/qbittorrent/torrents-info.json") as Array<object>).slice(0, 1)
/**
 * What qBittorrent lists: asked for the finished ones or for given hashes, the finished torrents;
 * asked for all (Transfers), the one that downloads too, so its counts agree with its speeds.
 */
const previewListedOn = (days: number) => (call: { readonly path: string }) => ({
  json: call.path.includes("?") ? previewTorrentsOn(days) : [...previewDownloading, ...previewTorrentsOn(days)]
})
/** Harbor Lights' files in a torrent of its seasons: 9 episodes, then 8. */
const harborFiles = (name: string) =>
  [[1, 9], [2, 8]].flatMap(([season, episodes]) =>
    name.includes(`S0${season}`)
      ? Array.from({ length: episodes! }, (_, index) => `Harbor.Lights.S0${season}E0${index + 1}.mkv`)
      : []
  )
/** A torrent's file, as qBittorrent names it under its save path: itself, or the .mkv in its folder. */
const fileNameOf = (name: string) => /\.mkv$/i.test(name) ? name : `${name}/${name}.mkv`
const fileNamesOf = (name: string) =>
  name.startsWith("Harbor.Lights.") ? harborFiles(name).map((file) => `${name}/${file}`) : [fileNameOf(name)]
const previewTorrentFiles = (call: { readonly path: string }) => {
  const hash = new URLSearchParams(call.path.split("?")[1]).get("hash")
  const torrent = previewTorrents.find((candidate) => candidate.hash === hash)
  if (torrent === undefined) return { status: 404 }
  const names = fileNamesOf(torrent.name)
  return { json: names.map((name) => ({ name, size: torrent.size / names.length })) }
}
/** What the demo home played (For you's "Because you watched"): a movie, no episode; else the library lookup. */
const previewJellyfinItems = (call: { readonly path: string }) => {
  const query = new URLSearchParams(call.path.split("?")[1])
  if (query.get("Filters") !== "IsPlayed") return { json: fixture("demo/jellyfin/items-movie.json") }
  return query.get("IncludeItemTypes") === "Movie"
    ? { json: fixture("demo/jellyfin/played-movies.json") }
    : { json: { Items: [] } }
}
/** The files only torrents hold (Free up space's screenshot): Agent 327, and Cosmos Laundromat with its cross-seed. */
const seededAlone: Readonly<Record<string, string>> = {
  "Agent.327.Operation.Barbershop.2017.MULTi.2160p.WEB.H265-DEMO.mkv": "agent-327",
  "Cosmos.Laundromat.2015.MULTi.1080p.WEB.H264-DEMO.mkv": "cosmos-laundromat",
  "Cosmos Laundromat.mkv": "cosmos-laundromat"
}
/** A library torrent's file on the disk: a movie's, or an episode's, the same one for each cross-seed. */
const libraryFileId = (file: string) => file.startsWith("Sintel") ? "sintel" : file.split("/").at(-1)!
const isLibraryTorrent = (torrent: PreviewTorrent) => libraryTorrents.includes(torrent)
/**
 * Quai Home's disk: those files linked by their torrents alone; every other one by the library too
 * (the library torrents' by two torrents and the library).
 */
const previewFiles: FakeHomeOptions["disk"] = Object.fromEntries(previewTorrents.flatMap((torrent) => {
  const alone = seededAlone[torrent.name]
  const links = alone === undefined ? 2 : Object.values(seededAlone).filter((id) => id === alone).length
  return fileNamesOf(torrent.name).map((file) => [
    `${torrent.save_path}/${file}`,
    isLibraryTorrent(torrent) ? { id: libraryFileId(file), links: 3 } : { id: alone ?? torrent.hash, links }
  ])
}))

/** A language as Bazarr says it. */
const subtitlesIn = (code2: string) => ({ code2, forced: false, hi: false })
/** Sintel: Spanish beside its file, for the hearing impaired, German missing. */
const previewBazarrMovies = (call: { readonly path: string }) => {
  const radarrId = Number(new URL(call.path, "http://home").searchParams.get("radarrid[]"))
  const sintel = { radarrId, subtitles: [{ ...subtitlesIn("es"), hi: true }], missing_subtitles: [subtitlesIn("de")] }
  return { json: { data: radarrId === 57 ? [sintel] : [] } }
}
/** Every series: English beside each episode, but the seventh of a season and after, where it is missing. */
const previewBazarrEpisodes = (call: { readonly path: string }) => {
  const seriesId = Number(new URL(call.path, "http://home").searchParams.get("seriesid[]"))
  const episodes = fixture("demo/sonarr/episodes-library.json") as ReadonlyArray<
    { readonly id: number; readonly seriesId: number; readonly episodeNumber: number }
  >
  const english = [subtitlesIn("en")]
  return {
    json: {
      data: episodes.filter((episode) => episode.seriesId === seriesId).map(({ episodeNumber, id }) =>
        episodeNumber < 7
          ? { sonarrEpisodeId: id, subtitles: english, missing_subtitles: [] }
          : { sonarrEpisodeId: id, subtitles: [], missing_subtitles: english }
      )
    }
  }
}

/** Every route the preview's Quai Home answers. */
export const previewRoutes = (days: number): Readonly<Record<string, Recording>> => ({
  "bazarr GET /api/system/status": "bazarr/status.json",
  "bazarr GET /api/movies": previewBazarrMovies,
  "bazarr GET /api/episodes": previewBazarrEpisodes,
  "bazarr PATCH /api/movies/subtitles": { status: 204 },
  "bazarr PATCH /api/episodes/subtitles": { status: 204 },
  "spotarr POST /api/spotarr.v1.SpotarrService/GetStatus": "spotarr/status.json",
  "spotarr POST /api/spotarr.v1.SpotarrService/ListCandidates": "demo/spotarr/candidates.json",
  "spotarr POST /api/spotarr.v1.SpotarrService/GetShare": "demo/spotarr/share.json",
  "gluetun GET /v1/vpn/status": "gluetun/vpn-status-running.json",
  "gluetun GET /v1/publicip/ip": "gluetun/publicip.json",
  "gluetun GET /v1/portforward": "gluetun/portforward.json",
  "radarr GET /api/v3/movie": "demo/radarr/movies.json",
  "radarr GET /api/v3/diskspace": "demo/radarr/diskspace.json",
  "radarr GET /api/v3/rootfolder": "demo/radarr/rootfolder.json",
  "sonarr GET /api/v3/series": "demo/sonarr/series.json",
  "sonarr GET /api/v3/diskspace": "demo/sonarr/diskspace.json",
  "sonarr GET /api/v3/rootfolder": "demo/sonarr/rootfolder.json",
  "radarr GET /api/v3/queue": shifted("demo/radarr/queue.json", days),
  "radarr GET /api/v3/wanted/missing": "demo/radarr/wanted-missing.json",
  "radarr GET /api/v3/history/since": previewHistory("radarr", "demo/radarr/history-movie.json", days),
  "radarr GET /api/v3/release": "demo/radarr/release.json",
  "radarr GET /api/v3/manualimport": "demo/radarr/manualimport.json",
  "radarr GET /api/v3/calendar": shifted("demo/radarr/calendar.json", days),
  // Free up space's posters, and the Search: Agent 327 and Cosmos Laundromat are found; Open House
  // and Half Light, not (their symbol).
  "radarr GET /api/v3/movie/lookup": lookedUp("radarr", "demo/radarr/movie-lookup.json"),
  "sonarr GET /api/v3/series/lookup": lookedUp("sonarr"),
  "radarr GET /api/v3/movie/lookup/tmdb": movieByTmdbId,
  // Add: said done, and the library stays as it is (the demo is one home for everyone).
  "radarr POST /api/v3/movie": { status: 201, json: { id: 9001 } },
  "sonarr POST /api/v3/series": { status: 201, json: { id: 9001 } },
  // What a title is added with.
  "radarr GET /api/v3/qualityprofile": "demo/radarr/qualityprofile.json",
  "sonarr GET /api/v3/qualityprofile": "demo/sonarr/qualityprofile.json",
  // Edit's and the add sheet's Tags.
  "radarr GET /api/v3/tag": { json: [{ id: 1, label: "family" }, { id: 2, label: "4k" }] },
  "sonarr GET /api/v3/tag": { json: [{ id: 1, label: "family" }, { id: 2, label: "anime" }] },
  "sonarr GET /api/v3/queue": shifted("demo/sonarr/queue.json", days),
  "sonarr GET /api/v3/wanted/missing": "demo/sonarr/wanted-missing.json",
  "sonarr GET /api/v3/history/since": previewHistory("sonarr", "demo/sonarr/history-series.json", days),
  "sonarr GET /api/v3/release": "demo/sonarr/release.json",
  "sonarr GET /api/v3/manualimport": "demo/sonarr/manualimport.json",
  "sonarr GET /api/v3/episode": previewEpisodes(days),
  // A title's page: its files' quality and languages.
  "radarr GET /api/v3/moviefile": ofParent("demo/radarr/moviefile.json", "movieId", days),
  "sonarr GET /api/v3/episodefile": ofParent("demo/sonarr/episodefile.json", "seriesId", days),
  // And its torrents: what its files were imported from.
  "radarr GET /api/v3/history/movie": ofParent("demo/radarr/history-movie.json", "movieId", days),
  "sonarr GET /api/v3/history/series": ofParent("demo/sonarr/history-series.json", "seriesId", days),
  // Delete: said done, and every title stays (the demo is one home for everyone).
  ...Object.fromEntries([12, 48, 51, 56, 57].map((id) => [`radarr DELETE /api/v3/movie/${id}`, { json: {} }])),
  ...Object.fromEntries([3, 7, 11, 13].map((id) => [`sonarr DELETE /api/v3/series/${id}`, { json: {} }])),
  "sonarr PUT /api/v3/series/editor": { json: {} },
  "sonarr POST /api/v3/seasonpass": { json: {} },
  // The Monitor switches (a series' and its next seasons' go to the editor above): taken, and each stays as recorded.
  "radarr PUT /api/v3/movie/editor": { json: {} },
  "sonarr PUT /api/v3/episode/monitor": { status: 202, json: [] },
  "sonarr DELETE /api/v3/episodefile/bulk": { json: {} },
  "qbittorrent POST /api/v2/torrents/delete": { json: {} },
  // Transfers' Pause and Resume: taken, the recorded torrents staying as they are.
  "qbittorrent POST /api/v2/torrents/stop": { json: {} },
  "qbittorrent POST /api/v2/torrents/start": { json: {} },
  ...Object.fromEntries([32, 42, 43].map((id) => [`seerr DELETE /api/v1/media/${id}`, { status: 204 }])),
  // Search now, To fix's searches and a release grabbed: taken, nothing comes of them.
  "radarr POST /api/v3/release": { json: {} },
  "sonarr POST /api/v3/release": { json: {} },
  "radarr POST /api/v3/command": { json: { id: 1, status: "queued" } },
  "sonarr POST /api/v3/command": { json: { id: 1, status: "queued" } },
  "sonarr GET /api/v3/calendar": shifted("demo/sonarr/calendar.json", days),
  "reclaimerr GET /api/v1/candidates": shifted("demo/reclaimerr/candidates.json", days),
  // Its deletion task runs at 02:00: next, tomorrow's.
  "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates": {
    json: {
      ...(fixture("demo/reclaimerr/deletion-task.json") as object),
      next_run_at: new Date(recordedDay + (days + 1) * dayMs + 2 * 3600_000).toISOString()
    }
  },
  "seerr GET /api/v1/request": "demo/seerr/requests-pending.json",
  "seerr GET /api/v1/movie/516729": "demo/seerr/movie.json",
  "seerr GET /api/v1/tv/95396": "demo/seerr/tv.json",
  "seerr GET /api/v1/tv/90228": "demo/seerr/tv-second.json",
  // Title info and a person's page: Harbor Lights', Big Buck Bunny's, Sintel's, and their creator's.
  "seerr GET /api/v1/movie/693134": "demo/seerr/movie-library.json",
  "seerr GET /api/v1/movie/438631": {
    json: {
      ...fixture("demo/seerr/movie-library.json") as object,
      id: 438631,
      title: "Sintel",
      releaseDate: "2010-09-27",
      tagline: "She raised a dragon, and lost it.",
      relatedVideos: [{ site: "YouTube", key: "eRsGyueVLvQ", name: "Sintel", type: "Trailer" }],
      voteAverage: 7.8,
      mediaInfo: { id: 43, tmdbId: 438631, status: 5 }
    }
  },
  ...Object.fromEntries(Object.entries(collections).map(([id, path]) => [`seerr GET /api/v1/collection/${id}`, path])),
  "seerr GET /api/v1/movie/438631/recommendations": "demo/seerr/recommendations.json",
  "seerr GET /api/v1/movie/693134/recommendations": "demo/seerr/recommendations.json",
  "seerr GET /api/v1/tv/95396/recommendations": "demo/seerr/recommendations.json",
  // For you: the recommendations for what the home watched and added last.
  "seerr GET /api/v1/movie/1084199/recommendations": "demo/seerr/recommendations-latest.json",
  "seerr GET /api/v1/movie/1311031/recommendations": "demo/seerr/recommendations-latest.json",
  "seerr GET /api/v1/movie/587807/recommendations": "demo/seerr/recommendations.json",
  // The ideas' genres, named: For you is filtered by them.
  "seerr GET /api/v1/genres/movie": "demo/seerr/genres-movie.json",
  "seerr GET /api/v1/genres/tv": "demo/seerr/genres-tv.json",
  // The Seerr lists: its five fixed rows and the genres (each with a title), the others disabled.
  "seerr GET /api/v1/settings/discover": "demo/seerr/discover-settings.json",
  "seerr GET /api/v1/discover/trending": "demo/seerr/discover-trending.json",
  "seerr GET /api/v1/discover/movies": seerrListed(
    "demo/seerr/discover-movies.json",
    "demo/seerr/discover-movies-upcoming.json"
  ),
  "seerr GET /api/v1/discover/tv": seerrListed("demo/seerr/discover-tv.json", "demo/seerr/discover-tv-upcoming.json"),
  "seerr GET /api/v1/person/7001": "demo/seerr/person.json",
  "seerr GET /api/v1/person/7001/combined_credits": "demo/seerr/person-credits.json",
  "seerr GET /api/v1/user": "demo/seerr/users.json",
  "seerr POST /api/v1/request": { status: 201, json: fixture("demo/seerr/request-created.json") },
  "cleanuparr GET /api/strikes": shifted("demo/cleanuparr/strikes.json", days),
  "cleanuparr GET /api/configuration/queue_cleaner": "demo/cleanuparr/queue-cleaner.json",
  "cleanuparr GET /api/queue-rules/stall": "demo/cleanuparr/stall-rules.json",
  "cleanuparr GET /api/queue-rules/slow": "demo/cleanuparr/slow-rules.json",
  "cleanuparr GET /api/jobs/QueueCleaner": shifted("demo/cleanuparr/job-queue-cleaner.json", days),
  "cleanuparr GET /api/events": shifted("demo/cleanuparr/events-removed.json", days),
  "cleanuparr GET /api/configuration/download_cleaner": "demo/cleanuparr/download-cleaner.json",
  "cleanuparr GET /api/jobs/DownloadCleaner": shifted("demo/cleanuparr/job-download-cleaner.json", days),
  "radarr GET /api/v3/config/mediamanagement": "demo/radarr/mediamanagement.json",
  "sonarr GET /api/v3/config/mediamanagement": "demo/radarr/mediamanagement.json",
  // The download's progress in Activity comes from the watch's snapshots below.
  "qbittorrent GET /api/v2/torrents/info": previewListedOn(days),
  "qbittorrent GET /api/v2/torrents/files": previewTorrentFiles,
  "qbittorrent GET /api/v2/transfer/info": () => ({
    json: {
      ...(fixture("demo/qbittorrent/transfer-info.json") as object),
      dl_info_data: previewCounted(Date.now()).downloaded,
      up_info_data: previewCounted(Date.now()).uploaded
    }
  }),
  "radarr GET /api/v3/health": { json: [] },
  "sonarr GET /api/v3/health": { json: [] },
  "prowlarr GET /api/v1/health": "demo/prowlarr/health.json",
  // What each service says of itself for its service tile: its version, and what Quai reads nowhere else.
  "radarr GET /api/v3/system/status": "radarr/system-status.json",
  "radarr GET /api/v3/update": "radarr/update.json",
  "sonarr GET /api/v3/system/status": { json: { version: "4.0.16.2944" } },
  "sonarr GET /api/v3/update": {
    json: [{ version: "4.0.16.2944", installed: true, installable: false, latest: true }]
  },
  "prowlarr GET /api/v1/system/status": { json: { version: "2.3.0.5236" } },
  "prowlarr GET /api/v1/update": {
    json: [{ version: "2.3.0.5236", installed: true, installable: false, latest: true }]
  },
  "qbittorrent GET /api/v2/app/version": { body: "v5.1.2" },
  "jellyfin GET /System/Info/Public": "jellyfin/system-info-public.json",
  "jellyfin GET /Items/Counts": "jellyfin/counts.json",
  "seerr GET /api/v1/status": "seerr/status.json",
  "seerr GET /api/v1/request/count": "seerr/request-count.json",
  "jellyfin GET /Sessions": { json: [] },
  "jellyfin GET /Items": previewJellyfinItems,
  // Its users: whom For you's watched titles are read for, and the viewers each iPhone can follow.
  "jellyfin GET /Users": "demo/jellyfin/users.json",
  // Its devices: the players a playback flow can follow.
  "jellyfin GET /Devices": "demo/jellyfin/devices.json",
  // Test again on the indexer alert: Prowlarr's test, then Radarr's and Sonarr's, pass; the recorded health stays as it is.
  "prowlarr POST /api/v1/indexer/testall": {
    json: [{ id: 1, isValid: true, isWarning: false, validationFailures: [] }]
  },
  "radarr POST /api/v3/indexer/testall": { json: [{ id: 1, isValid: true, isWarning: false, validationFailures: [] }] },
  "sonarr POST /api/v3/indexer/testall": { json: [{ id: 1, isValid: true, isWarning: false, validationFailures: [] }] }
})

/** The fixtures' media disk (`/downloads`, Radarr's and Sonarr's root folders). */
const previewDisk = {
  id: "d1800360124416",
  name: "Movies · Shows",
  holds: ["movies", "shows"],
  totalBytes: 1800360124416
}

/**
 * Forty days of hourly readings of the media disk, ending at the fixtures' free space, and what
 * changed it: imports drain it, a deletion, a seed cleanup and Free up space give some back, one gives nothing.
 */
export const storageHistory = (now: number): ReadonlyArray<readonly [string, unknown]> => {
  const hour = 3600_000
  const end = 759102349312
  const marks = [
    { daysAgo: 33, kind: "arrived", service: "radarr", title: "Sintel", detail: "Imported", bytes: 12e9 },
    {
      daysAgo: 26,
      kind: "arrived",
      service: "sonarr",
      title: "Harbor Lights S02",
      detail: said({ en: "8 episodes imported", fr: "8 épisodes importés" }),
      bytes: 18e9
    },
    {
      daysAgo: 19,
      kind: "gone",
      service: "reclaimerr",
      title: "Far Shore S07",
      detail: said({ en: "Deleted", fr: "Supprimé" }),
      bytes: 24e9,
      holds: "shows"
    },
    {
      daysAgo: 12,
      kind: "gone",
      service: "cleanuparr",
      title: "Big Buck Bunny",
      detail: said({ en: "Seed cleanup", fr: "Nettoyage des seeds" }),
      bytes: 0
    },
    {
      daysAgo: 6,
      kind: "arrived",
      service: "sonarr",
      title: "Paper Lanterns S04",
      detail: said({ en: "6 episodes imported", fr: "6 épisodes importés" }),
      bytes: 11e9
    },
    {
      daysAgo: 2,
      kind: "gone",
      service: "cleanuparr",
      title: "Northbound S03",
      detail: said({ en: "Seed cleanup", fr: "Nettoyage des seeds" }),
      bytes: 6e9
    },
    {
      daysAgo: 1,
      kind: "gone",
      service: "qbittorrent",
      title: "Caminandes (2013)",
      detail: said({ en: "Free up space", fr: "Libérer de l'espace" }),
      bytes: 4.1e9
    }
  ].map(({ daysAgo, ...mark }) => {
    const at = now - daysAgo * 24 * hour
    const holds = mark.service === "radarr" ? "movies" : mark.service === "sonarr" ? "shows" : undefined
    const { bytes, ...rest } = mark
    return {
      id: `${mark.kind}:preview:${daysAgo}`,
      at,
      ...rest,
      ...(bytes > 0 ? { bytes } : {}),
      ...(holds === undefined ? {} : { holds })
    }
  })
  // Backwards from now: an import costs its size before it, what's gone gives its size back.
  const readings: Array<[number, number]> = []
  let free = end
  for (let at = now - (now % hour); at > now - 40 * 24 * hour; at -= hour) {
    readings.unshift([at, free])
    free += 0.06e9
    for (const mark of marks) {
      if (mark.at >= at - hour && mark.at < at) free += mark.kind === "arrived" ? mark.bytes ?? 0 : -(mark.bytes ?? 0)
    }
  }
  const byMonth = new Map<string, Array<[number, number]>>()
  for (const reading of readings) {
    const month = new Date(reading[0]).toISOString().slice(0, 7)
    byMonth.set(month, [...(byMonth.get(month) ?? []), reading])
  }
  const marksByMonth = new Map<string, Array<typeof marks[number]>>()
  for (const mark of marks) {
    const month = new Date(mark.at).toISOString().slice(0, 7)
    marksByMonth.set(month, [...(marksByMonth.get(month) ?? []), mark])
  }
  return [
    [`storage/disks/${previewDisk.id}`, previewDisk],
    ...[...byMonth].map(([month, list]) =>
      [`storage/readings/${previewDisk.id}/${month}`, { readings: list }] as const
    ),
    ...[...marksByMonth].map(([month, list]) => [`storage/marks/${month}`, { marks: list }] as const)
  ]
}

/** Something going on: Big Buck Bunny downloading at 42 %. */
export const downloading = (home: FakeHome) =>
  Effect.gen(function*() {
    yield* home.webhook("radarr", fixture("demo/radarr/movie-added.json"))
    yield* home.webhook("radarr", fixture("demo/radarr/grab.json"))
    yield* home.snapshot(torrentsWatchId, previewDownloading)
  })

/** An indexer failing in Prowlarr, left out for the next 6 hours: an indexer alert on the Home, with its Test again. */
export const indexerFailing = (home: FakeHome, now: number) =>
  Effect.gen(function*() {
    yield* home.snapshot(arrHealthWatchId("radarr"), [])
    yield* home.snapshot(arrHealthWatchId("sonarr"), [])
    yield* home.snapshot(arrHealthWatchId("prowlarr"), fixture("demo/prowlarr/health.json"))
    yield* home.snapshot(prowlarrIndexersWatchId, previewIndexers)
    yield* home.snapshot(prowlarrIndexerStatusWatchId, previewIndexerStatuses(now))
  })

/**
 * The trackers the preview follows, the demo home's made-up ones (`demoTrackers`), and how their
 * sites answer: Old Reel refuses its key.
 */
export const previewTrackers = ["demo-aurora", "demo-lantern", "demo-oldreel"] as const

export const previewTrackerAnswer = (tracker: string) =>
  tracker === "demo-aurora"
    ? { json: { ratio: "2.41", uploaded: "4.38 TiB", downloaded: "1.82 TiB", seedbonus: "18240.00", seeding: 64 } }
    : tracker === "demo-lantern"
    ? { json: { ratio: "1.12", uploaded: "893.03 GiB", downloaded: "797.34 GiB", seedbonus: "2310.00", seeding: 9 } }
    : { status: 403, json: {} }

/**
 * Their ratio readings: 40 days, hourly. Aurora climbing to 2.41, Lantern slipping to 1.12, Old Reel
 * not read for 3 days (its key refused), at 1.87 before. Aurora's and Lantern's bonus points (GLOSSARY)
 * grow with their seeds, Aurora's faster; Old Reel's site never gave any.
 */
export const trackersHistory = (now: number) => {
  const hour = 3600_000
  const last = now - (now % hour)
  const span = 40 * 24 * hour
  const curves: Record<
    (typeof previewTrackers)[number],
    { from: number; to: number; until: number; bonusPoints?: { from: number; to: number } }
  > = {
    "demo-aurora": { from: 2.12, to: 2.41, until: last, bonusPoints: { from: 1440, to: 18240 } },
    "demo-lantern": { from: 1.17, to: 1.12, until: last, bonusPoints: { from: 1150, to: 2310 } },
    "demo-oldreel": { from: 1.79, to: 1.87, until: last - 3 * 24 * hour }
  }
  return previewTrackers.flatMap((tracker) => {
    const { bonusPoints, from, to, until } = curves[tracker]
    const byMonth = new Map<string, Array<[number, number] | [number, number, number]>>()
    for (let at = last - span; at <= until; at += hour) {
      const share = (at - (last - span)) / span
      // A slow drift with a small daily wave, rounded as a tracker shows it.
      const ratio = Math.round((from + (to - from) * share + 0.01 * Math.sin(at / (24 * hour))) * 100) / 100
      const month = new Date(at).toISOString().slice(0, 7)
      const reading: [number, number] | [number, number, number] = bonusPoints === undefined
        ? [at, ratio]
        : [at, ratio, Math.round(bonusPoints.from + (bonusPoints.to - bonusPoints.from) * share)]
      byMonth.set(month, [...(byMonth.get(month) ?? []), reading])
    }
    const status = tracker === "demo-oldreel"
      ? { triedAt: last, readAt: until, ratio: to, notRead: { reason: "Key refused (HTTP 403)", since: until + hour } }
      : tracker === "demo-aurora"
      ? {
        triedAt: last,
        readAt: last,
        ratio: to,
        uploadedBytes: 4.82e12,
        downloadedBytes: 2e12,
        bonusPoints: 18240,
        seeding: 64
      }
      : {
        triedAt: last,
        readAt: last,
        ratio: to,
        uploadedBytes: 958876345958,
        downloadedBytes: 856139594606,
        bonusPoints: 2310,
        seeding: 9
      }
    return [
      [`trackers/status/${tracker}`, status] as const,
      ...[...byMonth].map(([month, list]) => [`trackers/readings/${tracker}/${month}`, { readings: list }] as const)
    ]
  })
}

/** Harbour failing for 7 hours, left out for the next 6. */
const previewIndexerStatuses = (now: number) => [{
  indexerId: 1,
  initialFailure: new Date(now - 7 * 3600_000).toISOString(),
  disabledTill: new Date(now + 6 * 3600_000).toISOString()
}]

/**
 * Prowlarr's indexers of the trackers followed: Aurora disabled by Quai two days ago, its ratio back
 * since (a Ratio back fix); Lantern under the home's threshold of 1.20 (a Low ratio fix).
 */
export const previewTrackerIndexers = [
  { id: 7, name: "Aurora", definitionName: "quai-demo-aurora", priority: 2, enable: false },
  { id: 8, name: "Lantern", definitionName: "quai-demo-lantern", priority: 3, enable: true },
  { id: 2, name: "Old Reel", definitionName: "quai-demo-oldreel", priority: 4, enable: true }
].map((indexer) => ({
  ...indexer,
  privacy: "private",
  protocol: "torrent",
  // Where its torrents announce (`torrents-library.json`): each tracker's downloads are its own.
  indexerUrls: [`https://${indexer.definitionName.replace("quai-demo-", "")}.demo.quai.stream/`]
}))

/** All of Prowlarr's: the trackers', then made-up ones without a ratio, Harbour failing. */
const previewIndexers = [
  ...previewTrackerIndexers,
  { id: 1, name: "Harbour", definitionName: "quai-demo-harbour", priority: 10, enable: true, privacy: "public" },
  { id: 3, name: "Nitrate", definitionName: "quai-demo-nitrate", priority: 11, enable: true, privacy: "public" },
  { id: 4, name: "Projector", definitionName: "quai-demo-projector", priority: 12, enable: true, privacy: "private" }
]

export const previewTrackerSettings = (now: number) =>
  [
    ["settings/fixes", { watched: fixKinds, ratioThresholds: [{ tracker: "demo-lantern", threshold: 1.2 }] }],
    ["trackers/disabled/demo-aurora", { at: now - 2 * 24 * 3600_000 }]
  ] as const

/**
 * The preview's home, as the fake Quai Home takes it: its services, where an iPhone opens them,
 * its trackers and its recorded answers, dates moved by `days`.
 */
export const previewHomeOptions = (days: number): FakeHomeOptions => ({
  services: [
    "radarr",
    "sonarr",
    "prowlarr",
    "qbittorrent",
    "jellyfin",
    "seerr",
    "reclaimerr",
    "cleanuparr",
    "gluetun",
    "bazarr",
    "spotarr"
  ],
  webUrls: {
    radarr: ["http://umbrel.local:7878", "https://radarr.example.com"],
    sonarr: ["http://umbrel.local:8989"],
    prowlarr: ["http://umbrel.local:9696"],
    jellyfin: ["http://umbrel.local:8096", "https://jellyfin.example.com"],
    seerr: ["https://seerr.example.com"]
  },
  trackers: previewTrackers,
  answerTracker: previewTrackerAnswer,
  disk: previewFiles,
  machine: previewMachine,
  // Restart: said done after a few seconds, and nothing is restarted (the demo is one home for everyone).
  containers: ["radarr", "sonarr", "prowlarr", "qbittorrent", "jellyfin", "seerr", "bazarr"],
  restartContainer: () => ({ afterMs: 4000 }),
  answer: recordedHome(previewRoutes(days), {
    "prowlarr GET /api/v1/indexer": { json: previewIndexers },
    "prowlarr GET /api/v1/indexerstatus": () => ({ json: previewIndexerStatuses(Date.now()) })
  })
})

/**
 * What the preview's qBittorrent counts by `now`, in bytes: always climbing, faster and slower in
 * waves (6 hours for what it sends, 10 for what it takes), so the transfer readings' hours differ.
 */
export const previewCounted = (now: number) => {
  const seconds = now / 1000
  // The sum, up to now, of a speed of `perSecond` bytes moving by `swing` of itself over `hours`.
  const climbed = (perSecond: number, swing: number, hours: number) => {
    const turn = (2 * Math.PI) / (hours * 3600)
    return Math.round(perSecond * (seconds - (swing / turn) * Math.cos(turn * seconds)))
  }
  return { uploaded: climbed(600_000, 0.6, 6), downloaded: climbed(1_500_000, 0.95, 10) }
}

/**
 * The preview's transfer readings (GLOSSARY) up to `now`: the last 30 hours as its qBittorrent
 * counted them, and its counters now, so the hours read from here on follow.
 */
export const transfersHistory = (now: number): ReadonlyArray<readonly [string, unknown]> => {
  const hour = 3600_000
  const last = now - (((now % hour) + hour) % hour)
  const byMonth = new Map<string, Array<[number, number, number]>>()
  for (let at = last - 30 * hour; at <= last; at += hour) {
    const from = previewCounted(at)
    const to = previewCounted(Math.min(at + hour, now))
    const month = new Date(at).toISOString().slice(0, 7)
    byMonth.set(month, [...(byMonth.get(month) ?? []), [
      at,
      to.uploaded - from.uploaded,
      to.downloaded - from.downloaded
    ]])
  }
  const counted = previewCounted(now)
  const thisMonth = new Date(last).toISOString().slice(0, 7)
  return [...byMonth].map(([month, hours]) =>
    [
      `transfers/readings/${month}`,
      month === thisMonth
        ? { hours, counters: { qbittorrent: [now, counted.uploaded, counted.downloaded] } }
        : { hours }
    ] as const
  )
}

/** A sum climbing by `perSecond`, faster and slower by `swing` of itself in a wave of `minutes`. */
const climbing = (seconds: number, perSecond: number, swing: number, minutes: number) => {
  const turn = (2 * Math.PI) / (minutes * 60)
  return perSecond * (seconds - (swing / turn) * Math.cos(turn * seconds))
}

/** The counters of the preview's machine at `now`: 8 GB of memory, busier and hotter, then quieter, over the day. */
export const previewMachine = (now: number): MachineCounters => {
  const seconds = now / 1000
  const wave = (minutes: number) => Math.sin((2 * Math.PI * seconds) / (minutes * 60))
  return {
    cpu: { total: seconds, busy: climbing(seconds, 0.13, 0.7, 640) + climbing(seconds, 0.1, 0.8, 7) },
    memory: { usedBytes: 5_100_000_000 + 700_000_000 * wave(900) + 60_000_000 * wave(5), totalBytes: 8_000_000_000 },
    temperature: 58 + 9 * wave(640) + 2 * wave(7),
    network: {
      interface: "eth0",
      receivedBytes: climbing(seconds, 3_400_000, 0.9, 600) + climbing(seconds, 1_800_000, 0.7, 4),
      sentBytes: climbing(seconds, 1_100_000, 0.6, 360)
    }
  }
}

/** The preview's machine readings (GLOSSARY) up to `now`: its last 24 hours. */
export const machineHistory = (now: number): ReadonlyArray<readonly [string, unknown]> => {
  const last = Math.floor(now / hourMs) * hourMs
  const counted = (at: number) => ({ at, counters: previewMachine(at) })
  const hours = Array.from({ length: shownHours }, (_, index) => last - index * hourMs).reduce<
    ReturnType<typeof withMeasured>
  >((kept, at) => {
    const end = Math.min(at + hourMs, now)
    return Option.match(machineBetween(counted(at), counted(end)), {
      onNone: () => kept,
      onSome: (between) => [...withMeasured([], at, end - at, between), ...kept]
    })
  }, [])
  return [["machine/readings", { hours }]]
}

/** What the preview's home has kept up to `now`: its disk's, its trackers', its transfers' and its machine's readings, its fix settings. */
export const previewDocuments = (now: number): ReadonlyArray<readonly [string, unknown]> => [
  ...storageHistory(now),
  ...trackersHistory(now),
  ...transfersHistory(now),
  ...machineHistory(now),
  ...previewTrackerSettings(now)
]
