import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguage } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { readBody, type WatchContext } from "@quai/domain/integrations/Integration.ts"
import {
  hasEpisodes,
  matchTitle,
  mediaServerIntegration,
  playbackServer,
  watchIds as watchIdsOf
} from "@quai/domain/integrations/mediaServer.ts"
import { mediaServersOf } from "@quai/domain/integrations/mediaServers.ts"
import {
  History,
  historyRead,
  Items,
  playedTitles,
  playersOf,
  playingFrom,
  seriesOfEpisode,
  sessionOf,
  Sessions,
  siloServer,
  titlesRead,
  viewersOf,
  watchedOf
} from "@quai/domain/integrations/silo.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Layer, Option, Schema } from "effect"
import { type Call, makeFakeHome, recordedHome, testLink } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { download, playback } from "../flows/helpers.ts"

// Silo's answers here are written from its published contract (its `/api/v2/openapi.json`), not
// recorded from a server: none was at hand.
const siloFixture = (name: string) => fixture(`silo/${name}.json`)
const body = (name: string) => JSON.stringify(siloFixture(name))
const watchIds = watchIdsOf("silo")
const sessions = Schema.decodeUnknownSync(Sessions)(siloFixture("sessions"))

const activity = (over: Partial<Activity>): Activity => ({
  key: "k",
  flowId: "download",
  subjectKey: "movie:tmdb:693134",
  title: "Dune: Part Two",
  stepIndex: 2,
  tone: "active",
  values: {},
  downloadId: null,
  lookup: null,
  enteredAt: 0,
  movedAt: 0,
  lastEventAt: 0,
  endedAt: null,
  pushedAt: 0,
  pushedFingerprint: null,
  ...over
})

const ctx = (flows: WatchContext["flows"], running: WatchContext["running"]): WatchContext => ({
  flows,
  running,
  services: ["silo"],
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})

const tv = "playback:silo:7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c:episode-tvdb-371980-2-3"
const infuse = "playback:silo:2d4f6b8a0c1e4f3a8b7c6d5e4f3a2b1c:movie-tmdb-693134"

const dune = { _tag: "Movie" as const, tmdbId: 693134, imdbId: "tt15239678", title: "Dune: Part Two" }
const ourHouse = (episodes: ReadonlyArray<number>, season = 1) => ({
  _tag: "Episodes" as const,
  tvdbId: 407046,
  tmdbId: 157014,
  title: "Our House (2022)",
  episodes: episodes.map((episode) => ({ season, episode }))
})

