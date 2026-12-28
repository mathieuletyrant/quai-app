import { describe, expect, it } from "@effect/vitest"
import { defaultFixSettings, DeviceAuth, type DeviceId, inLanguage, QuaiApi } from "@quai/api"
import { noSourceAfterMs, noSourceForMs } from "@quai/domain/fixes/Detected.ts"
import { Fixes } from "@quai/domain/fixes/Fixes.ts"
import { blockedMovie, moviesNotMonitored, moviesWithoutSource } from "@quai/domain/fixes/movies.ts"
import { plannedDeletionFixes, plannedPoster, plannedTitle } from "@quai/domain/fixes/PlannedDeletion.ts"
import { blockedEpisodes, episodesWithoutSource } from "@quai/domain/fixes/series.ts"
import { fixSettingsKey } from "@quai/domain/fixes/settings.ts"
import { slowReadsKeptMs, workedOutEveryMs } from "@quai/domain/fixes/WorkedOut.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { isImportBlocked, QueuePage } from "@quai/domain/integrations/arr.ts"
import { RadarrGrabs, RadarrMissing, RadarrMovies } from "@quai/domain/integrations/radarr.ts"
import { type Candidate, CandidatePage, plannedDeletions, plannedOf } from "@quai/domain/integrations/reclaimerr.ts"
import { SonarrGrabs, SonarrMissing, SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import type { ApnsRequest } from "@quai/domain/push/Apns.ts"
import { Effect, Exit, Fiber, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp, testAppDroppingOn, testAppPushingTo } from "./testApp.ts"

/** The fixtures' "now": Thursday Nov 19, 2026, noon UTC. */
const now = Date.parse("2026-11-19T12:00:00Z")
const iphone = { name: "iPhone", apnsEnvironment: "development" as const }

const decode = <A, I>(schema: Schema.Codec<A, I>, path: string) => Schema.decodeUnknownSync(schema)(fixture(path))

const upPoster = "https://image.tmdb.org/t/p/original/up-poster.jpg"
const carsPoster = "https://image.tmdb.org/t/p/original/cars-2-poster.jpg"
const lostPoster = "https://artworks.thetvdb.com/banners/posters/73739-1.jpg"

/** Radarr's library with Reclaimerr's movies in it: the recorded Dune, renamed. */
const moviesWithCandidates = (): ReadonlyArray<unknown> => {
  const movies = fixture("radarr/movies.json") as Array<Record<string, unknown>>
  const like = (
    { id, poster, title, tmdbId, year }: {
      readonly id: number
      readonly title: string
      readonly year: number
      readonly tmdbId: number
      readonly poster: string
    }
  ) => ({
    ...movies[0],
    id,
    title,
    year,
    tmdbId,
    images: [{ coverType: "poster", url: `/MediaCover/${id}/poster.jpg`, remoteUrl: poster }]
  })
  return [
    ...movies,
    like({ id: 142, title: "Up", year: 2009, tmdbId: 2042, poster: upPoster }),
    like({ id: 143, title: "Cars 2", year: 2011, tmdbId: 99999, poster: carsPoster })
  ]
}

/** Radarr's library with movies it doesn't monitor and that have no file. */
const moviesNotMonitoredRecorded = (): Array<Record<string, unknown>> => {
  const movies = fixture("radarr/movies.json") as Array<Record<string, unknown>>
  const notMonitored = (id: number, title: string, added: string) => ({
    ...movies[1],
    id,
    title,
    monitored: false,
    hasFile: false,
    added
  })
  return [
    ...movies,
    notMonitored(60, "Arrival", "2026-11-01T10:00:00Z"),
    // A cleanup unmonitored it and deleted its file after it was watched: Radarr still lists it.
    notMonitored(61, "Up", "2026-10-01T10:00:00Z")
  ]
}

/** Sonarr's series with The Bear added with nothing monitored: its first season aired, no file. */
const seriesNotMonitoredRecorded = (): Array<Record<string, unknown>> => {
  const shows = fixture("sonarr/series.json") as Array<Record<string, unknown>>
  return shows.map((show) =>
    show.id === 7
      ? {
        ...show,
        monitored: false,
        seasons: [{ seasonNumber: 1, monitored: false, statistics: { episodeFileCount: 0, totalEpisodeCount: 2 } }]
      }
      : show
  )
}
const theBearEpisodes = [
  { id: 701, seriesId: 7, seasonNumber: 1, episodeNumber: 1, hasFile: false, airDateUtc: "2022-06-23T04:00:00Z" },
  { id: 702, seriesId: 7, seasonNumber: 1, episodeNumber: 2, hasFile: false, airDateUtc: "2022-06-23T04:00:00Z" }
]

/** The To fix reads, and every write accepted. */
const routes: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/queue": "radarr/queue.json",
  "radarr GET /api/v3/wanted/missing": "radarr/wanted-missing.json",
  "radarr GET /api/v3/history/since": "radarr/history-since.json",
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "radarr GET /api/v3/release": "radarr/release.json",
  "radarr GET /api/v3/manualimport": "radarr/manualimport.json",
  "sonarr GET /api/v3/queue": "sonarr/queue.json",
  "sonarr GET /api/v3/wanted/missing": "sonarr/wanted-missing.json",
  "sonarr GET /api/v3/history/since": "sonarr/history-since.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  "sonarr GET /api/v3/release": "sonarr/release.json",
  "sonarr GET /api/v3/manualimport": "sonarr/manualimport.json",
  "sonarr GET /api/v3/episode": "sonarr/episodes.json",
  "reclaimerr GET /api/v1/candidates": "reclaimerr/candidates.json",
  "radarr DELETE /api/v3/queue/41": { json: {} },
  "sonarr DELETE /api/v3/queue/7": { json: {} },
  "radarr POST /api/v3/release": { json: {} },
  "radarr POST /api/v3/command": { status: 201, json: {} },
  "sonarr POST /api/v3/command": { status: 201, json: {} },
  "reclaimerr POST /api/v1/candidates/42/protect": { json: {} },
  "cleanuparr GET /api/strikes": "cleanuparr/strikes.json",
  "cleanuparr GET /api/configuration/queue_cleaner": "cleanuparr/queue-cleaner.json",
  "cleanuparr GET /api/queue-rules/stall": "cleanuparr/stall-rules.json",
  "cleanuparr GET /api/queue-rules/slow": "cleanuparr/slow-rules.json",
  "cleanuparr GET /api/jobs/QueueCleaner": "cleanuparr/job-queue-cleaner.json",
  "cleanuparr PUT /api/configuration/queue_cleaner": {
    json: { message: "QueueCleaner configuration updated successfully" }
  }
}
const recorded = (overrides: Readonly<Record<string, Recording>> = {}) => recordedHome(routes, overrides)

const services = ["radarr", "sonarr", "qbittorrent", "jellyfin", "reclaimerr"] as const

/** Sets the clock, connects a fake home and pairs an iPhone. */
const setUp = (options: FakeHomeOptions = {}) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services, answer: recorded(), ...options })
    yield* home.connect
    const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
    const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { ...iphone, code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["fixes"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.fixes, deviceId, token }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => ({
    service: call.service,
    method: call.method,
    path: call.path,
    body: call.body
  }))

