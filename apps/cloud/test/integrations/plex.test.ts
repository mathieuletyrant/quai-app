import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguage } from "@quai/api"
import { type Activity, emptyState, onEvent } from "@quai/domain/flows/Engine.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { readBody, type WatchContext } from "@quai/domain/integrations/Integration.ts"
import {
  hasEpisodes,
  knownPlayers,
  matchTitle,
  mediaServerIntegration,
  offeredViewers,
  playbackServer,
  watchIds as watchIdsOf
} from "@quai/domain/integrations/mediaServer.ts"
import { mediaServersOf } from "@quai/domain/integrations/mediaServers.ts"
import {
  Accounts,
  clientsRead,
  Devices,
  History,
  historyRead,
  playedTitles,
  playersOf,
  playingFrom,
  plexServer,
  sessionOf,
  Sessions,
  Titles,
  titlesRead,
  viewersOf,
  watchedOf
} from "@quai/domain/integrations/plex.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Layer, Option, Schema } from "effect"
import { type Call, makeFakeHome, recordedHome, testLink } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { download, playback } from "../flows/helpers.ts"

// Plex's answers here are written from its published API (developer.plex.tv/pms), not recorded
// from a server: none was at hand.
const plexFixture = (name: string) => fixture(`plex/${name}.json`)
const body = (name: string) => JSON.stringify(plexFixture(name))
const watchIds = watchIdsOf("plex")
const sessions = Schema.decodeUnknownSync(Sessions)(plexFixture("sessions"))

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
  services: ["plex"],
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})

const tv = "playback:plex:k3x9q2mfp7w1zr8tyv5n:233"
const chrome = "playback:plex:b7n4c1x8z2m5q9w3e6r0:101"

describe("Plex sessions", () => {
  it("reads what plays: an episode titled as Jellyfin's, its player, milliseconds as Plex counts them", () => {
    expect(playingFrom(sessions)).toEqual([
      {
        key: tv,
        title: "Severance · S02E03",
        player: "TV Salon",
        paused: false,
        remainingMs: 2_400_000,
        positionMs: 1_200_000,
        runtimeMs: 3_600_000,
        remote: { player: "a1b2c3d4e5f6-tv" },
        // Who plays it, and the series its episode is of, by Plex's id: its ids are asked next.
        viewer: "mathieu",
        of: { kind: "series", id: "210" },
        app: "Apple TV"
      },
      {
        key: chrome,
        title: "Dune: Part Two",
        player: "Chrome",
        paused: true,
        remainingMs: 4_980_000,
        positionMs: 4_980_000,
        runtimeMs: 9_960_000,
        remote: { player: "9f8e7d6c5b4a-chrome" },
        viewer: "julie",
        of: { kind: "movie", id: "101" },
        app: "Plex Web"
      }
    ])
  })

  it("streams Plex writes otherwise than expected: the playback stays, without them", () => {
    const [first] = sessions.MediaContainer.Metadata!
    const odd = { MediaContainer: { Metadata: [{ ...first!, Media: "none", TranscodeSession: 3 }] } }
    const [playing] = playingFrom(Schema.decodeUnknownSync(Sessions)(odd))
    expect(playing?.title).toBe("Severance · S02E03")
    expect("video" in playing! || "audio" in playing! || "file" in playing!).toBe(false)
  })

  it("a song: its audio alone, sent as it is or converted", () => {
    const [first] = sessions.MediaContainer.Metadata!
    const song = (more: object) => {
      const Media = [{ audioCodec: "flac", audioChannels: 2, Part: [{ Stream: [{ streamType: 2, codec: "flac" }] }] }]
      const odd = { MediaContainer: { Metadata: [{ ...first!, type: "track", Media, ...more }] } }
      return playingFrom(Schema.decodeUnknownSync(Sessions)(odd))[0]
    }
    expect(song({})).toMatchObject({ audio: { file: "FLAC 2.0", method: "directPlay" } })
    expect(song({})).not.toHaveProperty("video")
    const converted = song({ TranscodeSession: { audioDecision: "transcode", sourceAudioCodec: "flac" } })
    expect(converted?.audio?.method).toBe("transcode")
    expect(converted).not.toHaveProperty("video")
  })

  it("the players Plex commands: those that take playback, or don't say; none is none, not unreadable", () => {
    const of = (container: object) => readBody(clientsRead, JSON.stringify({ MediaContainer: container }))
    expect(readBody(clientsRead, body("clients"))).toEqual(Option.some(["a1b2c3d4e5f6-tv"]))
    expect(of({ size: 1, Server: [{ machineIdentifier: "old" }] })).toEqual(Option.some(["old"]))
    expect(of({ size: 0 })).toEqual(Option.some([]))
    // Some, under a name Quai doesn't know: not "none".
    expect(of({ size: 2, Client: [] })).toEqual(Option.none())
    // Nothing said at all: not "none" either.
    expect(of({})).toEqual(Option.none())
    expect(clientsRead.keptMs).toBe(plexServer.playingRead.keptMs)
  })

  it("nothing plays: Plex leaves the list out, which is none, not an answer Quai can't read", () => {
    expect(readBody(plexServer.playingRead, body("sessions-none"))).toEqual(Option.some([]))
    expect(readBody(plexServer.playingRead, "<MediaContainer size=\"0\"/>")).toEqual(Option.none())
  })

  it("a session without its id, or with nothing known of its item, is left out; one without a runtime has no timeline", () => {
    const read = (item: object) =>
      playingFrom(Schema.decodeUnknownSync(Sessions)({ MediaContainer: { Metadata: [item] } }))
    expect(read({ ratingKey: "1", title: "Dune" })).toEqual([])
    expect(read({ title: "Dune", Session: { id: "s" } })).toEqual([])
    expect(read({ ratingKey: 1, Session: { id: "s" } })).toEqual([{
      key: "playback:plex:s:1",
      title: "Plex",
      player: "Plex",
      paused: false,
      remainingMs: null,
      positionMs: 0,
      runtimeMs: null,
      remote: {}
    }])
  })

  it("a playback's key names Plex, so its buttons go to Plex and never to Jellyfin", () => {
    expect(playbackServer(tv)).toBe("plex")
    expect(playbackServer("playback:s1:i1")).toBe("jellyfin")
    expect(sessionOf(tv)).toBe("k3x9q2mfp7w1zr8tyv5n")
    expect(sessionOf("playback:s1:i1")).toBeNull()
    expect(sessionOf("movie:tmdb:1")).toBeNull()
  })
})

