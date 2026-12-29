import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguage } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import { HomeLink } from "@quai/domain/home/HomeLink.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import {
  DevicesResult,
  jellyfinServer,
  libraryUser,
  playersOf,
  playingFrom,
  sessionOf,
  titlesOf,
  Users,
  viewersOf
} from "@quai/domain/integrations/jellyfin.ts"
import {
  matchTitle,
  mediaServerIntegration,
  playbackEvents,
  watchIds as watchIdsOf
} from "@quai/domain/integrations/mediaServer.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Layer, Schema } from "effect"
import { makeFakeHome, recordedHome, testLink } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { download, playback } from "../flows/helpers.ts"

const jellyfin = mediaServerIntegration(jellyfinServer)
const watchIds = watchIdsOf("jellyfin")
const typesOf = (events: ReadonlyArray<{ readonly type: string }>) => events.map((event) => event.type)

const sessions = [{
  Id: "s1",
  DeviceName: "TV Salon",
  NowPlayingItem: {
    Id: "i1",
    Name: "Who Is Alive?",
    SeriesName: "Severance",
    ParentIndexNumber: 2,
    IndexNumber: 3,
    RunTimeTicks: 36_000_000_000
  },
  PlayState: { PositionTicks: 12_000_000_000, IsPaused: false }
}, { Id: "idle", DeviceName: "iPad" }]