describe("To fix rules", () => {
  it("import blocked: Radarr's blocked and warning-pending downloads, with the *arr's reason", () => {
    const queue = decode(QueuePage, "radarr/queue.json").records
    const blocked = queue.filter(isImportBlocked).map(blockedMovie)
    expect(blocked.map((detected) => [detected.fix.id, detected.fix.title, detected.fix.actions])).toEqual([
      ["blocked-radarr-41", "Dune: Part Two", ["remove"]],
      ["blocked-radarr-42", "Mouse", ["importAnyway", "remove"]],
      ["blocked-radarr-43", "Some.Removed.Movie.2019.1080p.BluRay.x264-SPARKS", ["remove"]]
    ])
    expect(blocked[0]!.fix).toMatchObject({
      kind: "importBlocked",
      service: "radarr",
      year: 2024,
      posterUrl: "https://image.tmdb.org/t/p/original/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
      reason: "Not an upgrade for existing movie file. Existing quality: Bluray-2160p. New Quality WEBDL-1080p.",
      since: Date.parse("2026-11-18T20:15:00Z") / 1000,
      download: { release: "Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.Atmos.H.264-FLUX", downloadClient: "qBittorrent" }
    })
  })

  it("import blocked: Sonarr's unmatched episode, named after its series", () => {
    const [blocked] = decode(QueuePage, "sonarr/queue.json").records.filter(isImportBlocked).map(blockedEpisodes)
    expect(blocked!.fix).toMatchObject({
      id: "blocked-sonarr-7",
      title: "Amazing Stories",
      reason: "Unable to identify correct episode(s) using release name and scene mappings",
      actions: ["importAnyway", "remove"]
    })
    expect(blocked!.target).toMatchObject({
      kind: "series",
      _tag: "Queue",
      seriesId: 9,
      downloadId: "0718293A4B5C6D7E8F901234567890123456789A"
    })
  })

  it("not monitored: without a file, not queued", () => {
    const library = moviesNotMonitoredRecorded()
    const arrival = library[3]
    const movies = Schema.decodeUnknownSync(RadarrMovies)([
      ...library,
      // In the queue: grabbed by hand, it's on its way.
      { ...arrival, id: 62, title: "Queued" },
      // Not monitored, but on disk.
      { ...arrival, id: 63, title: "On disk", hasFile: true },
      // Without the date it was added.
      { ...arrival, id: 64, title: "Undated", added: undefined }
    ])
    const queue = decode(QueuePage, "radarr/queue.json").records.map((record, index) =>
      index === 0 ? { ...record, movieId: 62 } : record
    )
    const found = moviesNotMonitored(movies, queue)
    expect(found.map((detected) => detected.fix.id)).toEqual([
      "unmonitored-movie-60",
      "unmonitored-movie-61",
      "unmonitored-movie-64"
    ])
    expect(found[0]!.fix).toMatchObject({
      kind: "notMonitored",
      service: "radarr",
      title: "Arrival",
      reason: "Not monitored: Radarr won't download it",
      since: Date.parse("2026-11-01T10:00:00Z") / 1000,
      actions: ["monitor", "delete", "letGo"]
    })
    expect(found[0]!.fix.missing).toBeUndefined()
    expect(found[0]!.target).toEqual({ kind: "movie", _tag: "NotMonitored", movieId: 60 })
    expect(found[2]!.fix.since).toBeUndefined()
  })

  it("not monitored: an empty library, or only monitored movies, finds nothing", () => {
    expect(moviesNotMonitored([], [])).toEqual([])
    const monitored = decode(RadarrMovies, "radarr/movies.json")
    expect(moviesNotMonitored(monitored, [])).toEqual([])
  })

  it("no source: available, monitored, without a file, not queued, not grabbed, for over 2 hours", () => {
    const missing = decode(RadarrMissing, "radarr/wanted-missing.json").records
    const queue = decode(QueuePage, "radarr/queue.json").records
    const grabs = decode(RadarrGrabs, "radarr/history-since.json")
    // Arco: added an hour ago. Mickey 17: grabbed yesterday. Mouse, The Wild Robot: in the queue. Nero: not out yet.
    expect(moviesWithoutSource(missing, queue, grabs, now).map((detected) => [detected.fix.id, detected.fix.reason]))
      .toEqual([
        ["missing-movie-48", "No release grabbed since it was added"]
      ])
    const later = moviesWithoutSource(missing, queue, grabs, now + 3600_000).map((detected) => detected.fix.id)
    expect(later).toEqual(["missing-movie-52", "missing-movie-48"])
    // Exactly 2 hours after Arco was added: it's a problem from that instant.
    const arco = Date.parse("2026-11-19T11:00:00Z")
    expect(moviesWithoutSource(missing, queue, grabs, arco + noSourceAfterMs - 1).map((detected) => detected.fix.id))
      .not.toContain("missing-movie-52")
    expect(moviesWithoutSource(missing, queue, grabs, arco + noSourceAfterMs).map((detected) => detected.fix.id))
      .toContain("missing-movie-52")
  })

  it("no source: a movie still without a release after 30 days is only wanted", () => {
    const [runner] = decode(RadarrMissing, "radarr/wanted-missing.json").records.filter((movie) => movie.id === 48)
    const since = Date.parse(runner!.added!)
    const ids = (nowMs: number) => moviesWithoutSource([runner!], [], [], nowMs).map((detected) => detected.fix.id)
    // To the last instant of its 30 days, then never again: 271 days later it is no fix either.
    expect(ids(since + noSourceForMs - 1)).toEqual(["missing-movie-48"])
    expect(ids(since + noSourceForMs)).toEqual([])
    expect(ids(since + 271 * 86_400_000)).toEqual([])
    // Added long ago, out since yesterday: its 30 days start when it came out.
    const early = { ...runner!, added: "2026-01-01T00:00:00Z", digitalRelease: "2026-11-18T12:00:00Z" }
    expect(moviesWithoutSource([early], [], [], now).map((detected) => detected.fix.id)).toEqual(["missing-movie-48"])
  })

  it("no source: an episode aired over 30 days ago leaves its season's fix, the last one with it", () => {
    const missing = decode(SonarrMissing, "sonarr/wanted-missing.json").records
    const old = missing.find((episode) => episode.id === 309)
    const recent = missing.find((episode) => episode.id === 310)
    const aired = Date.parse(recent!.airDateUtc!)
    const longAgo = { ...old!, airDateUtc: new Date(aired - noSourceForMs).toISOString() }
    const codes = (episodes: typeof missing, nowMs: number) =>
      episodesWithoutSource(episodes, [], [], nowMs).map((detected) => detected.fix.missing?.episodes)
    expect(codes([longAgo, recent!], aired + noSourceAfterMs)).toEqual([["S02E10"]])
    expect(codes([longAgo, recent!], aired + noSourceForMs - 1)).toEqual([["S02E10"]])
    expect(codes([longAgo, recent!], aired + noSourceForMs)).toEqual([])
  })

  it("no source: never a title Radarr or Sonarr isn't monitoring", () => {
    const missing = decode(RadarrMissing, "radarr/wanted-missing.json").records
    expect(moviesWithoutSource(missing, [], [], now + 3600_000).map((detected) => detected.fix.id)).toContain(
      "missing-movie-48"
    )
    const unmonitored = missing.map((movie) => ({ ...movie, monitored: false }))
    expect(moviesWithoutSource(unmonitored, [], [], now + 3600_000)).toEqual([])
    const episodes = decode(SonarrMissing, "sonarr/wanted-missing.json").records
    expect(episodesWithoutSource(episodes, [], [], now)).not.toEqual([])
    expect(episodesWithoutSource(episodes.map((episode) => ({ ...episode, monitored: false })), [], [], now)).toEqual(
      []
    )
  })

  it("no source: a movie added before it came out waits from its release", () => {
    const [runner] = decode(RadarrMissing, "radarr/wanted-missing.json").records.filter((movie) => movie.id === 48)
    const early = { ...runner!, added: "2026-10-01T00:00:00Z", digitalRelease: "2026-11-19T10:30:00Z" }
    expect(moviesWithoutSource([early], [], [], now)).toEqual([])
    const [late] = moviesWithoutSource([early], [], [], now + 3600_000)
    expect(late!.fix.reason).toEqual("No release grabbed since it came out")
    expect(late!.fix.since).toBe(Date.parse("2026-11-19T10:30:00Z") / 1000)
  })

  it("the rules' reasons in French: no source, not monitored, a download without a reason or a name", () => {
    const french = (text: string) => inLanguage(text, "fr")
    const missing = decode(RadarrMissing, "radarr/wanted-missing.json").records
    const [added] = moviesWithoutSource(missing, decode(QueuePage, "radarr/queue.json").records, [], now)
    expect(french(added!.fix.reason)).toBe("Aucune release récupérée depuis son ajout")
    const [runner] = missing.filter((movie) => movie.id === 48)
    const early = { ...runner!, added: "2026-10-01T00:00:00Z", digitalRelease: "2026-11-19T10:30:00Z" }
    const [out] = moviesWithoutSource([early], [], [], now + 3600_000)
    expect(french(out!.fix.reason)).toBe("Aucune release récupérée depuis sa sortie")
    const [severance] = episodesWithoutSource(
      decode(SonarrMissing, "sonarr/wanted-missing.json").records,
      [],
      decode(SonarrGrabs, "sonarr/history-since.json"),
      now
    )
    expect(french(severance!.fix.reason)).toBe("Aucune release récupérée depuis sa diffusion")
    const [arrival] = decode(RadarrMovies, "radarr/movies.json")
    const [notMonitored] = moviesNotMonitored([{ ...arrival!, monitored: false, hasFile: false }], [])
    expect(french(notMonitored!.fix.reason)).toBe("Non surveillé\u00a0: Radarr ne le téléchargera pas")
    // Neither the *arr's reason nor a release's name: Quai's own words stand in.
    for (const blocked of [blockedMovie({ id: 1 }), blockedEpisodes({ id: 1 })]) {
      expect([blocked.fix.title, blocked.fix.reason]).toEqual(["Unknown download", "Waiting for a manual import"])
      expect([french(blocked.fix.title), french(blocked.fix.reason)]).toEqual([
        "Téléchargement inconnu",
        "En attente d'un import manuel"
      ])
    }
  })

  it("no source: Sonarr's aired episodes, grouped by season", () => {
    const missing = decode(SonarrMissing, "sonarr/wanted-missing.json").records
    const grabs = decode(SonarrGrabs, "sonarr/history-since.json")
    // The Bear S04E01 aired 30 min ago; S03E05 was grabbed.
    const [severance, ...rest] = episodesWithoutSource(missing, [], grabs, now)
    expect(rest).toEqual([])
    expect(severance!.fix).toMatchObject({
      id: "missing-season-3-2",
      kind: "noSource",
      title: "Severance · S02",
      reason: "No release grabbed since it aired",
      since: Date.parse("2026-11-18T02:00:00Z") / 1000,
      missing: { episodes: ["S02E09", "S02E10"] }
    })
    expect(severance!.target).toEqual({
      kind: "series",
      _tag: "Missing",
      seriesId: 3,
      seasonNumber: 2,
      episodeIds: [309, 310]
    })
  })

  /** A candidate as the planned deletion it would be, whatever its state. */
  const plan = (candidate: Candidate) => plannedOf(candidate, { deletesAt: 0, exact: true, operation: "delete" })

  it("scheduled deletion: what Reclaimerr deletes on its own, soonest first, never what's protected", () => {
    const deletions = plannedDeletionFixes(
      plannedDeletions(decode(CandidatePage, "reclaimerr/candidates.json").items, undefined)
    )
    // Lost: no rule deletes it on its own. Coco: protected. Brave: canceled.
    expect(deletions.map((detected) => [detected.fix.title, detected.fix.deletion])).toEqual([
      ["Cars 2", { deletesAt: Date.parse("2026-11-18T03:00:00Z") / 1000, exact: false, operation: "move" }],
      ["Up", { deletesAt: Date.parse("2026-11-24T03:00:00Z") / 1000, exact: false, operation: "delete" }]
    ])
    expect(deletions[1]!.fix).toMatchObject({
      id: "deletion-42",
      reason: "Last watched more than 365 days ago",
      actions: ["keep", "letGo"]
    })
    expect(deletions.every((detected) => detected.fix.posterUrl === undefined)).toBe(true)
  })

  it("scheduled deletion: the poster of the Radarr movie it is, by TMDB id, else by title and year", () => {
    const candidates = decode(CandidatePage, "reclaimerr/candidates.json").items
    const movies = Schema.decodeUnknownSync(RadarrMovies)(moviesWithCandidates())
    const deletions = plannedDeletionFixes(plannedDeletions(candidates, undefined), { movies })
    // Up: same TMDB id. Cars 2: Radarr has another TMDB id for it, its title and year match.
    expect(deletions.map((detected) => [detected.fix.id, detected.fix.posterUrl])).toEqual([
      ["deletion-43", carsPoster],
      ["deletion-42", upPoster]
    ])
  })

  it("scheduled deletion: no poster when the title can't be told apart", () => {
    const [up] = decode(CandidatePage, "reclaimerr/candidates.json").items
    const movies = Schema.decodeUnknownSync(RadarrMovies)(moviesWithCandidates())
    const unknownId = { ...up!, tmdb_id: null }
    expect(plannedPoster(plan(unknownId), { movies })).toBe(upPoster)
    // Another year, or two movies of that name: not this one.
    expect(plannedPoster(plan({ ...unknownId, year: 1980 }), { movies })).toBeUndefined()
    const twice = Schema.decodeUnknownSync(RadarrMovies)([...moviesWithCandidates(), {
      ...(moviesWithCandidates().find((movie) => (movie as { title: string }).title === "Up") as object),
      id: 999,
      tmdbId: 1
    }])
    expect(plannedPoster(plan(unknownId), { movies: twice })).toBeUndefined()
    // A movie is never matched with a series, and nothing listed means no poster.
    expect(
      plannedPoster(plan(unknownId), {
        series: Schema.decodeUnknownSync(SonarrSeries)(fixture("sonarr/series.json"))
      })
    ).toBeUndefined()
    expect(plannedPoster(plan(up!), {})).toBeUndefined()
  })

  it("scheduled deletion: a series takes its poster from Sonarr, by TMDB id", () => {
    const lost = decode(CandidatePage, "reclaimerr/candidates.json").items.find((candidate) =>
      candidate.title === "Lost"
    )!
    const recorded = fixture("sonarr/series.json") as Array<Record<string, unknown>>
    const series = Schema.decodeUnknownSync(SonarrSeries)([
      ...recorded,
      {
        ...recorded[0],
        id: 30,
        title: "LOST",
        year: 2004,
        tvdbId: 73739,
        tmdbId: 2044,
        images: [{ coverType: "poster", remoteUrl: lostPoster }]
      }
    ])
    expect(plannedPoster(plan(lost), { series })).toBe(lostPoster)
    expect(plannedPoster(plan({ ...lost, tmdb_id: null }), { series })).toBe(lostPoster)
    // The page its row opens: the whole series, even when a season goes.
    expect(plannedTitle(plan(lost), { series })).toBe("series:30")
    expect(plannedTitle(plan({ ...lost, scope: "season", season_number: 2 }), { series })).toBe("series:30")
  })

  it("scheduled deletion: the Radarr movie it is, the title its row opens; none when it isn't found", () => {
    const candidates = decode(CandidatePage, "reclaimerr/candidates.json").items
    const movies = Schema.decodeUnknownSync(RadarrMovies)(moviesWithCandidates())
    const [up] = candidates
    const radarrUp = movies.find((movie) => movie.title === "Up")!
    expect(plannedTitle(plan(up!), { movies })).toBe(`movie:${radarrUp.id}`)
    expect(plannedTitle(plan(up!), {})).toBeUndefined()
    const deletions = plannedDeletionFixes(plannedDeletions(candidates, undefined), { movies })
    expect(deletions.find((detected) => detected.fix.id === "deletion-42")?.target).toMatchObject({
      libraryId: `movie:${radarrUp.id}`
    })
    expect(plannedDeletionFixes(plannedDeletions(candidates, undefined))[0]?.target).not.toHaveProperty("libraryId")
  })
})

