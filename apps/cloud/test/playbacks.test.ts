import { describe, expect, it } from "@effect/vitest"
import { inLanguage, QuaiApi } from "@quai/api"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Playbacks, runningPlayback } from "@quai/domain/playbacks/Playbacks.ts"
import { Effect, Fiber, Layer } from "effect"
import { HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Call, type FakeHomeOptions, makeFakeHome, recordedHome, settle } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { iPhoneAuth } from "./iphoneAuth.ts"
import { TestApp } from "./testApp.ts"

const tv = "playback:plex:k3x9q2mfp7w1zr8tyv5n:101"
const chrome = "playback:plex:b7n4c1x8z2m5q9w3e6r0:101"
const nameless = "playback:plex:token=abc123:233"

const plexHome = {
  "plex GET /status/sessions": "plex/sessions-streams.json",
  "plex GET /clients": "plex/clients.json",
  // The title's ids, or its file: one route, asked for either.
  "plex GET /library/metadata/101": (call: Call) => ({
    json: call.path.includes("includeGuids=1")
      ? { MediaContainer: { Metadata: [{ ratingKey: "101", Guid: [{ id: "tmdb://693134" }] }] } }
      : fixture("plex/files.json")
  }),
  "plex GET /player/playback/pause": { status: 200 },
  "plex POST /status/sessions/terminate": { status: 200 }
}

/** An iPhone of a home with these services, its flows off or not: nothing here reads them. */
const phoneOf = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const { code } = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code }
    })
    const { devices, flows, playbacks } = yield* HttpApiTest.groups(QuaiApi, ["playbacks", "devices", "flows"]).pipe(
      Effect.provide(iPhoneAuth(token))
    )
    return { home, playbacks, devices, flows }
  })

const pathsOf = (calls: ReadonlyArray<Call>) => calls.map((call) => call.path.split("?")[0])