const activity = (over: Partial<Activity>): Activity => ({
  key: "k",
  flowId: "download",
  subjectKey: "movie:tmdb:1",
  title: "Dune",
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

describe("Jellyfin identity", () => {
  const items = (...list: ReadonlyArray<{ Id: string; Name: string; ProviderIds: Record<string, string> }>) => ({
    Items: list
  })
  const ourHouse = { _tag: "Episodes" as const, tvdbId: 407046, title: "Our House (2022)", episodes: [] }

  it("finds a title by its id only: another name, another language, a namesake", () => {
    const latest = items(
      { Id: "namesake", Name: "Our House (2022)", ProviderIds: { Tvdb: "1" } },
      { Id: "ours", Name: "Notre maison", ProviderIds: { Tvdb: "407046", Tmdb: "157014" } }
    )
    expect(matchTitle(titlesOf(latest), ourHouse)).toBe("ours")
    expect(matchTitle(titlesOf(items({ Id: "x", Name: "Our House (2022)", ProviderIds: {} })), ourHouse)).toBeNull()
    expect(
      matchTitle(titlesOf(items({ Id: "dune", Name: "Dune : Deuxième partie", ProviderIds: { tmdb: "693134" } })), {
        _tag: "Movie",
        tmdbId: 693134,
        title: "Dune: Part Two"
      })
    ).toBe("dune")
  })

  it("finds a series Jellyfin knows only by TMDB or IMDb (no TVDB without its plugin)", () => {
    const withIds = { ...ourHouse, tmdbId: 157014, imdbId: "tt10098728" }
    expect(matchTitle(titlesOf(items({ Id: "tmdb", Name: "Our House", ProviderIds: { Tmdb: "157014" } })), withIds))
      .toBe("tmdb")
    expect(matchTitle(titlesOf(items({ Id: "imdb", Name: "Our House", ProviderIds: { Imdb: "tt10098728" } })), withIds))
      .toBe(
        "imdb"
      )
    expect(matchTitle(titlesOf(items({ Id: "tmdb", Name: "Our House", ProviderIds: { Tmdb: "157014" } })), ourHouse))
      .toBeNull()
    // A movie and a series may share a TMDB number: each kind is read on its own list.
    expect(matchTitle(titlesOf(items({ Id: "other", Name: "Other", ProviderIds: { Tvdb: "157014" } })), withIds))
      .toBeNull()
  })
})

describe("the viewers an iPhone can choose, as Jellyfin lists its users", () => {
  const decode = Schema.decodeUnknownSync(Users)

  it("every enabled user, by name", () => {
    expect(viewersOf(decode(fixture("jellyfin/users.json")))).toEqual(["Admin", "Guest"])
  })

  it("a disabled user, and one Jellyfin names nothing, are left out; a name twice is once", () => {
    expect(viewersOf(decode([
      { Id: "1", Name: "Admin" },
      { Id: "2", Name: "Old", Policy: { IsDisabled: true } },
      { Id: "3" },
      { Id: "4", Name: "" },
      { Id: "5", Name: "Admin" }
    ]))).toEqual(["Admin"])
  })

  it("Jellyfin has no user: none to choose", () => {
    expect(viewersOf([])).toEqual([])
  })
})

describe("the players a playback flow can follow, as Jellyfin lists its devices", () => {
  const decode = Schema.decodeUnknownSync(DevicesResult)

  it("every device, most recently used first, by the name its sessions carry, once each", () => {
    expect(playersOf(decode(fixture("jellyfin/devices.json")))).toEqual(["iPad de Tania", "Salon TV", "Chrome"])
    expect(jellyfinServer.playersRead.path).toBe("/Devices")
  })

  it("a device Jellyfin names nothing is left out, one without a date goes last; no device, none to choose", () => {
    expect(playersOf(decode({
      Items: [
        { Name: "Undated" },
        { Name: null, CustomName: "" },
        { Name: "TV", DateLastActivity: "2026-11-28T20:31:52.0000000Z" }
      ]
    }))).toEqual(["TV", "Undated"])
    expect(playersOf({ Items: [] })).toEqual([])
  })
})

describe("Jellyfin sessions", () => {
  it("reads what plays, with position and runtime", () => {
    expect(playingFrom(sessions)).toEqual([{
      key: "playback:s1:i1",
      title: "Severance · S02E03",
      player: "TV Salon",
      paused: false,
      remainingMs: 2_400_000,
      positionMs: 1_200_000,
      runtimeMs: 3_600_000
    }])
  })

  it("says who plays, and the title it is of: an episode's series to ask the ids of, a movie with its own", () => {
    const session = (over: object, item: object) => ({
      ...sessions[0]!,
      ...over,
      NowPlayingItem: { ...sessions[0]!.NowPlayingItem!, ...item }
    })
    const [episode, movie, trailer] = playingFrom([
      session({ UserName: "Guest" }, { Type: "Episode", SeriesId: "ser1", ProviderIds: { Tvdb: "9001" } }),
      session({ Id: "s2", UserName: "Admin" }, { Id: "m1", Type: "Movie", ProviderIds: { Tmdb: "438631" } }),
      // What Quai knows no title of, played by no one Jellyfin names.
      session({ Id: "s3", UserName: null }, { Id: "t1", Type: "Trailer" })
    ])
    expect([episode!.viewer, episode!.of]).toEqual(["Guest", { kind: "series", id: "ser1" }])
    expect([movie!.viewer, movie!.of]).toEqual(["Admin", { kind: "movie", id: "m1", ids: [["tmdb", "438631"]] }])
    expect("viewer" in trailer! || "of" in trailer!).toBe(false)
  })

  it("says its app, its streams and whether its player takes commands", () => {
    const tracks = [
      { Type: "Video", Index: 0, Codec: "hevc", Width: 3840, Height: 2160, VideoRangeType: "DOVIWithHDR10" },
      { Type: "Audio", Index: 1, Codec: "truehd", Channels: 8, IsDefault: true },
      { Type: "Audio", Index: 2, Codec: "eac3", Channels: 6 }
    ]
    const session = (over: object, playState: object) => ({
      ...sessions[0]!,
      Client: "Jellyfin Web",
      ...over,
      NowPlayingItem: { ...sessions[0]!.NowPlayingItem!, MediaStreams: tracks },
      PlayState: { PositionTicks: 0, ...playState }
    })
    const transcoding = { IsVideoDirect: false, IsAudioDirect: true, VideoCodec: "h264", Width: 1280, Height: 720 }
    const [direct, converted] = playingFrom([
      session({}, { PlayMethod: "DirectPlay", AudioStreamIndex: 2 }),
      session({ SupportsRemoteControl: false, TranscodingInfo: transcoding }, { PlayMethod: "Transcode" })
    ])
    expect(direct).toMatchObject({
      app: "Jellyfin Web",
      video: { file: "4K · HEVC · Dolby Vision", method: "directPlay" },
      audio: { file: "E-AC-3 5.1", method: "directPlay" }
    })
    expect(direct).not.toHaveProperty("controls")
    expect(converted).toMatchObject({
      video: { file: "4K · HEVC · Dolby Vision", sent: "720p · H.264", method: "transcode" },
      audio: { file: "TrueHD 7.1", method: "directStream" },
      controls: []
    })
    // A song: its tracks are known, none a video.
    const [song] = playingFrom([{
      ...session({}, { PlayMethod: "DirectPlay" }),
      NowPlayingItem: { ...sessions[0]!.NowPlayingItem!, MediaStreams: [{ Type: "Audio", Codec: "flac", Channels: 2 }] }
    }])
    expect(song).toMatchObject({ audio: { file: "FLAC 2.0", method: "directPlay" } })
    expect(song).not.toHaveProperty("video")
  })

  it("a playback's subject carries its player, its viewer, its title once known and its runtime", () => {
    const [now] = playingFrom([{ ...sessions[0]!, UserName: "Guest" }])
    const title = { kind: "series" as const, tvdbId: 371980 }
    const [started] = playbackEvents(new Map(), [now!], 1_000, () => title)
    expect(started!.subject).toEqual({
      kind: "playback",
      key: "playback:s1:i1",
      title: "Severance · S02E03",
      player: "TV Salon",
      viewer: "Guest",
      of: title,
      runtimeMs: 3_600_000
    })
    // Neither named: neither said, and no runtime when Jellyfin doesn't know it.
    const [bare] = playbackEvents(new Map(), [{ ...playingFrom(sessions)[0]!, runtimeMs: null }], 1_000)
    expect(bare!.subject).toEqual({
      kind: "playback",
      key: "playback:s1:i1",
      title: "Severance · S02E03",
      player: "TV Salon"
    })
  })

  it("started with a timeline, then position, then stopped; paused holds the fraction", () => {
    const now = playingFrom(sessions)
    const first = playbackEvents(new Map(), now, 1_000)
    expect(first.map((event) => event.type)).toEqual(["playback.started"])
    expect(first[0]!.values).toEqual({ paused: false, detail: "TV Salon", endsAt: 2_401_000, startsAt: -1_199_000 })
    const paused = playbackEvents(new Map(), [{ ...now[0]!, paused: true }], 1_000)
    expect(paused[0]!.values).toEqual({ paused: true, detail: "TV Salon", progress: 1 / 3 })
    const before = new Map(now.map((playing) => [playing.key, playing]))
    expect(playbackEvents(before, now, 2_000).map((event) => event.type)).toEqual(["playback.progress"])
    expect(playbackEvents(before, [], 3_000).map((event) => event.type)).toEqual(["playback.stopped"])
  })

  it("reads the session from a playback subject", () => {
    expect(sessionOf("playback:abc:item")).toBe("abc")
    expect(sessionOf("movie:tmdb:1")).toBeNull()
  })
})

const link = HomeReads.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provideMerge(testLink))

describe("Jellyfin integration", () => {
  const withJellyfin = <A, E>(test: (integration: Effect.Success<typeof jellyfin>) => Effect.Effect<A, E, HomeLink>) =>
    Effect.flatMap(jellyfin, test).pipe(Effect.provide(link))
  const ctx = (flows: WatchContext["flows"], running: WatchContext["running"]): WatchContext => ({
    flows,
    running,
    services: ["jellyfin"],
    now: 0,
    timeZone: "UTC",
    alerts: defaultAlertSettings,
    gone: []
  })

  // Recorded from a real Jellyfin 12.4: users anonymized, the rest as it answered.
  const users = JSON.stringify(fixture("jellyfin/users.json"))
  const admin = "5f2b9c1e8a7d4f3b9e6c0a1d2b3c4e5f"
  const knowUsers = (watcher: NonNullable<Effect.Success<typeof jellyfin>["watcher"]>, context: WatchContext) =>
    Effect.gen(function*() {
      const [usersWatch, before] = watcher.watches(context)
      expect(usersWatch).toEqual({ id: watchIds.users, service: "jellyfin", path: "/Users", everySeconds: 3600 })
      // Until the users are read (a Quai Home too old to read them), the library is listed without one.
      expect(before?.path).not.toContain("userId")
      expect(yield* watcher.read({ watch: usersWatch!, status: 200, body: users }, context)).toEqual([])
    })

  it("lists the library as an administrator: Jellyfin leaves recent titles out without a user", () => {
    expect(libraryUser(fixture("jellyfin/users.json") as never)).toBe(admin)
    expect(libraryUser([{ Id: "off", Policy: { IsAdministrator: true, IsDisabled: true } }, { Id: "viewer" }])).toBe(
      "viewer"
    )
    expect(libraryUser([])).toBeNull()
    const ourHouse = {
      _tag: "Episodes" as const,
      tvdbId: 407046,
      tmdbId: 157014,
      title: "Our House (2022)",
      episodes: []
    }
    // The same Jellyfin, the same minute: 22 series without a user, 29 as the administrator.
    expect(matchTitle(titlesOf(fixture("jellyfin/latest-series-no-user.json") as never), ourHouse)).toBeNull()
    expect(matchTitle(titlesOf(fixture("jellyfin/latest-series.json") as never), ourHouse)).toBe(
      "1d44f2954a4209050a6e45617780e347"
    )
  })

  it.effect("availability of a movie: the users first, then the latest movies as the administrator, matched by id", () =>
    withJellyfin((integration) =>
      Effect.gen(function*() {
        const watcher = integration.watcher!
        // "Sœurs de sort" in Jellyfin, whatever Radarr calls it.
        const waiting = activity({ lookup: { _tag: "Movie", tmdbId: 1595124, title: "Sisters of Fate" } })
        expect(watcher.watches(ctx([download], [activity({})]))).toEqual([])
        yield* knowUsers(watcher, ctx([download], [waiting]))
        const [, watch] = watcher.watches(ctx([download], [waiting]))
        expect(watch).toEqual({
          id: watchIds.find("movie:tmdb:1"),
          service: "jellyfin",
          path:
            `/Items?userId=${admin}&Recursive=true&IncludeItemTypes=Movie&SortBy=DateCreated&SortOrder=Descending&Limit=100&Fields=ProviderIds`,
          everySeconds: 15
        })
        expect(
          yield* watcher.read(
            { watch: watch!, status: 200, body: JSON.stringify({ Items: [] }) },
            ctx([download], [waiting])
          )
        ).toEqual([])
        const body = JSON.stringify(fixture("jellyfin/latest-movies.json"))
        const other = activity({ lookup: { _tag: "Movie", tmdbId: 1, title: "Sisters of Fate" } })
        expect(yield* watcher.read({ watch: watch!, status: 200, body }, ctx([download], [other]))).toEqual([])
        const events = yield* watcher.read({ watch: watch!, status: 200, body }, ctx([download], [waiting]))
        expect(events.map((event) => [event.type, event.subject?.key])).toEqual([["media.available", "movie:tmdb:1"]])
      })
    ))

  it.effect("availability of episodes: the series among the latest by id, then its episodes, counted once they have a file", () =>
    withJellyfin((integration) =>
      Effect.gen(function*() {
        const watcher = integration.watcher!
        const ourHouse = (episodes: Array<{ season: number; episode: number }>) =>
          activity({
            subjectKey: "series:tvdb:407046",
            title: "Our House (2022) · S01",
            lookup: { _tag: "Episodes", tvdbId: 407046, title: "Our House (2022)", episodes }
          })
        const pack = ctx([download], [ourHouse([1, 2, 3, 4].map((episode) => ({ season: 1, episode })))])
        yield* knowUsers(watcher, pack)
        const [, find] = watcher.watches(pack)
        expect(find?.path).toBe(
          `/Items?userId=${admin}&Recursive=true&IncludeItemTypes=Series&SortBy=DateLastContentAdded&SortOrder=Descending&Limit=100&Fields=ProviderIds`
        )
        // Without a user, Jellyfin's answer has no "Notre maison": nothing found.
        expect(
          yield* watcher.read({
            watch: find!,
            status: 200,
            body: JSON.stringify(fixture("jellyfin/latest-series-no-user.json"))
          }, pack)
        ).toEqual([])
        expect(watcher.watches(pack).map((watch) => watch.id)).toEqual([
          watchIds.users,
          watchIds.find("series:tvdb:407046")
        ])
        expect(
          yield* watcher.read({
            watch: find!,
            status: 200,
            body: JSON.stringify(fixture("jellyfin/latest-series.json"))
          }, pack)
        ).toEqual([])
        const [, episodes] = watcher.watches(pack)
        expect(episodes).toMatchObject({
          id: watchIds.episodes("series:tvdb:407046"),
          path:
            `/Items?userId=${admin}&ParentId=1d44f2954a4209050a6e45617780e347&IncludeItemTypes=Episode&Recursive=true&Fields=LocationType`
        })
        const body = JSON.stringify(fixture("jellyfin/episodes-notre-maison.json"))
        expect((yield* watcher.read({ watch: episodes!, status: 200, body }, pack)).map((event) => event.type)).toEqual(
          ["media.available"]
        )
        const later = ctx([download], [ourHouse([{ season: 1, episode: 5 }])])
        expect(yield* watcher.read({ watch: episodes!, status: 200, body }, later)).toEqual([])
      })
    ))

  it.effect("playback: sessions watched only with a playback flow on; started, then position, then stopped", () =>
    withJellyfin((integration) =>
      Effect.gen(function*() {
        const watcher = integration.watcher!
        expect(watcher.watches(ctx([download], []))).toEqual([])
        const [watch] = watcher.watches(ctx([playback], []))
        expect(watch).toEqual({
          id: watchIds.sessions,
          service: "jellyfin",
          path: "/Sessions?ActiveWithinSeconds=120",
          everySeconds: 15
        })
        const read = (body: unknown) =>
          Effect.map(
            watcher.read({ watch: watch!, status: 200, body: JSON.stringify(body) }, ctx([playback], [])),
            typesOf
          )
        expect(yield* read(sessions)).toEqual(["playback.started"])
        expect(yield* read(sessions)).toEqual(["playback.progress"])
        expect(yield* read([])).toEqual(["playback.stopped"])
      })
    ))

  describe("the title a playback is of", () => {
    const seriesItems = "jellyfin GET /Items"
    const playing = (item: object) => [{
      ...sessions[0]!,
      NowPlayingItem: { ...sessions[0]!.NowPlayingItem!, ...item }
    }]
    const episode = playing({ Type: "Episode", SeriesId: "ser1" })
    /** Reads what plays, as Quai Home's watch reports it, and says the title each event is of. */
    const reading = (integration: Effect.Success<typeof jellyfin>) => (body: unknown) => {
      const [watch] = integration.watcher!.watches(ctx([playback], []))
      return Effect.map(
        integration.watcher!.read({ watch: watch!, status: 200, body: JSON.stringify(body) }, ctx([playback], [])),
        (events) => events.map((event) => event.subject?.kind === "playback" ? event.subject.of : undefined)
      )
    }
    const asked = (home: { readonly calls: ReadonlyArray<{ readonly path: string }> }) =>
      home.calls.filter((call) => call.path.startsWith("/Items")).length

    it.effect("an episode: its series' ids are asked of Jellyfin once, however long it plays", () =>
      Effect.gen(function*() {
        const home = yield* makeFakeHome({
          answer: recordedHome({
            [seriesItems]: { json: { Items: [{ Id: "ser1", ProviderIds: { Tvdb: "371980", Tmdb: "95396" } }] } }
          })
        })
        yield* home.connect
        const read = reading(yield* jellyfin)
        const severance = { kind: "series", tmdbId: 95396, tvdbId: 371980 }
        expect(yield* read(episode)).toEqual([severance])
        expect(yield* read(episode)).toEqual([severance])
        expect(home.calls.map((call) => call.path)).toEqual(["/Items?Ids=ser1&Recursive=true&Fields=ProviderIds"])
      }).pipe(Effect.provide(link)))

    it.effect("a movie names its own ids: nothing is asked", () =>
      Effect.gen(function*() {
        const home = yield* makeFakeHome({ answer: recordedHome({}) })
        yield* home.connect
        const read = reading(yield* jellyfin)
        const movie = playing({ Id: "m1", Type: "Movie", ProviderIds: { Tmdb: "438631", Imdb: "tt1160419" } })
        expect(yield* read(movie)).toEqual([{ kind: "movie", tmdbId: 438631 }])
        expect(asked(home)).toBe(0)
      }).pipe(Effect.provide(link)))

    it.effect("Jellyfin not answering for the series: no title, asked again at the next reading", () =>
      Effect.gen(function*() {
        let answers = false
        const home = yield* makeFakeHome({
          answer: recordedHome({
            [seriesItems]: () =>
              answers ? { json: { Items: [{ Id: "ser1", ProviderIds: { Tvdb: "371980" } }] } } : { status: 503 }
          })
        })
        yield* home.connect
        const read = reading(yield* jellyfin)
        expect(yield* read(episode)).toEqual([undefined])
        answers = true
        expect(yield* read(episode)).toEqual([{ kind: "series", tvdbId: 371980 }])
      }).pipe(Effect.provide(link)))

    it.effect("a title Jellyfin knows by no id of the library's, or no longer has: none, and not asked again", () =>
      Effect.gen(function*() {
        const home = yield* makeFakeHome({
          answer: recordedHome({ [seriesItems]: { json: { Items: [{ Id: "ser1", ProviderIds: { Imdb: "tt1" } }] } } })
        })
        yield* home.connect
        const read = reading(yield* jellyfin)
        expect(yield* read(episode)).toEqual([undefined])
        expect(yield* read(episode)).toEqual([undefined])
        expect(asked(home)).toBe(1)
      }).pipe(Effect.provide(link)))

    it.effect("no home connected: what plays is still followed, without its title", () =>
      withJellyfin((integration) =>
        Effect.map(reading(integration)(episode), (titles) => expect(titles).toEqual([undefined]))
      ))
  })

  it.effect("its actions are the Jellyfin remote, on the activity's session, as calls through Quai Home", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        answer: recordedHome({
          "jellyfin POST /Sessions/s1/Playing/PlayPause": { status: 204 },
          "jellyfin POST /Sessions/s1/Playing/Stop": { status: 204 }
        })
      })
      yield* home.connect
      const integration = yield* jellyfin
      yield* integration.actions["playback.playPause"]!(activity({ subjectKey: "playback:s1:i1" }))
      yield* integration.actions["playback.stop"]!(activity({ subjectKey: "playback:s1:i1" }))
      expect(home.calls.map((call) => [call.method, call.service, call.path])).toEqual([
        ["POST", "jellyfin", "/Sessions/s1/Playing/PlayPause"],
        ["POST", "jellyfin", "/Sessions/s1/Playing/Stop"]
      ])
      const notOne = (yield* Effect.flip(integration.actions["playback.stop"]!(activity({})))).message
      expect(notOne).toEqual("Not a playback.")
      expect(inLanguage(notOne, "fr")).toBe("Ce n'est pas une lecture.")
      expect(
        (yield* Effect.flip(integration.actions["playback.stop"]!(activity({ subjectKey: "playback:bad:i1" })))).message
      ).toEqual("Jellyfin: HTTP 404")
      // A playback on Plex is none of Jellyfin's: refused, never sent to a session named "plex".
      const onPlex =
        (yield* Effect.flip(integration.actions["playback.stop"]!(activity({ subjectKey: "playback:plex:s9:101" }))))
          .message
      expect(onPlex).toEqual("Jellyfin: not a playback of its own")
      expect(inLanguage(onPlex, "fr")).toBe("Jellyfin\u00a0: ce n'est pas une de ses lectures")
    }).pipe(Effect.provide(link)))
})