describe("GET /api/fixes", () => {
  it.effect("lists deletions, titles without a source, then blocked imports", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      const list = yield* api.list({ query: {} })
      expect(list.items.map((fix) => fix.id)).toEqual([
        "deletion-43",
        "deletion-42",
        "missing-season-3-2",
        "missing-movie-48",
        "blocked-radarr-43",
        "blocked-radarr-41",
        "blocked-sonarr-7",
        "blocked-radarr-42"
      ])
      expect(list.unavailable).toEqual([])
      expect(list.hidden).toBe(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Reclaimerr's deletions show the poster Radarr has, read once", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        answer: recorded({ "radarr GET /api/v3/movie": () => ({ json: moviesWithCandidates() }) })
      })
      const list = yield* api.list({ query: {} })
      expect(list.items.filter((fix) => fix.kind === "plannedDeletion").map((fix) => [fix.id, fix.posterUrl])).toEqual([
        ["deletion-43", carsPoster],
        ["deletion-42", upPoster]
      ])
      const paths = home.calls.map((call) => `${call.service} ${call.path.split("?")[0]}`)
      expect(paths.filter((path) => path === "radarr /api/v3/movie")).toHaveLength(1)
      // Sonarr's series are read once, for its Not monitored rule, not again for posters.
      expect(paths.filter((path) => path === "sonarr /api/v3/series")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("without Radarr's library, the deletions still show, without a poster", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: recorded({ "radarr GET /api/v3/movie": { failed: "unreachable" } }) })
      const list = yield* api.list({ query: {} })
      const deletions = list.items.filter((fix) => fix.kind === "plannedDeletion")
      expect(deletions.map((fix) => fix.id)).toEqual(["deletion-43", "deletion-42"])
      expect(deletions.every((fix) => fix.posterUrl === undefined)).toBe(true)
      // Radarr's own rules need its library (Not monitored): its fixes are missing this time.
      expect(list.unavailable).toEqual(["radarr"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home going offline while Radarr's library is read fails the list", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      expect((yield* Effect.flip(api.list({ query: {} })))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(testAppDroppingOn("radarr GET /api/v3/movie"))))

  it.effect("a title without a source shows up 2 hours after it was added", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      expect((yield* api.list({ query: {} })).items.map((fix) => fix.id)).not.toContain("missing-movie-52")
      yield* TestClock.adjust("1 hour")
      expect((yield* api.list({ query: {} })).items.map((fix) => fix.id)).toContain("missing-movie-52")
    }).pipe(Effect.provide(TestApp)))

  // What isn't reached or doesn't answer is HomeReads' (test/home/reads.test.ts): one smoke test here.
  it.effect("a service that doesn't answer is unavailable; the others still show", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        answer: recorded({ "sonarr GET /api/v3/wanted/missing": { failed: "unreachable" } })
      })
      const list = yield* api.list({ query: {} })
      expect(list.unavailable).toEqual(["sonarr"])
      expect(list.items.some((fix) => fix.service === "sonarr")).toBe(false)
      expect(list.items.some((fix) => fix.service === "radarr")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("needs the iPhone's token", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      const anonymous = yield* HttpApiTest.groups(QuaiApi, ["fixes"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.fixes.list({ query: {} })))).toBe(true)
      expect((yield* api.list({ query: {} })).items).toHaveLength(8)
    }).pipe(Effect.provide(TestApp)))
})

