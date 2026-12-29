import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired, InvalidAction, Playback } from "./Devices.ts"

/**
 * How a media server sends a stream (GLOSSARY: Play method): the file as it is, its stream as it is
 * in another container, or converted.
 */
export const PlayMethod = Schema.Literals(["directPlay", "directStream", "transcode"]).annotate({
  identifier: "PlayMethod"
})
export type PlayMethod = typeof PlayMethod.Type

/** A playback's video or its audio: each field absent when its media server doesn't say it. */
export const PlaybackStream = Schema.Struct({
  /** What the file holds: "4K · HEVC · Dolby Vision", "E-AC-3 5.1". */
  file: Schema.optionalKey(Schema.String),
  /** What the player is sent instead, when it is transcoded: "720p · H.264". */
  sent: Schema.optionalKey(Schema.String),
  method: Schema.optionalKey(PlayMethod)
}).annotate({ identifier: "PlaybackStream" })
export type PlaybackStream = typeof PlaybackStream.Type

/** A button of a playback. */
export const PlaybackAction = Schema.Literals(["playback.playPause", "playback.stop"]).annotate({
  identifier: "PlaybackAction"
})
export type PlaybackAction = typeof PlaybackAction.Type

/** What plays on one of the home's media servers now, whatever this iPhone's flows follow. */
export const RunningPlayback = Schema.Struct({
  /** Its playback subject, unique among the home's media servers. */
  key: Schema.String,
  /** "Dune", "Severance · S02E03". */
  title: Schema.String,
  paused: Schema.Boolean,
  playback: Playback,
  /** The app it plays in, when its media server names one besides the player: "Apple TV", "Plex Web". */
  app: Schema.optionalKey(Schema.String),
  video: Schema.optionalKey(PlaybackStream),
  audio: Schema.optionalKey(PlaybackStream),
  /** The buttons its player takes: none for one that can't be controlled. */
  actions: Schema.Array(PlaybackAction)
}).annotate({ identifier: "RunningPlayback" })
export type RunningPlayback = typeof RunningPlayback.Type

/** A button pressed on a playback in the app. */
export const PressPlayback = Schema.Struct({
  /** `key` of the playback. */
  key: Schema.String,
  action: PlaybackAction
}).annotate({ identifier: "PressPlayback" })

/** Everything that plays in the home, for the app: a flow's viewers and players choose its Live Activities alone. */
export class PlaybacksGroup extends HttpApiGroup.make("playbacks")
  .add(
    /** A media server that didn't answer has none: Services says it is down. */
    HttpApiEndpoint.get("list", "/playbacks", { success: Schema.Array(RunningPlayback) })
      .annotate(OpenApi.Identifier, "listPlaybacks")
  )
  .add(
    HttpApiEndpoint.post("press", "/playbacks/actions", {
      payload: PressPlayback,
      error: [InvalidAction, HttpApiError.NotFound]
    }).annotate(OpenApi.Identifier, "pressPlayback")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