describe("what plays, in the app", () => {
  it.effect("every playback, whatever the flows follow and with none on: its app, its streams, its buttons", () =>
    Effect.gen(function*() {
      const { devices, flows, playbacks } = yield* phoneOf({ services: ["plex"], answer: recordedHome(plexHome) })
      for (const flow of yield* flows.list()) yield* flows.remove({ params: { id: flow.id } })
      expect(yield* devices.activities()).toEqual([])
      yield* TestClock.adjust("2 hours")

      const shown = yield* playbacks.list()
      expect(shown.map(({ actions, app, audio, key, video }) => ({ key, app, video, audio, actions }))).toEqual([
        {
          key: tv,
          app: "Apple TV",
          video: { file: "4K · HEVC · Dolby Vision", method: "directPlay" },
          audio: { file: "E-AC-3 5.1", method: "directPlay" },
          actions: ["playback.playPause", "playback.stop"]
        },
        // Transcoded: its file as the library has it, that very version. Plex can't command a browser.
        {
          key: chrome,
          app: "Plex Web",
          video: { file: "4K · HEVC · HDR10", sent: "720p · H.264", method: "transcode" },
          audio: { file: "E-AC-3 5.1", sent: "AAC 2.0", method: "transcode" },
          actions: ["playback.stop"]
        },
        // An app that gives its session no id: it would play on.
        {
          key: nameless,
          app: "Other app",
          video: { file: "1080p · H.264", method: "directStream" },
          audio: { file: "AC-3 5.1", method: "directStream" },
          actions: []
        }
      ])
      expect(shown[0]).toMatchObject({
        title: "Dune: Part Two",
        paused: false,
        playback: {
          player: "TV Salon",
          viewer: "julie",
          title: { kind: "movie", tmdbId: 693134 },
          runtimeSeconds: 9960,
          startsAt: 7200 - 4980
        }
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a transcoded file Plex doesn't answer for: its codec, as the session says it", () =>
    Effect.gen(function*() {
      const { playbacks } = yield* phoneOf({
        services: ["plex"],
        answer: recordedHome(plexHome, {
          "plex GET /library/metadata/101": { status: 500 },
          "plex GET /clients": { status: 500 }
        })
      })
      const shown = yield* playbacks.list()
      expect(shown[1]?.video).toEqual({ file: "HEVC", sent: "720p · H.264", method: "transcode" })
      // Plex doesn't say which players it commands: none is ruled out.
      expect(shown[1]?.actions).toEqual(["playback.playPause", "playback.stop"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a button goes to the player and is in the journal; the next read asks the server again", () =>
    Effect.gen(function*() {
      const { home, playbacks } = yield* phoneOf({ services: ["plex"], answer: recordedHome(plexHome) })
      yield* playbacks.list()
      yield* playbacks.press({ payload: { key: tv, action: "playback.playPause" } })
      expect(home.calls.at(-1)?.path).toContain("/player/playback/pause")
      expect(home.calls.at(-1)?.path).toContain("X-Plex-Target-Client-Identifier=a1b2c3d4e5f6-tv")
      const before = home.calls.length
      yield* playbacks.list()
      expect(pathsOf(home.calls.slice(before))).toContain("/status/sessions")

      const lines = (yield* (yield* Journal).since(undefined)).entries.filter((entry) =>
        entry.kind === "action.playback.playPause"
      )
      expect(lines.map((entry) => [entry.source, inLanguage(entry.text, "en")])).toEqual([
        ["plex", "Play / Pause pressed on Dune: Part Two"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a button its player doesn't take is refused, a playback that ended isn't found: nothing is sent", () =>
    Effect.gen(function*() {
      const { home, playbacks } = yield* phoneOf({ services: ["plex"], answer: recordedHome(plexHome) })
      const notTaken = yield* Effect.flip(
        playbacks.press({ payload: { key: chrome, action: "playback.playPause" } })
      )
      expect(notTaken).toMatchObject({ message: "This player doesn't take that button." })
      const refusal = (key: string, action: "playback.playPause" | "playback.stop") =>
        Effect.map(Effect.flip(playbacks.press({ payload: { key, action } })), (error) => error._tag)
      expect(yield* refusal(chrome, "playback.playPause")).toBe("InvalidAction")
      expect(yield* refusal(nameless, "playback.stop")).toBe("InvalidAction")
      expect(yield* refusal("playback:plex:gone:101", "playback.stop")).toBe("NotFound")
      // Jellyfin's, which this home hasn't.
      expect(yield* refusal("playback:s1:i1", "playback.stop")).toBe("NotFound")
      expect(pathsOf(home.calls).filter((path) => /player|terminate/.test(path!))).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Plex slow to say which players it commands: the playbacks come without waiting for it", () =>
    Effect.gen(function*() {
      const { playbacks } = yield* phoneOf({
        services: ["plex"],
        answer: recordedHome(plexHome, { "plex GET /clients": { silent: true } })
      })
      const asked = yield* Effect.forkChild(playbacks.list())
      yield* settle
      yield* TestClock.adjust("2 seconds")
      const shown = yield* Fiber.join(asked)
      expect(shown[1]?.actions).toEqual(["playback.playPause", "playback.stop"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("pressed, the server's watch is read again; refused by the server, it says why and nothing is read", () =>
    Effect.gen(function*() {
      const refreshed: Array<string> = []
      yield* phoneOf({
        services: ["plex"],
        answer: recordedHome(plexHome, { "plex POST /status/sessions/terminate": { status: 403 } })
      })
      yield* Effect.gen(function*() {
        const playbacks = yield* Playbacks
        yield* playbacks.press(tv, "playback.playPause")
        expect(refreshed).toEqual(["plex"])
        const refused = yield* Effect.flip(playbacks.press(tv, "playback.stop"))
        expect(refused._tag).toBe("InvalidAction")
        expect(refreshed).toEqual(["plex"])
      }).pipe(Effect.provide(
        Playbacks.layer.pipe(Layer.provide(Layer.succeed(Hub, {
          apply: () => Effect.void,
          beat: Effect.void,
          sync: Effect.void,
          handle: () => Effect.void,
          refresh: (service) => Effect.sync(() => void refreshed.push(service))
          // Its own: the app's has the hub that reads nothing.
        }))),
        { local: true }
      ))
    }).pipe(Effect.provide(TestApp)))

  it.effect("Jellyfin: an episode's series is asked as an administrator, who has the titles just added", () =>
    Effect.gen(function*() {
      const admin = "userId=5f2b9c1e8a7d4f3b9e6c0a1d2b3c4e5f"
      const episode = { Id: "e1", Name: "Hello", Type: "Episode", SeriesId: "ser1", SeriesName: "Severance" }
      const { playbacks } = yield* phoneOf({
        services: ["jellyfin"],
        answer: recordedHome({
          "jellyfin GET /Sessions": { json: [{ Id: "s1", DeviceName: "TV", NowPlayingItem: episode }] },
          "jellyfin GET /Users": "jellyfin/users.json",
          "jellyfin GET /Items": (call) => ({
            json: { Items: call.path.includes(admin) ? [{ Id: "ser1", ProviderIds: { Tvdb: "371980" } }] : [] }
          })
        })
      })
      expect((yield* playbacks.list())[0]?.playback.title).toEqual({ kind: "series", tvdbId: 371980 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("several servers: those of each that answers; nothing playing asks nothing more", () =>
    Effect.gen(function*() {
      const { home, playbacks } = yield* phoneOf({
        services: ["jellyfin", "plex", "silo"],
        answer: recordedHome({
          "jellyfin GET /Sessions": { status: 500 },
          "plex GET /status/sessions": "plex/sessions-none.json",
          "silo GET /api/v2/admin/sessions": "silo/sessions.json"
        })
      })
      expect((yield* playbacks.list()).map((playing) => playing.playback.player)).toEqual(["Silo Apple TV", "Infuse"])
      expect(pathsOf(home.calls)).not.toContain("/clients")
    }).pipe(Effect.provide(TestApp)))

  it.effect("no media server: nothing; Quai Home gone: offline", () =>
    Effect.gen(function*() {
      const { home, playbacks } = yield* phoneOf({ services: ["radarr"] })
      expect(yield* playbacks.list()).toEqual([])
      yield* home.disconnect
      expect((yield* Effect.flip(playbacks.list()))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(TestApp)))
})

describe("a playback the server says little of", () => {
  const bare = {
    key: "playback:s1:i1",
    title: "Dune",
    player: "TV",
    paused: true,
    remainingMs: null,
    positionMs: 61_500,
    runtimeMs: null
  }

  it("paused: where it holds, no length, no stream; every button, as its server says nothing of them", () => {
    expect(runningPlayback(bare, undefined, 0)).toEqual({
      key: "playback:s1:i1",
      title: "Dune",
      paused: true,
      playback: { player: "TV", positionSeconds: 61 },
      actions: ["playback.playPause", "playback.stop"]
    })
  })

  it("an app named as its player is said once", () => {
    expect(runningPlayback({ ...bare, app: "TV" }, undefined, 0)).not.toHaveProperty("app")
    expect(runningPlayback({ ...bare, app: "Kodi" }, undefined, 0).app).toBe("Kodi")
  })
})