describe("the To fix list, a worked-out list", () => {
  const reads = (home: FakeHome) => home.calls.filter((call) => call.method === "GET").length
  const ids = (list: { readonly items: ReadonlyArray<{ readonly id: string }> }) => list.items.map((fix) => fix.id)

  it.effect("read again within the minute, the last working out: no service is read; a minute on, worked out again", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp()
      const first = yield* api.list({ query: {} })
      const after = reads(home)
      expect(after).toBeGreaterThan(0)
      yield* TestClock.adjust(workedOutEveryMs - 1)
      expect(yield* api.list({ query: {} })).toEqual(first)
      expect(reads(home)).toBe(after)
      yield* TestClock.adjust(1)
      yield* api.list({ query: {} })
      expect(reads(home)).toBeGreaterThan(after)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pull works it out now, every service read again, even what a screen read a moment ago", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp()
      yield* api.list({ query: {} })
      const queues = () => home.calls.filter((call) => call.path.startsWith("/api/v3/queue")).length
      const before = queues()
      yield* api.list({ query: { read: "now" } })
      expect(queues()).toBe(2 * before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("an action works it out again: what it settled is off the list at once", () =>
    Effect.gen(function*() {
      let removed = false
      const { api } = yield* setUp({
        answer: recorded({
          "radarr GET /api/v3/queue": () => {
            const page = fixture("radarr/queue.json") as { records: Array<{ id: number }> }
            return { json: removed ? { ...page, records: page.records.filter((record) => record.id !== 41) } : page }
          },
          "radarr DELETE /api/v3/queue/41": () => {
            removed = true
            return { json: {} }
          }
        })
      })
      expect(ids(yield* api.list({ query: {} }))).toContain("blocked-radarr-41")
      yield* api.remove({ params: { id: "blocked-radarr-41" }, payload: { blocklist: false } })
      expect(ids(yield* api.list({ query: {} }))).not.toContain("blocked-radarr-41")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that stops answering keeps what it gave last, with since when; back, it says again", () =>
    Effect.gen(function*() {
      let down = false
      const { api } = yield* setUp({
        answer: recorded({
          "sonarr GET /api/v3/queue": (call) => down ? { failed: "unreachable" } : recorded()(call)
        })
      })
      const sonarr = (list: { readonly items: ReadonlyArray<{ readonly id: string; readonly service: string }> }) =>
        list.items.filter((fix) => fix.service === "sonarr").map((fix) => fix.id)
      const before = yield* api.list({ query: { unavailable: "since" } })
      expect(before.unavailableSince).toEqual([])
      expect(sonarr(before).length).toBeGreaterThan(0)

      down = true
      yield* TestClock.adjust(workedOutEveryMs)
      const silent = yield* api.list({ query: { unavailable: "since" } })
      expect(silent.unavailable).toEqual(["sonarr"])
      expect(sonarr(silent)).toEqual(sonarr(before))
      const since = (now + workedOutEveryMs) / 1000
      expect(silent.unavailableSince).toEqual([{ service: "sonarr", since }])
      // An app from before the field isn't sent it.
      expect(Object.keys(yield* api.list({ query: {} }))).not.toContain("unavailableSince")

      yield* TestClock.adjust(workedOutEveryMs)
      expect((yield* api.list({ query: { unavailable: "since" } })).unavailableSince).toEqual([{
        service: "sonarr",
        since
      }])

      down = false
      yield* TestClock.adjust(workedOutEveryMs)
      const back = yield* api.list({ query: { unavailable: "since" } })
      expect([back.unavailable, back.unavailableSince]).toEqual([[], []])
      expect(sonarr(back)).toEqual(sonarr(before))
    }).pipe(Effect.provide(TestApp)))

  it.effect("each working out notifies what's new on it, but not to the iPhone that pulled and sees it", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      let planned = false
      const { api, deviceId } = yield* setUp({
        answer: recorded({
          "reclaimerr GET /api/v1/candidates": () => {
            const page = fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }
            return { json: planned ? page : { ...page, items: page.items.filter((item) => item.id !== 42) } }
          }
        })
      })
      const devices = yield* Devices
      yield* devices.update(deviceId, { notificationToken: "tok-puller" })
      const { code } = yield* devices.createPairingCode
      const other = yield* devices.pair({ code, name: "Other", apnsEnvironment: "development" })
      if (other._tag === "None") return yield* Effect.die("pairing failed")
      yield* devices.update(other.value.deviceId as DeviceId, { notificationToken: "tok-other" })

      const fixes = yield* Fixes
      yield* fixes.check
      expect(sent).toEqual([])
      planned = true
      yield* api.list({ query: { read: "now" } })
      expect(sent.map((request) => [request.deviceToken, (request.body as any).aps.alert.title])).toEqual([
        ["tok-other", "Up will be deleted in 5 days"]
      ])
      // Known now: Quai Home's own next working out tells no one.
      yield* TestClock.adjust(workedOutEveryMs)
      yield* fixes.check
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })
  it.effect("a Widget that has the list worked out shows how many alone: its iPhone is notified too", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      let planned = false
      const { api, deviceId } = yield* setUp({
        answer: recorded({
          "reclaimerr GET /api/v1/candidates": () => {
            const page = fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }
            return { json: planned ? page : { ...page, items: page.items.filter((item) => item.id !== 42) } }
          }
        })
      })
      yield* (yield* Devices).update(deviceId, { notificationToken: "tok-widget" })
      yield* (yield* Fixes).check
      planned = true
      yield* TestClock.adjust(workedOutEveryMs)
      yield* api.list({ query: { seen: "no" } })
      expect(sent.map((request) => [request.deviceToken, (request.body as any).aps.alert.title])).toEqual([
        ["tok-widget", "Up will be deleted in 5 days"]
      ])
      // Told once: the app opened next sees it, and says nothing more.
      yield* TestClock.adjust(workedOutEveryMs)
      yield* api.list({ query: {} })
      expect(sent).toHaveLength(1)
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })
})

describe("To fix's reads, by what moves", () => {
  it.effect("the queues each working out; the libraries, what's missing and the grabs every 10 minutes, or on a pull", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp()
      const asked = (from: number) => home.calls.slice(from).map((call) => `${call.service} ${call.path.split("?")[0]}`)
      yield* api.list({ query: {} })
      let before = home.calls.length
      yield* TestClock.adjust(workedOutEveryMs)
      yield* (yield* Fixes).check
      expect(asked(before)).toEqual(expect.arrayContaining(["radarr /api/v3/queue", "sonarr /api/v3/queue"]))
      expect(asked(before)).not.toContain("radarr /api/v3/movie")
      expect(asked(before)).not.toContain("sonarr /api/v3/wanted/missing")
      expect(asked(before)).not.toContain("radarr /api/v3/history/since")
      expect(asked(before)).not.toContain("sonarr /api/v3/history/since")

      before = home.calls.length
      yield* TestClock.adjust(slowReadsKeptMs)
      yield* (yield* Fixes).check
      expect(asked(before)).toEqual(
        expect.arrayContaining([
          "radarr /api/v3/movie",
          "sonarr /api/v3/wanted/missing",
          "radarr /api/v3/history/since",
          "sonarr /api/v3/history/since"
        ])
      )

      before = home.calls.length
      yield* api.list({ query: { read: "now" } })
      expect(asked(before)).toEqual(expect.arrayContaining(["radarr /api/v3/movie", "sonarr /api/v3/series"]))
    }).pipe(Effect.provide(TestApp)))
})