describe("Silo sessions", () => {
  it("reads what plays, anyone's: an episode titled as Jellyfin's, its app as the player, seconds as milliseconds", () => {
    expect(playingFrom(sessions)).toEqual([
      {
        key: tv,
        title: "Severance · S02E03",
        player: "Silo Apple TV",
        paused: false,
        remainingMs: 2_400_000,
        positionMs: 1_200_000,
        runtimeMs: 3_600_000,
        // Whom it plays for, by profile, and the series its episode is of, with the id its own is made of.
        viewer: "Mathieu",
        of: { kind: "series", id: "series-tvdb-371980", ids: [["tvdb", "371980"]] },
        audio: { file: "5.1" }
      },
      {
        key: infuse,
        title: "Dune : Deuxième partie",
        player: "Infuse",
        paused: true,
        remainingMs: 4_980_000,
        positionMs: 4_980_000,
        runtimeMs: 9_960_000,
        viewer: "Julie",
        of: { kind: "movie", id: "movie-tmdb-693134", ids: [["tmdb", "693134"]] },
        audio: { file: "5.1" }
      }
    ])
    expect(siloServer.playingRead.path).toBe("/api/v2/admin/sessions?limit=200")
  })

  it("says its streams; without playback control, its player takes Stop alone", () => {
    const [playing] = playingFrom({
      items: [{
        ...sessions.items[0]!,
        has_playback_control: false,
        video_decision: "transcode",
        audio_decision: "remux",
        source_video_codec: "hevc",
        source_video_resolution: "2160p",
        source_audio_codec: "eac3",
        target_video_codec: "h264",
        target_resolution: "1080p"
      }]
    })
    expect(playing).toMatchObject({
      video: { file: "4K · HEVC", sent: "1080p · H.264", method: "transcode" },
      audio: { file: "E-AC-3 5.1", method: "directStream" },
      controls: ["playback.stop"]
    })
  })

  it("nothing plays: an empty page; an answer that isn't Silo's is none", () => {
    expect(readBody(siloServer.playingRead, body("sessions-none"))).toEqual(Option.some([]))
    expect(readBody(siloServer.playingRead, "<html>")).toEqual(Option.none())
  })

  it("a session that says little: named after Silo, no timeline without a duration", () => {
    const read = (session: object) => playingFrom(Schema.decodeUnknownSync(Sessions)({ items: [session] }))
    expect(read({ session_id: "s", media_title: "", file_duration: null, client_name: null })).toEqual([{
      key: "playback:silo:s:",
      title: "Silo",
      player: "Silo",
      paused: false,
      remainingMs: null,
      positionMs: 0,
      runtimeMs: null
    }])
  })

  it("a play without a profile is its account's; one Silo matched to nothing is of no title", () => {
    const read = (session: object) =>
      playingFrom(Schema.decodeUnknownSync(Sessions)({ items: [{ session_id: "s", ...session }] }))[0]!
    expect(read({ username: "julie", profile_name: "" }).viewer).toBe("julie")
    expect(read({ username: "julie", profile_name: null, media_item_id: "unmatched-42" }).of).toBeUndefined()
    expect("viewer" in read({ username: "" })).toBe(false)
  })

  it("a playback's key names Silo, so its buttons go to Silo and never to Jellyfin or Plex", () => {
    expect(playbackServer(tv)).toBe("silo")
    expect(playbackServer("playback:plex:s9:101")).toBe("plex")
    expect(playbackServer("playback:s1:i1")).toBe("jellyfin")
    expect(sessionOf(tv)).toBe("7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c")
    expect(sessionOf("playback:plex:s9:101")).toBeNull()
    expect(sessionOf("playback:s1:i1")).toBeNull()
    expect(sessionOf("movie:tmdb:1")).toBeNull()
  })
})

describe("the players a playback flow can follow, as Silo's last plays name them", () => {
  it("the apps of its last plays, each once, the latest first; a play whose app said no name is Silo's", () => {
    expect(playersOf(Schema.decodeUnknownSync(History)(siloFixture("history")))).toEqual([
      "Silo Apple TV",
      "Infuse",
      "Silo Android",
      "Silo"
    ])
    expect(playersOf({ items: [] })).toEqual([])
    expect(siloServer.playersRead.path).toBe("/api/v2/admin/playback-history?limit=200")
  })
})

describe("the viewers an iPhone can choose, as Silo's last plays name them", () => {
  it("whom its last plays were for, each once, the latest first: Silo lists its profiles nowhere else", () => {
    expect(viewersOf(Schema.decodeUnknownSync(History)(siloFixture("history")))).toEqual(["Mathieu", "Julie"])
    expect(viewersOf({ items: [] })).toEqual([])
    expect(siloServer.viewersRead.path).toBe("/api/v2/admin/playback-history?limit=200")
  })
})