describe("the players a playback flow can follow, as Plex lists its devices", () => {
  const players = playersOf(Schema.decodeUnknownSync(Devices)(plexFixture("devices")))

  it("its devices by name, once each, a nameless one left out; none when Plex lists none", () => {
    expect(players).toEqual(["TV Salon", "Chrome"])
    expect(playersOf({ MediaContainer: {} })).toEqual([])
    expect(plexServer.playersRead.path).toBe("/devices")
  })

  it("the names its sessions carry are among them: a playback's player is one a flow can follow", () => {
    const playing = playingFrom(Schema.decodeUnknownSync(Sessions)(plexFixture("sessions")))
    expect(playing.map((entry) => entry.player).filter((player) => !players.includes(player))).toEqual([])
  })

  it("a home with both servers lists the players of both, a name both know once, Jellyfin's first", () => {
    const jellyfin = ["Salon TV", "Chrome"]
    expect(knownPlayers([Option.some(jellyfin), Option.some(players)])).toEqual(["Salon TV", "Chrome", "TV Salon"])
    // One server silent: the other's players alone; both silent, or no server: none.
    expect(knownPlayers([Option.none(), Option.some(players)])).toEqual(players)
    expect(knownPlayers([Option.none(), Option.none()])).toEqual([])
    expect(knownPlayers([])).toEqual([])
  })
})