describe("an iPhone that read Upcoming only", () => {
  it.effect("hasn't seen the To fix list: Upcoming working it out still notifies it", () => {
    const sent: Array<ApnsRequest> = []
    return Effect.gen(function*() {
      let planned = false
      const { deviceId, token } = yield* setUp({
        answer: recorded({
          "reclaimerr GET /api/v1/candidates": () => {
            const page = fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }
            return { json: planned ? page : { ...page, items: page.items.filter((item) => item.id !== 42) } }
          }
        })
      })
      yield* (yield* Devices).update(deviceId, { notificationToken: "tok-reader" })
      const upcoming = yield* HttpApiTest.groups(QuaiApi, ["upcoming"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      yield* (yield* Fixes).check
      planned = true
      yield* TestClock.adjust(workedOutEveryMs)
      yield* upcoming.upcoming.list({ query: {} })
      expect(sent.map((request) => request.deviceToken)).toEqual(["tok-reader"])
    }).pipe(Effect.provide(testAppPushingTo(sent)))
  })
})

describe("the home's To fix kinds", () => {
  it.effect("every kind until saved; a kind not watched is off the list, its hidden fixes kept", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      expect(yield* api.settings()).toEqual(defaultFixSettings)
      yield* api.letGo({ params: { id: "deletion-42" } })
      expect((yield* api.list({ query: {} })).hidden).toBe(1)

      // Saved in the kinds' order, each once.
      const saved = yield* api.saveSettings({ payload: { watched: ["importBlocked", "noSource", "noSource"] } })
      expect(saved).toEqual({ watched: ["importBlocked", "noSource"] })
      expect(yield* api.settings()).toEqual(saved)
      const list = yield* api.list({ query: {} })
      expect(new Set(list.items.map((fix) => fix.kind))).toEqual(new Set(["importBlocked", "noSource"]))
      expect(list.hidden).toBe(0)

      // Watched again: the deletion let go is still hidden.
      yield* api.saveSettings({ payload: defaultFixSettings })
      const back = yield* api.list({ query: {} })
      expect(back.items.map((fix) => fix.id)).toContain("deletion-43")
      expect(back.items.map((fix) => fix.id)).not.toContain("deletion-42")
      expect(back.hidden).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("none watched: an empty list", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      yield* api.saveSettings({ payload: { watched: [] } })
      expect((yield* api.list({ query: {} })).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a kind Quai doesn't know is refused; settings stored unreadable read as the defaults", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp()
      const refused = yield* Effect.exit(api.saveSettings({ payload: { watched: ["nothing"] as any } }))
      expect(Exit.isFailure(refused)).toBe(true)
      home.documents.set(fixSettingsKey, { watched: "all" })
      expect(yield* api.settings()).toEqual(defaultFixSettings)
    }).pipe(Effect.provide(TestApp)))

  it.effect("needs the iPhone's token", () =>
    Effect.gen(function*() {
      yield* setUp()
      const anonymous = yield* HttpApiTest.groups(QuaiApi, ["fixes"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.fixes.settings()))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(anonymous.fixes.saveSettings({ payload: { watched: [] } })))).toBe(true)
    }).pipe(Effect.provide(TestApp)))
})

