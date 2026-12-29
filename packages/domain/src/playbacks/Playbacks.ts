import {
  actionCatalog,
  type HomeOffline,
  InvalidAction,
  type PlaybackAction,
  type RunningPlayback,
  say
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import {
  type MediaServer,
  type PlaybackCommand,
  playbackServer,
  type Playing,
  pressOn
} from "../integrations/mediaServer.ts"
import { mediaServers, mediaServersOf } from "../integrations/mediaServers.ts"
import { makePlayedTitles } from "../integrations/playedTitles.ts"
import { sourceOf } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"

const commandOf = {
  "playback.playPause": "playPause",
  "playback.stop": "stop"
} as const satisfies Record<PlaybackAction, PlaybackCommand>

const actionsOf = (playing: Playing): ReadonlyArray<PlaybackAction> =>
  (Object.keys(commandOf) as ReadonlyArray<PlaybackAction>).filter((action) =>
    playing.controls === undefined || playing.controls.includes(commandOf[action])
  )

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
    actions: actionsOf(playing)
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

      const playingOn = (server: MediaServer) =>
        Effect.gen(function*() {
          const now = Option.getOrElse(yield* reads.read(server.playingRead), (): ReadonlyArray<Playing> => [])
          return server.completed === undefined || now.length === 0 ? now : yield* server.completed(now, reads)
        })

      const shownOn = (server: MediaServer) =>
        Effect.gen(function*() {
          const now = yield* playingOn(server)
          const played = titles.get(server.service)!
          yield* played.find(now, null)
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
            if (!actionsOf(playing).includes(action)) {
              return yield* Effect.fail(new InvalidAction({ message: say("actionRunner.buttonNotOffered") }))
            }
            const { label } = actionCatalog.find((entry) => entry.type === action)!
            yield* journal.outcome({
              level: "info",
              source: sourceOf(server.service),
              kind: `action.${action}`,
              text: say("actionRunner.pressed", { label, title: playing.title }),
              subject: key,
              title: playing.title
            }, pressOn(server, reads, { command: commandOf[action], subjectKey: key, playing }))
            // Plex's Play and Pause are GETs, which forget nothing by themselves.
            yield* reads.forget(server.service)
            yield* hub.refresh(server.service)
          })
      }
    })
  )
}