describe("the viewers an iPhone can choose, as Plex lists its accounts", () => {
  const viewers = viewersOf(Schema.decodeUnknownSync(Accounts)(plexFixture("accounts")))

  it("its accounts by name, once each, the one without a name left out; none when Plex lists none", () => {
    expect(viewers).toEqual(["mathieu", "julie", "Guest"])
    expect(viewersOf({ MediaContainer: {} })).toEqual([])
  })

  it("a home with both servers offers the viewers of both, a name both know once, those chosen first", () => {
    const jellyfin = ["Admin", "Guest"]
    expect(offeredViewers([], [Option.some(jellyfin), Option.some(viewers)])).toEqual([
      "Admin",
      "Guest",
      "mathieu",
      "julie"
    ])
    expect(offeredViewers(["julie", "Gone"], [Option.some(jellyfin), Option.some(viewers)])).toEqual([
      "julie",
      "Gone",
      "Admin",
      "Guest",
      "mathieu"
    ])
    // One server silent: the other's viewers alone; both silent, or no server: those chosen alone.
    expect(offeredViewers([], [Option.none(), Option.some(viewers)])).toEqual(viewers)
    expect(offeredViewers(["julie"], [Option.none(), Option.none()])).toEqual(["julie"])
    expect(offeredViewers([], [])).toEqual([])
  })
})

describe("Plex's titles", () => {
  const titles = (name: string, lookup: Parameters<typeof plexServer.library.latestRead>[0]) =>
    Option.getOrThrow(readBody(plexServer.library.latestRead(lookup, null), body(name)))
  const dune = { _tag: "Movie" as const, tmdbId: 693134, title: "Dune: Part Two" }
  const ourHouse = { _tag: "Episodes" as const, tvdbId: 407046, title: "Our House (2022)", episodes: [] }

  it("found by an id Plex and the library share, never by name; a title Plex matched to nothing has none", () => {
    expect(matchTitle(titles("latest-movies", dune), dune)).toBe("101")
    expect(matchTitle(titles("latest-movies", dune), { ...dune, tmdbId: 1 })).toBeNull()
    expect(matchTitle(titles("latest-movies", dune), { ...dune, tmdbId: 1, imdbId: "tt15239678" })).toBe("101")
    // A namesake with another TVDB id isn't it; a movie's TVDB id never finds a series.
    expect(matchTitle(titles("latest-shows", ourHouse), ourHouse)).toBe("210")
    expect(matchTitle(titles("latest-movies", dune), { ...ourHouse, tvdbId: 693134 })).toBeNull()
  })

  it("asks for the latest of the lookup's kind, a series by its last episode added", () => {
    expect(plexServer.library.latestRead(dune, null).path).toBe(
      "/library/all?type=1&sort=addedAt%3Adesc&includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=100"
    )
    expect(plexServer.library.latestRead(ourHouse, null).path).toBe(
      "/library/all?type=2&sort=episode.addedAt%3Adesc&includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=100"
    )
    expect(plexServer.library.listedAsRead).toBeUndefined()
  })

  it("a series' episodes: those Plex lists have a file", () => {
    const read = plexServer.library.episodesRead("210", null, ourHouse)
    expect(read.path).toBe("/library/metadata/210/allLeaves")
    const onServer = Option.getOrThrow(readBody(read, body("leaves-notre-maison")))
    const pack = (episodes: Array<number>) => ({
      ...ourHouse,
      episodes: episodes.map((episode) => ({ season: 1, episode }))
    })
    expect(hasEpisodes(onServer, pack([1, 2, 3, 4]))).toBe(true)
    expect(hasEpisodes(onServer, pack([4, 5]))).toBe(false)
    expect(Option.getOrThrow(readBody(read, JSON.stringify({ MediaContainer: { size: 0 } })))).toEqual([])
  })
})