describe("ignore and wait, let go", () => {
  it.effect("ignore and wait: hidden until a release is grabbed, then forgotten", () =>
    Effect.gen(function*() {
      let grabbed = false
      const { home, api } = yield* setUp({
        answer: recorded({
          "radarr GET /api/v3/history/since": () => ({
            json: [
              ...(fixture("radarr/history-since.json") as Array<unknown>),
              ...(grabbed ? [{ movieId: 48, date: "2026-11-19T13:00:00Z", eventType: "grabbed" }] : [])
            ]
          })
        })
      })
      yield* api.ignoreAndWait({ params: { id: "missing-movie-48" }, payload: {} })
      expect(home.documents.get("fixes/snoozed/missing-movie-48")).toEqual({ at: now })
      const hidden = yield* api.list({ query: {} })
      expect(hidden.items.map((fix) => fix.id)).not.toContain("missing-movie-48")
      expect(hidden.hidden).toBe(1)

      grabbed = true
      yield* TestClock.adjust("1 hour")
      const after = yield* api.list({ query: {} })
      expect(after.hidden).toBe(0)
      expect(home.documents.has("fixes/snoozed/missing-movie-48")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("ignore for some days: back once they're over", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      yield* api.ignoreAndWait({ params: { id: "missing-season-3-2" }, payload: { days: 3 } })
      expect(home.documents.get("fixes/snoozed/missing-season-3-2")).toEqual({ at: now, until: now + 3 * 86_400_000 })
      yield* TestClock.adjust("2 days")
      expect((yield* api.list({ query: {} })).items.map((fix) => fix.id)).not.toContain("missing-season-3-2")
      yield* TestClock.adjust("1 day")
      expect((yield* api.list({ query: {} })).items.map((fix) => fix.id)).toContain("missing-season-3-2")
      expect(home.documents.has("fixes/snoozed/missing-season-3-2")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("what was done to a fix, in the journal in French: one day in the singular, a colon after a space", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      yield* api.ignoreAndWait({ params: { id: "missing-season-3-2" }, payload: { days: 1 } })
      yield* api.ignoreAndWait({ params: { id: "missing-season-3-2" }, payload: { days: 2 } })
      yield* api.ignoreAndWait({ params: { id: "missing-movie-48" }, payload: {} })
      yield* api.letGo({ params: { id: "deletion-42" } })
      const { entries } = yield* (yield* Journal).since(undefined)
      const done = entries.filter((entry) => entry.kind.startsWith("fix.") && entry.kind !== "fix.found")
      expect(done.map((entry) => inLanguage(entry.text, "en"))).toEqual([
        "Ignored for 1 day: Severance · S02",
        "Ignored for 2 days: Severance · S02",
        "Ignored until a release is grabbed: Runner",
        "Let go: Up"
      ])
      expect(done.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Ignoré pendant 1 jour\u00a0: Severance · S02",
        "Ignoré pendant 2 jours\u00a0: Severance · S02",
        "Ignoré jusqu'à ce qu'une release soit récupérée\u00a0: Runner",
        "Laissé faire\u00a0: Up"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a refusal says why in French too", () =>
    Effect.gen(function*() {
      yield* setUp()
      const fixes = yield* Fixes
      const notOffered = yield* Effect.flip(fixes.ignoreAndWait("deletion-42", undefined))
      expect(notOffered).toMatchObject({ _tag: "InvalidFix", message: "“Up” doesn't offer ignoreAndWait" })
      expect(inLanguage((notOffered as { message: string }).message, "fr")).toBe(
        "«\u00a0Up\u00a0» ne propose pas ignoreAndWait"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("an ignored fix stays hidden while its service can't be read", () =>
    Effect.gen(function*() {
      let down = false
      const { home, api } = yield* setUp({
        answer: recorded({ "sonarr GET /api/v3/queue": (call) => down ? { failed: "unreachable" } : recorded()(call) })
      })
      yield* api.ignoreAndWait({ params: { id: "missing-season-3-2" }, payload: {} })
      down = true
      // The next working out: the queue is asked again, and Sonarr doesn't answer.
      yield* TestClock.adjust(workedOutEveryMs)
      expect((yield* api.list({ query: {} })).unavailable).toEqual(["sonarr"])
      expect(home.documents.has("fixes/snoozed/missing-season-3-2")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("let it go: the deletion is hidden, Reclaimerr isn't told", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      yield* api.letGo({ params: { id: "deletion-42" } })
      expect(home.documents.get("fixes/dismissed/deletion-42")).toEqual({ at: now })
      expect((yield* api.list({ query: {} })).items.map((fix) => fix.id)).not.toContain("deletion-42")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a deletion let go is listed let go, and Keep there changes the mind: it leaves for good", () =>
    Effect.gen(function*() {
      let isProtected = false
      const { home, api } = yield* setUp({
        answer: (call) => {
          if (call.method === "POST" && call.path === "/api/v1/candidates/42/protect") isProtected = true
          if (!isProtected || call.service !== "reclaimerr" || !call.path.startsWith("/api/v1/candidates")) {
            return recorded()(call)
          }
          const page = fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }
          return {
            json: {
              ...page,
              items: page.items.map((item) => item.id === 42 ? { ...item, blockers: ["protected"] } : item)
            }
          }
        }
      })
      expect((yield* api.list({ query: {} })).letGo).toEqual([])
      yield* api.letGo({ params: { id: "deletion-42" } })
      const list = yield* api.list({ query: {} })
      expect(list.letGo?.map((fix) => fix.id)).toEqual(["deletion-42"])
      expect(list.hidden).toBe(1)

      yield* api.keep({ params: { id: "deletion-42" } })
      expect(writes(home).map((write) => write.path)).toEqual(["/api/v1/candidates/42/protect"])
      // Reclaimerr protects it: no longer a candidate, its fix goes, and what hid it with it.
      const after = yield* api.list({ query: {} })
      expect(after.letGo).toEqual([])
      expect(after.items.map((fix) => fix.id)).not.toContain("deletion-42")
      expect(home.documents.has("fixes/dismissed/deletion-42")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("ignored for now, it isn't let go; nor is a deletion of a kind the home doesn't watch", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp()
      yield* api.ignoreAndWait({ params: { id: "missing-movie-48" }, payload: {} })
      yield* api.letGo({ params: { id: "deletion-42" } })
      expect((yield* api.list({ query: {} })).letGo?.map((fix) => fix.id)).toEqual(["deletion-42"])
      const { watched } = yield* api.settings()
      yield* api.saveSettings({ payload: { watched: watched.filter((kind) => kind !== "plannedDeletion") } })
      expect((yield* api.list({ query: {} })).letGo).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an action the problem doesn't offer is refused; an unknown problem is a 404", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const snoozeDeletion = yield* Effect.flip(api.ignoreAndWait({ params: { id: "deletion-42" }, payload: {} }))
      expect(snoozeDeletion._tag).toBe("InvalidFix")
      const importDune = yield* Effect.flip(
        api.import({ params: { id: "blocked-radarr-41" }, payload: { assignments: [] } })
      )
      expect(importDune._tag).toBe("InvalidFix")
      const gone = yield* Effect.flip(api.keep({ params: { id: "deletion-999" } }))
      expect(gone._tag).toBe("NotFound")
      const nonsense = yield* Effect.flip(api.letGo({ params: { id: "anything" } }))
      expect(nonsense._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
      expect(home.documents.size).toBeGreaterThan(0)
      expect([...home.documents.keys()].some((key) => key.startsWith("fixes/"))).toBe(false)
    }).pipe(Effect.provide(TestApp)))
})

describe("not monitored", () => {
  const withNotMonitored = (overrides: Readonly<Record<string, Recording>> = {}) =>
    recorded({
      "radarr GET /api/v3/movie": () => ({ json: moviesNotMonitoredRecorded() }),
      "radarr PUT /api/v3/movie/editor": { status: 202, json: {} },
      "radarr DELETE /api/v3/movie/60": { json: {} },
      "radarr DELETE /api/v3/movie/61": { json: {} },
      "sonarr GET /api/v3/series": () => ({ json: seriesNotMonitoredRecorded() }),
      "sonarr GET /api/v3/episode": (call) =>
        call.path.endsWith("seriesId=7") ? { json: theBearEpisodes } : { json: fixture("sonarr/episodes.json") },
      "sonarr POST /api/v3/seasonpass": { status: 202, json: {} },
      "sonarr DELETE /api/v3/series/7": { json: {} },
      ...overrides
    })

  it.effect("listed with Monitor, Delete and Let it go", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: withNotMonitored() })
      const list = yield* api.list({ query: {} })
      const notMonitored = list.items.filter((fix) => fix.kind === "notMonitored" && fix.service === "radarr")
      expect(notMonitored.map((fix) => [fix.id, fix.title, fix.actions])).toEqual([
        // The oldest first.
        ["unmonitored-movie-61", "Up", ["monitor", "delete", "letGo"]],
        ["unmonitored-movie-60", "Arrival", ["monitor", "delete", "letGo"]]
      ])
      // After titles without a source, before blocked imports.
      const kinds = list.items.map((fix) => fix.kind)
      expect(kinds.lastIndexOf("noSource")).toBeLessThan(kinds.indexOf("notMonitored"))
      expect(kinds.indexOf("notMonitored")).toBeLessThan(kinds.indexOf("importBlocked"))
    }).pipe(Effect.provide(TestApp)))

  it.effect("a not monitored title gives its library id when asked: an older app can't read it", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: withNotMonitored() })
      const idsOf = (items: ReadonlyArray<{ readonly id: string; readonly libraryId?: string }>) =>
        items.flatMap((fix) => fix.libraryId === undefined ? [] : [[fix.id, fix.libraryId]])
      expect(idsOf((yield* api.list({ query: {} })).items)).toEqual([])
      const asked = (yield* api.list({ query: { library: "id" } })).items
      expect(idsOf(asked)).toContainEqual(["unmonitored-movie-61", "movie:61"])
      // Only those: no other fix deletes a title.
      expect(idsOf(asked)).toHaveLength(asked.filter((fix) => fix.kind === "notMonitored").length)
    }).pipe(Effect.provide(TestApp)))

  it.effect("monitor: monitored in Radarr, then searched for, in the journal", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      yield* api.monitor({ params: { id: "unmonitored-movie-60" }, payload: {} })
      expect(writes(home)).toEqual([
        { service: "radarr", method: "PUT", path: "/api/v3/movie/editor", body: { movieIds: [60], monitored: true } },
        { service: "radarr", method: "POST", path: "/api/v3/command", body: { name: "MoviesSearch", movieIds: [60] } }
      ])
      const journal = yield* Journal
      const { entries } = yield* journal.since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "radarr",
        kind: "fix.monitor",
        text: "Monitored and searched for: Arrival"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("monitor: Radarr refusing it fails, and nothing is searched", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        answer: withNotMonitored({ "radarr PUT /api/v3/movie/editor": { status: 500, json: { message: "Boom" } } })
      })
      const failed = yield* Effect.flip(api.monitor({ params: { id: "unmonitored-movie-60" }, payload: {} }))
      expect(failed._tag).toBe("FixFailed")
      expect(writes(home).map((write) => write.path)).toEqual(["/api/v3/movie/editor"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("monitor is only a not monitored movie's; a monitored one is a 404", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      const refused = yield* Effect.flip(api.monitor({ params: { id: "missing-movie-48" }, payload: {} }))
      expect(refused._tag).toBe("InvalidFix")
      const gone = yield* Effect.flip(api.monitor({ params: { id: "unmonitored-movie-48" }, payload: {} }))
      expect(gone._tag).toBe("NotFound")
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("delete: out of Radarr, no file deleted, no import exclusion, in the journal", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      yield* api.delete({ params: { id: "unmonitored-movie-61" } })
      expect(writes(home)).toEqual([{
        service: "radarr",
        method: "DELETE",
        path: "/api/v3/movie/61?deleteFiles=false&addImportExclusion=false",
        body: undefined
      }])
      const journal = yield* Journal
      const { entries } = yield* journal.since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "radarr",
        kind: "fix.delete",
        text: "Deleted, its files left on disk: Up"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("delete: only a not monitored movie's; Radarr refusing it fails", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        answer: withNotMonitored({ "radarr DELETE /api/v3/movie/60": { status: 500, json: { message: "Boom" } } })
      })
      const refused = yield* Effect.flip(api.delete({ params: { id: "missing-movie-48" } }))
      expect(refused._tag).toBe("InvalidFix")
      expect(writes(home)).toEqual([])
      const failed = yield* Effect.flip(api.delete({ params: { id: "unmonitored-movie-60" } }))
      expect(failed._tag).toBe("FixFailed")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series nothing downloads: its seasons to choose; only its episodes are read", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      const list = yield* api.list({ query: {} })
      const theBear = list.items.find((fix) => fix.id === "unmonitored-series-7")
      expect(theBear).toMatchObject({
        kind: "notMonitored",
        service: "sonarr",
        title: "The Bear",
        reason: "Not monitored: Sonarr won't download its 2 missing episodes",
        actions: ["monitor", "delete", "letGo"],
        seasons: [{ seasonNumber: 1, missingEpisodes: 2 }]
      })
      // Severance is monitored: its episodes aren't read.
      const episodeReads = home.calls.filter((call) => call.path.startsWith("/api/v3/episode"))
      expect(episodeReads.map((call) => call.path)).toEqual(["/api/v3/episode?seriesId=7"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a series' episodes that don't answer: Sonarr is unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        answer: withNotMonitored({ "sonarr GET /api/v3/episode": { failed: "unreachable" } })
      })
      const list = yield* api.list({ query: {} })
      expect(list.unavailable).toEqual(["sonarr"])
      expect(list.items.some((fix) => fix.service === "sonarr")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("monitor a series: the seasons chosen, then searched; none chosen, or a movie's seasons, refused", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      const none = yield* Effect.flip(api.monitor({ params: { id: "unmonitored-series-7" }, payload: {} }))
      expect(none._tag).toBe("InvalidFix")
      const movie = yield* Effect.flip(
        api.monitor({ params: { id: "unmonitored-movie-60" }, payload: { seasons: [1] } })
      )
      expect(movie._tag).toBe("InvalidFix")
      expect(writes(home)).toEqual([])
      yield* api.monitor({ params: { id: "unmonitored-series-7" }, payload: { seasons: [1] } })
      expect(writes(home)).toEqual([
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/seasonpass",
          body: { series: [{ id: 7, monitored: true, seasons: [{ seasonNumber: 1, monitored: true }] }] }
        },
        {
          service: "sonarr",
          method: "POST",
          path: "/api/v3/command",
          body: { name: "SeasonSearch", seriesId: 7, seasonNumber: 1 }
        }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("delete a series: out of Sonarr, its files left, no import list exclusion", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      yield* api.delete({ params: { id: "unmonitored-series-7" } })
      expect(writes(home)).toEqual([{
        service: "sonarr",
        method: "DELETE",
        path: "/api/v3/series/7?deleteFiles=false&addImportListExclusion=false",
        body: undefined
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("let it go: hidden for good, while it stays not monitored", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ answer: withNotMonitored() })
      yield* api.letGo({ params: { id: "unmonitored-movie-60" } })
      expect(home.documents.get("fixes/dismissed/unmonitored-movie-60")).toEqual({ at: now })
      yield* TestClock.adjust("30 days")
      const list = yield* api.list({ query: {} })
      expect(list.items.map((fix) => fix.id)).not.toContain("unmonitored-movie-60")
      expect(list.hidden).toBe(1)
      // Nothing to keep: a title added not monitored isn't listed let go.
      expect(list.letGo).toEqual([])
      expect(writes(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("fixes", () => {
  it.effect("keep: protects the candidate in Reclaimerr", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      yield* api.keep({ params: { id: "deletion-42" } })
      // The list is worked out again behind the answer: read, it is the new one.
      yield* api.list({ query: {} })
      // Finding the deletion needs no poster; the list worked out again after it reads the library.
      const protect = home.calls.findIndex((call) => call.method === "POST")
      expect(home.calls.slice(0, protect).some((call) => call.path.startsWith("/api/v3/movie"))).toBe(false)
      expect(home.calls.slice(protect).some((call) => call.path.startsWith("/api/v3/movie"))).toBe(true)
      expect(writes(home)).toEqual([{
        service: "reclaimerr",
        method: "POST",
        path: "/api/v1/candidates/42/protect",
        body: { reason: "Kept from Quai" }
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("remove: out of the queue and the client, blocklisted if asked, never searched again", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      yield* api.remove({ params: { id: "blocked-radarr-41" }, payload: { blocklist: false } })
      yield* api.remove({ params: { id: "blocked-sonarr-7" }, payload: { blocklist: true } })
      expect(writes(home).map((write) => `${write.service} ${write.method} ${write.path}`)).toEqual([
        "radarr DELETE /api/v3/queue/41?removeFromClient=true&blocklist=false&skipRedownload=true",
        "sonarr DELETE /api/v3/queue/7?removeFromClient=true&blocklist=true&skipRedownload=true"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a refusal by the service is a FixFailed in its words", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        answer: recorded({
          "reclaimerr POST /api/v1/candidates/42/protect": () => ({
            status: 409,
            json: { detail: "A delete or move operation is already pending for this media" }
          })
        })
      })
      const error = yield* Effect.flip(api.keep({ params: { id: "deletion-42" } }))
      expect(error).toMatchObject({
        _tag: "FixFailed",
        message: "A delete or move operation is already pending for this media"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("interactive search: Radarr's, accepted first, then by seeders when it ranks them alike", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const releases = yield* api.releases({ params: { id: "missing-movie-48" } })
      expect(releases.items.map((release) => [release.title, release.indexer, release.seeders, release.rejected]))
        .toEqual([
          ["Runner.2026.1080p.AMZN.WEB-DL.DDP5.1.H.264-FLUX", "TorrentLeech", 212, false],
          ["Runner.2026.MULTi.1080p.WEB.H264-SUPPLY", "YggTorrent", 57, false],
          ["Runner.2026.FRENCH.720p.WEB.H264-SLT", "YggTorrent", 4, true]
        ])
      expect(releases.items[1]).toMatchObject({
        quality: "WEBDL-1080p",
        languages: ["English", "French"],
        sizeBytes: 4831838208,
        ageHours: 26,
        customFormatScore: 1500,
        protocol: "torrent"
      })
      expect(releases.items[2]!.rejections).toEqual([
        "Quality WEBDL-720p is not wanted in profile",
        "Language French is not wanted in profile"
      ])
      expect(home.calls.find((call) => call.path.startsWith("/api/v3/release"))?.path).toBe(
        "/api/v3/release?movieId=48"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("interactive search: a season's, only those covering nothing but missing episodes", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const releases = yield* api.releases({ params: { id: "missing-season-3-2" } })
      // The full season pack would replace S02E01–E08's files; the extras map no episode.
      expect(releases.items.map((release) => release.title)).toEqual([
        "Severance.S02E09.1080p.ATVP.WEB-DL.DDP5.1.H.264-NTb",
        "Severance.S02E09E10.720p.ATVP.WEB-DL.DDP5.1.H.264-NTb"
      ])
      expect(home.calls.find((call) => call.path.startsWith("/api/v3/release"))?.path).toBe(
        "/api/v3/release?seriesId=3&seasonNumber=2"
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("interactive search: says how many packs it left out, whether or not Sonarr lists its episodes", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ answer: recorded({ "sonarr GET /api/v3/episode": { status: 500 } }) })
      const releases = yield* api.releases({ params: { id: "missing-season-3-2" } })
      expect(releases.items).toHaveLength(2)
      expect(releases.packsLeftOut).toBe(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("grab: sends the release's guid and indexer, only while the title still has no file", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      yield* api.grab({
        params: { id: "missing-movie-48" },
        payload: { guid: "https://tracker.example/torrent/1003", indexerId: 5 }
      })
      expect(writes(home)).toEqual([{
        service: "radarr",
        method: "POST",
        path: "/api/v3/release",
        body: { guid: "https://tracker.example/torrent/1003", indexerId: 5 }
      }])
      // Dune has its file: it's no "no source" problem, so nothing can be grabbed for it.
      const dune = yield* Effect.flip(
        api.grab({ params: { id: "missing-movie-12" }, payload: { guid: "x", indexerId: 5 } })
      )
      expect(dune._tag).toBe("NotFound")
      expect(writes(home)).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("import anyway (Radarr): the files as matched, quality and languages as read", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const preview = yield* api.importPreview({ params: { id: "blocked-radarr-42" } })
      expect(preview).toEqual({
        files: [{
          file: "Mouse.2025.MULTi.1080p.WEB.H264-SUPPLY.mkv",
          sizeBytes: 4294967296,
          quality: "WEBDL-1080p",
          episodes: [],
          needsEpisodes: false,
          rejections: [
            "Found matching movie via grab history, but release was matched to movie by ID. Manual Import required."
          ]
        }],
        episodes: []
      })
      expect(home.calls.find((call) => call.path.startsWith("/api/v3/manualimport"))?.path)
        .toBe("/api/v3/manualimport?downloadId=C3D4E5F60718293A4B5C6D7E8F90123456789012&filterExistingFiles=true")
      yield* api.import({ params: { id: "blocked-radarr-42" }, payload: { assignments: [] } })
      const [command] = writes(home)
      expect(command).toEqual({
        service: "radarr",
        method: "POST",
        path: "/api/v3/command",
        body: {
          name: "ManualImport",
          importMode: "auto",
          files: [{
            path:
              "/downloads/complete/Mouse.2025.MULTi.1080p.WEB.H264-SUPPLY/Mouse.2025.MULTi.1080p.WEB.H264-SUPPLY.mkv",
            movieId: 55,
            downloadId: "C3D4E5F60718293A4B5C6D7E8F90123456789012",
            quality: {
              quality: { id: 3, name: "WEBDL-1080p", source: "webdl", resolution: 1080 },
              revision: { version: 1, real: 0, isRepack: false }
            },
            languages: [{ id: 1, name: "English" }, { id: 2, name: "French" }],
            releaseGroup: "SUPPLY",
            indexerFlags: 0
          }]
        }
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("import anyway (Sonarr): an unmatched file needs its episode, among those without a file", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp()
      const preview = yield* api.importPreview({ params: { id: "blocked-sonarr-7" } })
      expect(preview.files.map((file) => [file.file, file.needsEpisodes])).toEqual([[
        "Amazing.Stories.Pilot.1080p.mkv",
        true
      ]])
      // S01E02 has its file; the special isn't offered.
      expect(
        preview.episodes.map((episode) => [episode.id, episode.seasonNumber, episode.episodeNumber, episode.title])
      ).toEqual([
        [901, 1, 1, "The Cellar"],
        [903, 1, 3, "Dynoman and the Volt!!"]
      ])

      const unchosen = yield* Effect.flip(
        api.import({ params: { id: "blocked-sonarr-7" }, payload: { assignments: [] } })
      )
      expect(unchosen).toMatchObject({
        _tag: "InvalidFix",
        message: "Choose the episode for Amazing.Stories.Pilot.1080p.mkv"
      })
      const taken = yield* Effect.flip(
        api.import({
          params: { id: "blocked-sonarr-7" },
          payload: { assignments: [{ file: "Amazing.Stories.Pilot.1080p.mkv", episodeIds: [902] }] }
        })
      )
      expect(taken._tag).toBe("InvalidFix")
      expect(writes(home)).toEqual([])

      yield* api.import({
        params: { id: "blocked-sonarr-7" },
        payload: { assignments: [{ file: "Amazing.Stories.Pilot.1080p.mkv", episodeIds: [901] }] }
      })
      const [command] = writes(home)
      expect(command!.body).toMatchObject({
        name: "ManualImport",
        importMode: "auto",
        files: [{
          path:
            "/downloads/complete/Amazing.Stories.2020.S01.1080p.ATVP.WEB-DL.DDP5.1.H.264-NTb/Amazing.Stories.Pilot.1080p.mkv",
          seriesId: 9,
          seasonNumber: 1,
          episodeIds: [901],
          downloadId: "0718293A4B5C6D7E8F901234567890123456789A",
          releaseGroup: "NTb"
        }]
      })
      expect(home.calls.find((call) => call.path.startsWith("/api/v3/manualimport"))?.path)
        .toBe(
          "/api/v3/manualimport?downloadId=0718293A4B5C6D7E8F901234567890123456789A&filterExistingFiles=true&seriesId=9"
        )
    }).pipe(Effect.provide(TestApp)))
})

describe("Cleanuparr's planned removals", () => {
  const withCleanuparr = [...services, "cleanuparr"] as const
  const wildRobot = "removal-0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d01"
  const amazingStories = "removal-0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d02"
  const settings = () => fixture("cleanuparr/queue-cleaner.json") as Record<string, unknown>

  it.effect("a download a strike from its limit, still in a queue: the *arr's title, its strikes, Cleanuparr's next run", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: withCleanuparr })
      const list = yield* api.list({ query: {} })
      const removals = list.items.filter((fix) => fix.kind === "stuckRemoval")
      // Mouse has 1 strike of 3, Dune only dry-run ones, Night of the Living Dead left the queue, Old Movie is removed.
      expect(removals.map((fix) => fix.id)).toEqual([amazingStories, wildRobot])
      expect(removals[1]).toEqual({
        id: wildRobot,
        kind: "stuckRemoval",
        service: "cleanuparr",
        title: "The Wild Robot",
        year: 2024,
        posterUrl: expect.stringMatching(/^https:\/\//),
        reason: "Stalled, no progress",
        since: Date.parse("2026-11-19T11:50:00Z") / 1000,
        actions: ["keep", "letGo"],
        removal: {
          release: "The.Wild.Robot.2024.1080p.WEB-DL.DDP5.1.H.264-FLUX",
          reason: "stalled",
          strikes: 2,
          maxStrikes: 3,
          removesAt: Date.parse("2026-11-19T12:05:00Z") / 1000
        }
      })
      expect(removals[0]).toMatchObject({
        title: expect.stringMatching(/^Amazing Stories/),
        removal: { reason: "failedImport", strikes: 2, maxStrikes: 3 }
      })
      // Listed after Reclaimerr's deletions, before the titles without a source.
      expect(list.items.map((fix) => fix.kind).indexOf("stuckRemoval")).toBe(2)
      expect(list.unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("what the queue cleaner leaves alone is not planned", () =>
    Effect.gen(function*() {
      const ignored = yield* setUp({
        services: withCleanuparr,
        answer: recorded({
          "cleanuparr GET /api/configuration/queue_cleaner": () => ({
            json: { ...settings(), ignoredDownloads: ["a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"] }
          })
        })
      })
      expect(
        (yield* ignored.api.list({ query: {} })).items.filter((fix) => fix.kind === "stuckRemoval").map((fix) => fix.id)
      )
        .toEqual([amazingStories])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a queue cleaner turned off plans nothing, and the queues aren't read for it", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({
        services: withCleanuparr,
        answer: recorded({
          "cleanuparr GET /api/configuration/queue_cleaner": () => ({ json: { ...settings(), enabled: false } })
        })
      })
      const list = yield* api.list({ query: {} })
      expect(list.items.some((fix) => fix.kind === "stuckRemoval")).toBe(false)
      expect(home.calls.filter((call) => call.service === "radarr" && call.path.startsWith("/api/v3/queue")))
        .toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Cleanuparr not answering is unavailable; the others still show", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({
        services: withCleanuparr,
        answer: recorded({ "cleanuparr GET /api/strikes": { status: 401, body: "" } })
      })
      const list = yield* api.list({ query: {} })
      expect(list.unavailable).toEqual(["cleanuparr"])
      expect(list.items.some((fix) => fix.service === "cleanuparr")).toBe(false)
      expect(list.items.some((fix) => fix.service === "radarr")).toBe(true)
    }).pipe(Effect.provide(TestApp)))

  it.effect("keep: Cleanuparr's queue cleaner leaves the download alone, every other setting as it was", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ services: withCleanuparr })
      yield* api.keep({ params: { id: wildRobot } })
      expect(writes(home)).toEqual([{
        service: "cleanuparr",
        method: "PUT",
        path: "/api/configuration/queue_cleaner",
        body: { ...settings(), ignoredDownloads: ["seeding-keep", "A1B2C3D4E5F60718293A4B5C6D7E8F9012345678"] }
      }])
      const journal = yield* Journal
      const { entries } = yield* journal.since(undefined)
      expect(entries.at(-1)).toMatchObject({
        source: "cleanuparr",
        kind: "fix.keep",
        text: "Kept, Cleanuparr won't remove it: The Wild Robot"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("keep: what Cleanuparr answered goes back as it came, nulls and unknown settings included", () =>
    Effect.gen(function*() {
      const answered = { ...settings(), errored: null, ignoredDownloads: null, aFutureSetting: { on: true } }
      const { home, api } = yield* setUp({
        services: withCleanuparr,
        answer: recorded({ "cleanuparr GET /api/configuration/queue_cleaner": () => ({ json: answered }) })
      })
      yield* api.keep({ params: { id: wildRobot } })
      expect(writes(home).map((write) => write.body)).toEqual([{
        ...answered,
        ignoredDownloads: ["A1B2C3D4E5F60718293A4B5C6D7E8F9012345678"]
      }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("two Keeps at once: one after the other, so the second doesn't undo the first", () =>
    Effect.gen(function*() {
      let held = settings()
      const { home, api } = yield* setUp({
        services: withCleanuparr,
        answer: recorded({
          // A Cleanuparr that takes its settings whole, as they are sent, and answers its reads a second later.
          "cleanuparr GET /api/configuration/queue_cleaner": () => ({ json: structuredClone(held), afterMs: 1000 }),
          "cleanuparr PUT /api/configuration/queue_cleaner": (call) => {
            held = call.body as Record<string, unknown>
            return { json: {} }
          }
        })
      })
      const ignored = () => held.ignoredDownloads as Array<string>
      const before = ignored().length
      const both = yield* Effect.forkChild(
        Effect.all([api.keep({ params: { id: wildRobot } }), api.keep({ params: { id: amazingStories } })], {
          concurrency: "unbounded"
        })
      )
      for (let second = 0; second < 6; second++) yield* TestClock.adjust("1 second")
      yield* Fiber.join(both)
      // Read at once, the second write would have sent the settings without the first's download.
      expect(ignored()).toHaveLength(before + 2)
      expect(ignored()).toContain("A1B2C3D4E5F60718293A4B5C6D7E8F9012345678")
      expect(home.calls.filter((call) => call.method === "PUT")).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("let it go: hidden in Quai, Cleanuparr isn't told", () =>
    Effect.gen(function*() {
      const { home, api } = yield* setUp({ services: withCleanuparr })
      yield* api.letGo({ params: { id: wildRobot } })
      expect(home.documents.get(`fixes/dismissed/${wildRobot}`)).toEqual({ at: now })
      const list = yield* api.list({ query: {} })
      expect(list.items.map((fix) => fix.id)).not.toContain(wildRobot)
      expect(list.hidden).toBe(1)
      expect(writes(home)).toEqual([])
      const offered = yield* Effect.flip(api.ignoreAndWait({ params: { id: wildRobot }, payload: {} }))
      expect(offered._tag).toBe("InvalidFix")
    }).pipe(Effect.provide(TestApp)))
})