describe("Silo's titles", () => {
  const titles = (name: string, lookup: Parameters<typeof siloServer.library.latestRead>[0]) =>
    Option.getOrThrow(readBody(siloServer.library.latestRead(lookup, null), body(name)))

  it("asks for the title by the ids Silo names it by: a movie by TMDB then IMDb, a series by TVDB, TMDB, IMDb", () => {
    expect(siloServer.library.latestRead(dune, null).path).toBe(
      "/api/v2/admin/catalog/items?type=movie&limit=200&content_ids=movie-tmdb-693134&content_ids=movie-imdb-tt15239678"
    )
    expect(siloServer.library.latestRead(ourHouse([1]), null).path).toBe(
      "/api/v2/admin/catalog/items?type=series&limit=200&content_ids=series-tvdb-407046&content_ids=series-tmdb-157014"
    )
    expect(siloServer.library.listedAsRead).toBeUndefined()
  })

  it("found by an id Silo and the library share, never by name; nothing found is none", () => {
    expect(matchTitle(titles("movie", dune), dune)).toBe("movie-tmdb-693134")
    expect(matchTitle(titles("movie", dune), { ...dune, tmdbId: 1 })).toBe("movie-tmdb-693134")
    expect(matchTitle(titles("movie", dune), { _tag: "Movie", tmdbId: 1, title: "Dune: Part Two" })).toBeNull()
    expect(matchTitle(titles("series", ourHouse([1])), ourHouse([1]))).toBe("series-tvdb-407046")
    expect(matchTitle(titles("empty", dune), dune)).toBeNull()
  })

  it("a title's ids: those Silo lists, and the one its content id is made of when it lists none", () => {
    const read = (item: object) =>
      Option.getOrThrow(readBody(siloServer.library.latestRead(dune, null), JSON.stringify({ items: [item] })))
    expect(read({ content_id: "movie-tmdb-693134" })).toEqual([{ id: "movie-tmdb-693134", ids: [["tmdb", "693134"]] }])
    expect(read({ content_id: "movie-imdb-tt15239678", tmdb_id: null, imdb_id: "TT15239678" })).toEqual([
      { id: "movie-imdb-tt15239678", ids: [["imdb", "tt15239678"]] }
    ])
    // A title Silo couldn't match is named by its path: no id.
    expect(read({ content_id: "local-0a1b2c" })).toEqual([{ id: "local-0a1b2c", ids: [] }])
  })

  it("a series' episodes: those of the lookup, asked by their ids, made of the series'", () => {
    const read = siloServer.library.episodesRead("series-tvdb-407046", null, ourHouse([1, 2, 3, 4]))
    expect(read.path).toBe(
      "/api/v2/admin/catalog/items?type=episode&limit=200&content_ids=episode-tvdb-407046-1-1&content_ids=episode-tvdb-407046-1-2&content_ids=episode-tvdb-407046-1-3&content_ids=episode-tvdb-407046-1-4"
    )
    const onServer = Option.getOrThrow(readBody(read, body("episodes")))
    expect(hasEpisodes(onServer, ourHouse([1, 2, 3, 4]))).toBe(true)
    const later = siloServer.library.episodesRead("series-tvdb-407046", null, ourHouse([4, 5]))
    expect(hasEpisodes(Option.getOrThrow(readBody(later, body("episodes"))), ourHouse([4, 5]))).toBe(false)
    expect(Option.getOrThrow(readBody(read, body("empty")))).toEqual([])
  })

  it("more episodes than Silo answers in one read: the last 200 asked, the others taken as there once those are", () => {
    const pack = ourHouse(Array.from({ length: 205 }, (_, index) => index + 1))
    const read = siloServer.library.episodesRead("series-tvdb-407046", null, pack)
    const asked = new URLSearchParams(read.path.split("?")[1]).getAll("content_ids")
    expect([asked.length, asked[0], asked.at(-1)]).toEqual([
      200,
      "episode-tvdb-407046-1-6",
      "episode-tvdb-407046-1-205"
    ])
    const listed = (numbers: ReadonlyArray<number>) =>
      JSON.stringify({
        items: numbers.map((episode) => ({ content_id: "e", season_number: 1, episode_number: episode }))
      })
    const all = Array.from({ length: 200 }, (_, index) => index + 6)
    expect(hasEpisodes(Option.getOrThrow(readBody(read, listed(all))), pack)).toBe(true)
    expect(hasEpisodes(Option.getOrThrow(readBody(read, listed(all.slice(1)))), pack)).toBe(false)
  })
})