describe("what the home watched on Plex", () => {
  const history = Schema.decodeUnknownSync(History)(plexFixture("history"))
  const titles = Schema.decodeUnknownSync(Titles)(plexFixture("titles"))

  it("each movie played and each series an episode of was, by Plex's id, dated by its last play", () => {
    // A movie Plex no longer has and a track are no title to recommend from.
    expect([...playedTitles(history)]).toEqual([["210", 1_765_800_000], ["101", 1_765_700_000]])
    expect(playedTitles({ MediaContainer: {} }).size).toBe(0)
  })

  it("named by their TMDB id; one Plex knows no TMDB id of, or didn't describe, is left out", () => {
    const played = playedTitles(history)
    expect(watchedOf(played, titles)).toEqual([
      { kind: "movie", tmdbId: 693134, title: "Dune : Deuxième partie", playedAt: 1_765_700_000 },
      { kind: "series", tmdbId: 157014, title: "Notre maison", playedAt: 1_765_800_000 }
    ])
    const noTmdb = { MediaContainer: { Metadata: [{ ratingKey: "101", type: "movie", Guid: [{ id: "imdb://tt1" }] }] } }
    expect(watchedOf(played, noTmdb)).toEqual([])
    expect(watchedOf(new Map(), titles)).toEqual([])
  })

  const link = HomeReads.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provideMerge(testLink))
  const watchedWith = (routes: Parameters<typeof recordedHome>[0]) =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["plex"], answer: recordedHome(routes) })
      yield* home.connect
      const watched = yield* plexServer.watched(yield* HomeReads)
      return { watched, paths: home.calls.map((call: Call) => call.path) }
    }).pipe(Effect.provide(link))

  it.effect("two reads: the plays, anyone's, then the titles played with their ids", () =>
    Effect.gen(function*() {
      const { paths, watched } = yield* watchedWith({
        "plex GET /status/sessions/history/all": "plex/history.json",
        "plex GET /library/metadata/101,210": "plex/titles.json"
      })
      expect(watched.map((title) => [title.kind, title.tmdbId])).toEqual([["movie", 693134], ["series", 157014]])
      expect(paths).toEqual([historyRead.path, titlesRead(["210", "101"]).path])
      expect(paths[1]).toBe("/library/metadata/101,210?includeGuids=1")
    }))

  it.effect("Plex silent, nothing played, or its titles unread: nothing watched, and no read for nothing", () =>
    Effect.gen(function*() {
      expect((yield* watchedWith({ "plex GET /status/sessions/history/all": { status: 500 } })).watched).toEqual([])
      const none = yield* watchedWith({ "plex GET /status/sessions/history/all": { json: { MediaContainer: {} } } })
      expect(none).toEqual({ watched: [], paths: [historyRead.path] })
      expect((yield* watchedWith({ "plex GET /status/sessions/history/all": "plex/history.json" })).watched).toEqual(
        []
      )
    }))
})

const link = HomeReads.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provideMerge(testLink))

