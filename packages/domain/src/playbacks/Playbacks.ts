import { type HomeOffline, InvalidAction, PlaybackAction, type RunningPlayback, say } from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { takesButton } from "../flows/Events.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { completedBy, type MediaServer, playbackServer, type Playing, pressOn } from "../integrations/mediaServer.ts"
import { mediaServers, mediaServersOf } from "../integrations/mediaServers.ts"
import { makePlayedTitles } from "../integrations/playedTitles.ts"
import { pressedNote } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"

const seconds = (ms: number) => Math.floor(ms / 1000)

/** What plays, as the app shows it. */
export const runningPlayback = (
  playing: Playing,
  title: RunningPlayback["playback"]["title"],
  nowMs: number
): RunningPlayback => {
  const hasRuntime = playing.runtimeMs !== null && playing.runtimeMs > 0
  return {
    key: playing.key,
    title: playing.title,
    paused: playing.paused,
    playback: {
      player: playing.player,
      ...(playing.viewer === undefined ? {} : { viewer: playing.viewer }),
      ...(title === undefined ? {} : { title }),
      ...(hasRuntime ? { runtimeSeconds: seconds(playing.runtimeMs!) } : {}),
      ...(playing.paused
        ? { positionSeconds: seconds(playing.positionMs) }
        : { startsAt: seconds(nowMs - playing.positionMs) })
    },
    ...(playing.app === undefined || playing.app === playing.player ? {} : { app: playing.app }),
    ...(playing.video === undefined ? {} : { video: playing.video }),
    ...(playing.audio === undefined ? {} : { audio: playing.audio }),
    actions: PlaybackAction.literals.filter((action) => takesButton(playing.controls, action))
  }
}

/**
 * Everything that plays on the home's media servers, read when the app asks, with their buttons:
 * whatever the flows follow, which only choose the Live Activities.
 */
export class Playbacks extends Context.Service<Playbacks, {
  /** Every playback, server by server; none of one that didn't answer. */
  readonly all: Effect.Effect<ReadonlyArray<RunningPlayback>, HomeOffline>
  /** Presses a playback's button: not found once it no longer plays. */
  readonly press: (
    key: string,
    action: PlaybackAction
  ) => Effect.Effect<void, InvalidAction | HttpApiError.NotFound | HomeOffline>
}>()("quai/Playbacks") {
  static readonly layer = Layer.effect(
    Playbacks,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const hub = yield* Hub
      const journal = yield* Journal
      const titles = new Map(
        Object.values(mediaServers).map((server) => [server.service, makePlayedTitles(server, reads)])
      )

      /** What plays on a server, with the buttons each player takes. */
      const playingOn = (server: MediaServer) =>
        Effect.gen(function*() {
          const now = Option.getOrElse(yield* reads.read(server.playingRead), (): ReadonlyArray<Playing> => [])
          return yield* completedBy(server.controlled, now, reads)
        })

      /** Whose library the titles are asked as: a server that lists it per user leaves the latest out without one. */
      const listedAs = (server: MediaServer) =>
        server.library.listedAsRead === undefined
          ? Effect.succeed(null)
          : Effect.map(reads.read(server.library.listedAsRead), Option.getOrNull)

      const shownOn = (server: MediaServer) =>
        Effect.gen(function*() {
          const now = yield* completedBy(server.withFiles, yield* playingOn(server), reads)
          if (now.length === 0) return []
          const played = titles.get(server.service)!
          yield* played.find(now, yield* listedAs(server))
          const nowMs = yield* Clock.currentTimeMillis
          return now.map((playing) => runningPlayback(playing, played.of(playing), nowMs))
        })

      return {
        all: Effect.gen(function*() {
          const servers = mediaServersOf(yield* reads.services)
          return (yield* Effect.forEach(servers, shownOn, { concurrency: "unbounded" })).flat()
        }),
        press: (key, action) =>
          Effect.gen(function*() {
            const server = mediaServersOf(yield* reads.services).find(({ service }) => service === playbackServer(key))
            const playing = server === undefined
              ? undefined
              : (yield* playingOn(server)).find((candidate) => candidate.key === key)
            if (server === undefined || playing === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
            if (!takesButton(playing.controls, action)) {
              return yield* Effect.fail(new InvalidAction({ message: say("playbacks.buttonNotTaken") }))
            }
            yield* journal.outcome(
              pressedNote(action, { service: server.service, subject: key, title: playing.title }),
              pressOn(server, reads, { action, subjectKey: key, playing })
            )
            yield* hub.refresh(server.service)
          })
      }
    })
  )
}