describe("what the home watched on Silo", () => {
  const history = Schema.decodeUnknownSync(History)(siloFixture("history"))
  const titles = Schema.decodeUnknownSync(Items)(siloFixture("titles"))

  it("an episode's series, by its content id", () => {
    expect(seriesOfEpisode("episode-tvdb-407046-1-3")).toBe("series-tvdb-407046")
    expect(seriesOfEpisode("movie-tmdb-693134")).toBeNull()
    expect(seriesOfEpisode("episode-local")).toBeNull()
  })

  it("each movie played and each series an episode of was, dated by its last play; another kind left out", () => {
    // An audiobook, and a play Silo didn't tie to a title, are no title to recommend from.
    expect([...playedTitles(history)]).toEqual([["series-tvdb-407046", 1_765_800_000], [
      "movie-tmdb-693134",
      1_765_700_000
    ]])
    expect(playedTitles({ items: [] }).size).toBe(0)
  })

  it("named by their TMDB id; one Silo knows no TMDB id of, or didn't describe, is left out", () => {
    const played = playedTitles(history)
    expect(watchedOf(played, titles)).toEqual([
      { kind: "movie", tmdbId: 693134, title: "Dune : Deuxième partie", playedAt: 1_765_700_000 },
      { kind: "series", tmdbId: 157014, title: "Notre maison", playedAt: 1_765_800_000 }
    ])
    const noTmdb = { items: [{ content_id: "movie-tmdb-693134", type: "movie", tmdb_id: "" }] }
    // Its content id still names its TMDB id.
    expect(watchedOf(played, noTmdb).map((title) => title.tmdbId)).toEqual([693134])
    const imdbOnly = { items: [{ content_id: "series-tvdb-407046", type: "series", imdb_id: "tt1" }] }
    expect(watchedOf(played, imdbOnly)).toEqual([])
    expect(watchedOf(new Map(), titles)).toEqual([])
  })

  const link = HomeReads.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provideMerge(testLink))
  const watchedWith = (routes: Parameters<typeof recordedHome>[0]) =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["silo"], answer: recordedHome(routes) })
      yield* home.connect
      const watched = yield* siloServer.watched(yield* HomeReads)
      return { watched, paths: home.calls.map((call: Call) => call.path) }
    }).pipe(Effect.provide(link))

  it.effect("two reads: the plays watched to their end, anyone's, then the titles played with their ids", () =>
    Effect.gen(function*() {
      const { paths, watched } = yield* watchedWith({
        "silo GET /api/v2/admin/playback-history": "silo/history.json",
        "silo GET /api/v2/admin/catalog/items": "silo/titles.json"
      })
      expect(watched.map((title) => [title.kind, title.tmdbId])).toEqual([["movie", 693134], ["series", 157014]])
      expect(paths).toEqual([historyRead.path, titlesRead(["series-tvdb-407046", "movie-tmdb-693134"]).path])
      expect(paths).toEqual([
        "/api/v2/admin/playback-history?completed=true&limit=200",
        "/api/v2/admin/catalog/items?limit=200&content_ids=movie-tmdb-693134&content_ids=series-tvdb-407046"
      ])
    }))

  it.effect("Silo silent, nothing played, or its titles unread: nothing watched, and no read for nothing", () =>
    Effect.gen(function*() {
      expect((yield* watchedWith({ "silo GET /api/v2/admin/playback-history": { status: 500 } })).watched).toEqual([])
      const none = yield* watchedWith({ "silo GET /api/v2/admin/playback-history": "silo/sessions-none.json" })
      expect(none).toEqual({ watched: [], paths: [historyRead.path] })
      expect((yield* watchedWith({ "silo GET /api/v2/admin/playback-history": "silo/history.json" })).watched)
        .toEqual([])
    }))
})

const link = HomeReads.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provideMerge(testLink))