describe("Plex integration", () => {
  const plex = mediaServerIntegration(plexServer)

  it.effect("playback: its sessions watched only with a playback flow on; started, then position, then stopped", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      expect(watcher.watches(ctx([download], []))).toEqual([])
      const [watch] = watcher.watches(ctx([playback], []))
      expect(watch).toEqual({ id: watchIds.sessions, service: "plex", path: "/status/sessions", everySeconds: 15 })
      const read = (name: string, status = 200) =>
        Effect.map(
          watcher.read({ watch: watch!, status, body: body(name) }, ctx([playback], [])),
          (events) => events.map((event) => [event.type, event.subject?.key])
        )
      expect(yield* read("sessions")).toEqual([["playback.started", tv], ["playback.started", chrome]])
      expect(yield* read("sessions")).toEqual([["playback.progress", tv], ["playback.progress", chrome]])
      // Plex not answering stops nothing: what played is still thought to play.
      expect(yield* read("sessions", 503)).toEqual([])
      expect(yield* read("sessions-none")).toEqual([["playback.stopped", tv], ["playback.stopped", chrome]])
    }).pipe(Effect.provide(link)))

  it.effect("the titles of what plays are asked of Plex by its ids, both in one read, once", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["plex"],
        answer: recordedHome({ "plex GET /library/metadata/101,210": "plex/titles.json" })
      })
      yield* home.connect
      const watcher = (yield* plex).watcher!
      const [watch] = watcher.watches(ctx([playback], []))
      const read = Effect.map(
        watcher.read({ watch: watch!, status: 200, body: body("sessions") }, ctx([playback], [])),
        (events) => events.map((event) => event.subject?.kind === "playback" ? event.subject.of : undefined)
      )
      const titles = [{ kind: "series", tmdbId: 157014, tvdbId: 407046 }, { kind: "movie", tmdbId: 693134 }]
      expect(yield* read).toEqual(titles)
      expect(yield* read).toEqual(titles)
      // Which players it commands is asked too, for the buttons.
      expect(home.calls.map((call) => call.path).filter((path) => path !== "/clients")).toEqual([
        "/library/metadata/101,210?includeGuids=1"
      ])
    }).pipe(Effect.provide(link)))

  it.effect("availability of a movie: among the latest by its id; no user to list the library as", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const waiting = activity({ lookup: { _tag: "Movie", tmdbId: 693134, title: "Dune: Part Two" } })
      const context = ctx([download], [waiting])
      const [watch, ...others] = watcher.watches(context)
      expect(others).toEqual([])
      expect(watch).toMatchObject({ id: watchIds.find("movie:tmdb:693134"), service: "plex", everySeconds: 15 })
      const empty = JSON.stringify({ MediaContainer: { size: 0 } })
      expect(yield* watcher.read({ watch: watch!, status: 200, body: empty }, context)).toEqual([])
      const events = yield* watcher.read({ watch: watch!, status: 200, body: body("latest-movies") }, context)
      expect(events.map((event) => [event.type, event.subject?.key])).toEqual([
        ["media.available", "movie:tmdb:693134"]
      ])
    }).pipe(Effect.provide(link)))

  it.effect("after import a movie outside the newest hundred is found without losing the latest watch", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const lookup = { _tag: "Movie" as const, tmdbId: 693134, title: "Dune" }
      const flow = {
        ...download,
        steps: download.steps.map((step) => step.id === "importing" ? { ...step, on: "media.imported" as const } : step)
      }
      const waiting = activity({ lookup })
      const context = ctx([flow], [waiting])
      const later = { ...context, now: 15_000 }
      const [latest] = watcher.watches(context)
      const watches = watcher.watches(later)
      expect(watches).toContainEqual(latest)
      const older = watches.find((watch) => watch.path.includes("Container-Start=100"))
      expect(older).toBeDefined()
      const events = yield* watcher.read({ watch: older!, status: 200, body: body("latest-movies") }, later)
      expect(events.map((event) => event.type)).toEqual(["media.available"])
      expect(watcher.watches(ctx([flow], []))).toEqual([])
    }).pipe(Effect.provide(link)))

  it.effect("a single step on Imported can end on availability without a Ready to watch step", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const steps = [{ ...download.steps[2]!, on: "media.imported" as const }]
      const flows = [{ ...download, steps, endOn: "media.available" as const }]
      const lookup = { _tag: "Movie" as const, tmdbId: 693134, title: "Dune" }
      const subject = {
        kind: "media" as const,
        key: "movie:tmdb:693134",
        title: "Dune",
        mediaType: "movie" as const,
        lookup
      }
      const { state } = onEvent(emptyState, flows, { type: "media.imported", subject }, 0)
      const context = ctx(flows, [...state.activities.values()])
      expect(watcher.watches(context)).toHaveLength(1)
      const later = { ...context, now: 15000 }
      const watch = watcher.watches(later).find((item) => item.id === watchIds.older("Movie", 100))!
      const events = yield* watcher.read({ watch, status: 200, body: body("latest-movies") }, later)
      expect(onEvent(state, flows, events[0]!, later.now).pushes.map((push) => push._tag)).toEqual(["End"])
    }).pipe(Effect.provide(link)))

  it.effect("a series on an older page cannot confirm a download whose episodes are still unknown", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const pack = activity({
        imported: true,
        subjectKey: "series:tvdb:407046",
        lookup: { _tag: "Episodes", tvdbId: 407046, title: "Our House", episodes: [] }
      })
      const context = ctx([download], [pack])
      watcher.watches(context)
      const later = { ...context, now: 15000 }
      const watch = watcher.watches(later).find((item) => item.id === watchIds.older("Episodes", 100))!
      yield* watcher.read({ watch, status: 200, body: body("latest-shows") }, later)
      const leaves = watcher.watches(later).find((item) => item.path.endsWith("/210/allLeaves"))!
      const empty = JSON.stringify({ MediaContainer: { size: 0 } })
      expect(yield* watcher.read({ watch: leaves, status: 200, body: empty }, later)).toEqual([])
    }).pipe(Effect.provide(link)))

  it.effect("one older page for several imports, paced across failures, keeping movies and series apart", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const movie = activity({ imported: true, lookup: { _tag: "Movie", tmdbId: 693134, title: "Dune" } })
      const pack = activity({
        imported: true,
        subjectKey: "series:tvdb:407046",
        lookup: { _tag: "Episodes", tvdbId: 407046, title: "Our House", episodes: [{ season: 1, episode: 4 }] }
      })
      const at = (now: number) => ({ ...ctx([download], [movie, { ...movie, key: "other" }, pack]), now })
      const older = (now: number) =>
        watcher.watches(at(now)).filter((watch) => watch.path.includes("Container-Start=100"))
      expect(older(0)).toEqual([])
      expect(older(14999)).toEqual([])
      const pages = older(15000)
      expect(pages).toHaveLength(2)
      const first = pages.find((watch) => watch.path.includes("type=1"))!
      const shows = pages.find((watch) => watch.path.includes("type=2"))!
      for (const status of [503, 200]) {
        expect(yield* watcher.read({ watch: first, status, body: "unreadable" }, at(15000))).toEqual([])
        expect(older(15000)).toContainEqual(first)
      }
      const Metadata = Array.from({ length: 100 }, (_, index) => ({ ratingKey: index, Guid: [{ id: "tmdb://1" }] }))
      const full = JSON.stringify({ MediaContainer: { Metadata } })
      expect(yield* watcher.read({ watch: first, status: 200, body: full }, at(15000))).toEqual([])
      expect(yield* watcher.read({ watch: shows, status: 200, body: body("latest-shows") }, at(15000))).toEqual([])
      const leaves = watcher.watches(at(15000)).find((watch) => watch.path.endsWith("/210/allLeaves"))!
      const incomplete = JSON.stringify({ MediaContainer: { Metadata: [{ parentIndex: 1, index: 1 }] } })
      expect(yield* watcher.read({ watch: leaves, status: 200, body: incomplete }, at(15000))).toEqual([])
      expect(yield* watcher.read({ watch: leaves, status: 200, body: body("leaves-notre-maison") }, at(15000)))
        .toHaveLength(1)
      const next = (now: number) => watcher.watches(at(now)).find((watch) => watch.path.includes("Container-Start=200"))
      expect(next(29999)).toBeUndefined()
      const second = next(30000)!
      expect(yield* watcher.read({ watch: first, status: 200, body: body("latest-movies") }, at(30000))).toEqual([])
      expect(yield* watcher.read({ watch: second, status: 200, body: body("latest-movies") }, at(30000))).toHaveLength(
        1
      )
      expect(older(329999)).toEqual([])
      expect(older(330000)).toHaveLength(1)
      expect(watcher.watches(ctx([download], []))).toEqual([])
      expect(watcher.watches({ ...ctx([download], [{ ...movie, imported: false }]), now: 400000 })).toHaveLength(1)
    }).pipe(Effect.provide(link)))

  it.effect("a server repeating the same full page does not keep advancing the offset", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const lookup = { _tag: "Movie" as const, tmdbId: 693134, title: "Dune" }
      const context = ctx([download], [activity({ lookup, imported: true })])
      const at = (now: number) => ({ ...context, now })
      watcher.watches(context)
      const Metadata = Array.from({ length: 100 }, (_, index) => ({ ratingKey: index }))
      const full = JSON.stringify({ MediaContainer: { Metadata } })
      for (const now of [15_000, 30_000]) {
        const watch = watcher.watches(at(now)).find((item) => item.id.includes(":older:"))!
        expect(yield* watcher.read({ watch, status: 200, body: full }, at(now))).toEqual([])
      }
      expect(watcher.watches(at(45_000)).map((watch) => watch.id)).toEqual([watchIds.find("movie:tmdb:693134")])
    }).pipe(Effect.provide(link)))

  it.effect("availability of episodes: the series among the latest, then its episodes once each has a file", () =>
    Effect.gen(function*() {
      const watcher = (yield* plex).watcher!
      const ourHouse = (episodes: Array<number>) =>
        activity({
          subjectKey: "series:tvdb:407046",
          lookup: {
            _tag: "Episodes",
            tvdbId: 407046,
            title: "Our House (2022)",
            episodes: episodes.map((episode) => ({ season: 1, episode }))
          }
        })
      const pack = ctx([download], [ourHouse([1, 2, 3, 4])])
      const [find] = watcher.watches(pack)
      expect(yield* watcher.read({ watch: find!, status: 200, body: body("latest-shows") }, pack)).toEqual([])
      const [episodes] = watcher.watches(pack)
      expect(episodes).toMatchObject({
        id: watchIds.episodes("series:tvdb:407046"),
        path: "/library/metadata/210/allLeaves"
      })
      const leaves = body("leaves-notre-maison")
      expect((yield* watcher.read({ watch: episodes!, status: 200, body: leaves }, pack)).map((event) => event.type))
        .toEqual(["media.available"])
      const later = ctx([download], [ourHouse([5])])
      expect(yield* watcher.read({ watch: episodes!, status: 200, body: leaves }, later)).toEqual([])
    }).pipe(Effect.provide(link)))

  it.effect("Stop ends the session from the server; Play / Pause goes to the player, by what it does now", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["plex"],
        answer: recordedHome({
          "plex POST /status/sessions/terminate": (call) =>
            call.path.includes("sessionId=k3x9") ? { status: 200 } : { status: 401 },
          "plex GET /player/playback/pause": { status: 200 },
          "plex GET /player/playback/play": { status: 200 }
        })
      })
      yield* home.connect
      const integration = yield* plex
      const watcher = integration.watcher!
      const [watch] = watcher.watches(ctx([playback], []))
      const press = (action: "playback.playPause" | "playback.stop", subjectKey: string) =>
        integration.actions[action]!(activity({ subjectKey }))

      // Before Plex's sessions are read (Quai Home just started), the player isn't known: Stop alone works.
      const unknownPlayer = (yield* Effect.flip(press("playback.playPause", tv))).message
      expect(unknownPlayer).toEqual("Plex: this player takes no remote control")
      expect(inLanguage(unknownPlayer, "fr")).toBe("Plex\u00a0: ce lecteur ne se pilote pas à distance")
      yield* watcher.read({ watch: watch!, status: 200, body: body("sessions") }, ctx([playback], []))
      yield* press("playback.playPause", tv)
      yield* press("playback.playPause", chrome)
      yield* press("playback.stop", tv)
      // Its remote's calls: the reading also asked the titles of what plays, and the players Plex commands.
      const remote = home.calls.filter((call) =>
        !call.path.startsWith("/library/metadata/") && call.path !== "/clients"
      )
      expect(remote.map((call) => [call.method, call.path])).toEqual([
        ["GET", "/player/playback/pause?type=video&commandID=1&X-Plex-Target-Client-Identifier=a1b2c3d4e5f6-tv"],
        ["GET", "/player/playback/play?type=video&commandID=1&X-Plex-Target-Client-Identifier=9f8e7d6c5b4a-chrome"],
        ["POST", "/status/sessions/terminate?sessionId=k3x9q2mfp7w1zr8tyv5n&reason=Stopped+from+Quai"]
      ])
      // Without a Plex Pass, Plex refuses to end a session: said, not swallowed.
      expect((yield* Effect.flip(press("playback.stop", chrome))).message).toEqual("Plex: HTTP 401")
      expect((yield* Effect.flip(press("playback.stop", "movie:tmdb:1"))).message).toEqual("Not a playback.")
      // A Jellyfin playback is none of Plex's.
      const onJellyfin = (yield* Effect.flip(press("playback.stop", "playback:s1:i1"))).message
      expect(onJellyfin).toEqual("Plex: not a playback of its own")
      expect(inLanguage(onJellyfin, "fr")).toBe("Plex\u00a0: ce n'est pas une de ses lectures")
    }).pipe(Effect.provide(link)))
})

describe("the home's media servers", () => {
  it("every one Quai Home reaches, Jellyfin first; none without one", () => {
    expect(mediaServersOf(["radarr", "plex", "jellyfin"]).map((server) => server.service)).toEqual(["jellyfin", "plex"])
    expect(mediaServersOf(["plex"]).map((server) => server.service)).toEqual(["plex"])
    expect(mediaServersOf(["radarr"])).toEqual([])
  })
})