describe("Silo integration", () => {
  const silo = mediaServerIntegration(siloServer)

  it.effect("playback: its sessions watched only with a playback flow on; started, then position, then stopped", () =>
    Effect.gen(function*() {
      const watcher = (yield* silo).watcher!
      expect(watcher.watches(ctx([download], []))).toEqual([])
      const [watch] = watcher.watches(ctx([playback], []))
      expect(watch).toEqual({
        id: watchIds.sessions,
        service: "silo",
        path: "/api/v2/admin/sessions?limit=200",
        everySeconds: 15
      })
      const read = (name: string, status = 200) =>
        Effect.map(
          watcher.read({ watch: watch!, status, body: body(name) }, ctx([playback], [])),
          (events) => events.map((event) => [event.type, event.subject?.key])
        )
      expect(yield* read("sessions")).toEqual([["playback.started", tv], ["playback.started", infuse]])
      expect(yield* read("sessions")).toEqual([["playback.progress", tv], ["playback.progress", infuse]])
      // Silo not answering (its key refused, say) stops nothing: what played is still thought to play.
      expect(yield* read("sessions", 403)).toEqual([])
      expect(yield* read("sessions-none")).toEqual([["playback.stopped", tv], ["playback.stopped", infuse]])
    }).pipe(Effect.provide(link)))

  it.effect("the title of what plays is in Silo's own id of it: nothing is asked", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["silo"], answer: recordedHome({}) })
      yield* home.connect
      const watcher = (yield* silo).watcher!
      const [watch] = watcher.watches(ctx([playback], []))
      const events = yield* watcher.read({ watch: watch!, status: 200, body: body("sessions") }, ctx([playback], []))
      expect(events.map((event) => event.subject?.kind === "playback" ? event.subject.of : undefined)).toEqual([
        { kind: "series", tvdbId: 371980 },
        { kind: "movie", tmdbId: 693134 }
      ])
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(link)))

  it.effect("a title Silo names by its IMDb id alone: its other ids are asked of Silo", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["silo"],
        answer: recordedHome({
          "silo GET /api/v2/admin/catalog/items": {
            json: { items: [{ content_id: "movie-imdb-tt15239678", type: "movie", tmdb_id: "693134" }] }
          }
        })
      })
      yield* home.connect
      const watcher = (yield* silo).watcher!
      const [watch] = watcher.watches(ctx([playback], []))
      const playing = JSON.stringify({ items: [{ session_id: "s", media_item_id: "movie-imdb-tt15239678" }] })
      const events = yield* watcher.read({ watch: watch!, status: 200, body: playing }, ctx([playback], []))
      expect(events.map((event) => event.subject?.kind === "playback" ? event.subject.of : undefined)).toEqual([
        { kind: "movie", tmdbId: 693134 }
      ])
      expect(home.calls.map((call) => call.path)).toEqual([
        "/api/v2/admin/catalog/items?limit=200&content_ids=movie-imdb-tt15239678"
      ])
    }).pipe(Effect.provide(link)))

  it.effect("availability of a movie: found by its ids; no user to list the library as", () =>
    Effect.gen(function*() {
      const watcher = (yield* silo).watcher!
      const context = ctx([download], [activity({ lookup: dune })])
      const [watch, ...others] = watcher.watches(context)
      expect(others).toEqual([])
      expect(watch).toMatchObject({ id: watchIds.find("movie:tmdb:693134"), service: "silo", everySeconds: 15 })
      expect(yield* watcher.read({ watch: watch!, status: 200, body: body("empty") }, context)).toEqual([])
      const events = yield* watcher.read({ watch: watch!, status: 200, body: body("movie") }, context)
      expect(events.map((event) => [event.type, event.subject?.key])).toEqual([
        ["media.available", "movie:tmdb:693134"]
      ])
    }).pipe(Effect.provide(link)))

  it.effect("availability of episodes: the series by its ids, then its episodes once each has a file", () =>
    Effect.gen(function*() {
      const watcher = (yield* silo).watcher!
      const waiting = (episodes: Array<number>) =>
        activity({ subjectKey: "series:tvdb:407046", lookup: ourHouse(episodes) })
      const pack = ctx([download], [waiting([1, 2, 3, 4])])
      const [find] = watcher.watches(pack)
      expect(yield* watcher.read({ watch: find!, status: 200, body: body("series") }, pack)).toEqual([])
      const [episodes] = watcher.watches(pack)
      expect(episodes).toMatchObject({
        id: watchIds.episodes("series:tvdb:407046"),
        path: siloServer.library.episodesRead("series-tvdb-407046", null, ourHouse([1, 2, 3, 4])).path
      })
      const listed = body("episodes")
      expect((yield* watcher.read({ watch: episodes!, status: 200, body: listed }, pack)).map((event) => event.type))
        .toEqual(["media.available"])
      const later = ctx([download], [waiting([5])])
      expect(yield* watcher.read({ watch: episodes!, status: 200, body: listed }, later)).toEqual([])
    }).pipe(Effect.provide(link)))

  it.effect("Pause or Resume by what the playback does now, Stop: each an administrator's command, applied once", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["silo"],
        answer: recordedHome({
          "silo POST /api/v2/admin/sessions/7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c/pause": { status: 202 },
          "silo POST /api/v2/admin/sessions/2d4f6b8a0c1e4f3a8b7c6d5e4f3a2b1c/resume": { status: 202 },
          "silo POST /api/v2/admin/sessions/7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c/stop": { status: 202 },
          // A command Silo refuses (one it holds as stale, say): said, not swallowed.
          "silo POST /api/v2/admin/sessions/2d4f6b8a0c1e4f3a8b7c6d5e4f3a2b1c/stop": { status: 409 }
        })
      })
      yield* home.connect
      const integration = yield* silo
      const watcher = integration.watcher!
      const [watch] = watcher.watches(ctx([playback], []))
      const press = (action: "playback.playPause" | "playback.stop", subjectKey: string) =>
        integration.actions[action]!(activity({ subjectKey }))

      // Before Silo's sessions are read (Quai Home just started), whether it plays isn't known: Stop alone works.
      const notPlaying = (yield* Effect.flip(press("playback.playPause", tv))).message
      expect(notPlaying).toEqual("Silo: this playback no longer plays")
      expect(inLanguage(notPlaying, "fr")).toBe("Silo\u00a0: cette lecture est terminée")
      yield* watcher.read({ watch: watch!, status: 200, body: body("sessions") }, ctx([playback], []))
      yield* press("playback.playPause", tv)
      yield* press("playback.playPause", infuse)
      yield* press("playback.stop", tv)
      expect(home.calls.map((call) => [call.method, call.path])).toEqual([
        ["POST", "/api/v2/admin/sessions/7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c/pause"],
        ["POST", "/api/v2/admin/sessions/2d4f6b8a0c1e4f3a8b7c6d5e4f3a2b1c/resume"],
        ["POST", "/api/v2/admin/sessions/7c1e9a2f4b8d4e6a9f3c2b1a0d9e8f7c/stop"]
      ])
      // Each command a new identity: a UUID, and the time pressed as its number, which rises.
      const bodies = home.calls.map((call) => call.body as { command_id: string; sequence: number; reason: string })
      expect(new Set(bodies.map((sent) => sent.command_id)).size).toBe(3)
      for (const sent of bodies) {
        expect(sent.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
        expect(sent).toMatchObject({ sequence: expect.any(Number), reason: "From Quai" })
      }
      expect((yield* Effect.flip(press("playback.stop", infuse))).message).toEqual("Silo: HTTP 409")
      expect((yield* Effect.flip(press("playback.stop", "movie:tmdb:1"))).message).toEqual("Not a playback.")
      // A Jellyfin or Plex playback is none of Silo's.
      expect((yield* Effect.flip(press("playback.stop", "playback:s1:i1"))).message).toEqual(
        "Silo: not a playback of its own"
      )
      const onPlex = (yield* Effect.flip(press("playback.stop", "playback:plex:s9:101"))).message
      expect(onPlex).toEqual("Silo: not a playback of its own")
      expect(inLanguage(onPlex, "fr")).toBe("Silo\u00a0: ce n'est pas une de ses lectures")
    }).pipe(Effect.provide(link)))
})

describe("the home's media servers, with Silo", () => {
  it("every one Quai Home reaches, Jellyfin first, then Plex, then Silo", () => {
    expect(mediaServersOf(["silo", "radarr", "plex", "jellyfin"]).map((server) => server.service)).toEqual([
      "jellyfin",
      "plex",
      "silo"
    ])
    expect(mediaServersOf(["silo"]).map((server) => server.service)).toEqual(["silo"])
  })
})
