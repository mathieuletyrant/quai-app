import { type PlayMethod, say } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import { randomUUID } from "node:crypto"
import type { MediaLookup } from "../flows/Events.ts"
import { type HomeReads, movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import { readAs } from "./Integration.ts"
import {
  type EpisodeOnServer,
  type EpisodesLookup,
  EpisodesOnServer,
  episodeTitle,
  type MediaServer,
  Players,
  type Playing,
  PlayingNow,
  type PlayingOf,
  type ServerTitle,
  ServerTitles,
  Viewers,
  type Watched
} from "./mediaServer.ts"
import { audioName, resolutionName, streamOf, streamsOf, textOf, videoName } from "./streams.ts"

// Silo's native API (siloserver.org/docs/api, its contract at `/api/v2/openapi.json`), read with an
// administrator's API key: its `/api/v2/admin` routes see every account and profile. Its
// Jellyfin-compatible port won't do: there, `/Sessions` lists the key's own plays alone, and it has
// neither devices nor remote control. Every list is a page, `{ items, page }`.

const page = <Fields extends Schema.Struct.Fields>(item: Schema.Struct<Fields>) =>
  Schema.Struct({ items: Schema.Array(item) })

/** The largest page Silo answers, and the most ids one read asks about. */
export const pageSize = 200

const query = (path: string, params: ReadonlyArray<readonly [string, string]>) =>
  `${path}?${new URLSearchParams(params.map(([name, value]): [string, string] => [name, value])).toString()}`

const Session = Schema.Struct({
  session_id: Schema.String,
  /** The catalog content id of what plays: the episode's, for an episode. */
  media_item_id: Schema.optional(Schema.String),
  media_title: Schema.optional(Schema.String),
  series_title: Schema.optional(Schema.String),
  season_number: Schema.optional(Schema.Number),
  episode_number: Schema.optional(Schema.Number),
  /** The app that plays it, as it named itself: "Silo Apple TV", "Infuse". */
  client_name: Schema.optional(Schema.NullOr(Schema.String)),
  /** Who plays it: the profile, within the account. */
  profile_name: Schema.optional(Schema.NullOr(Schema.String)),
  username: Schema.optional(Schema.NullOr(Schema.String)),
  /** Seconds, both; the duration null when unknown. */
  position_seconds: Schema.optional(Schema.Number),
  file_duration: Schema.optional(Schema.NullOr(Schema.Number)),
  is_paused: Schema.optional(Schema.Boolean),
  /** Whether its player takes Pause and Resume; Silo stops any session by itself. */
  has_playback_control: Schema.optional(Schema.Unknown),
  /** `direct`, `remux` or `transcode`, both; absent when unknown. */
  video_decision: Schema.optional(Schema.Unknown),
  audio_decision: Schema.optional(Schema.Unknown),
  source_video_codec: Schema.optional(Schema.Unknown),
  source_video_resolution: Schema.optional(Schema.Unknown),
  source_video_height: Schema.optional(Schema.Unknown),
  source_audio_codec: Schema.optional(Schema.Unknown),
  source_audio_channels: Schema.optional(Schema.Unknown),
  target_video_codec: Schema.optional(Schema.Unknown),
  target_resolution: Schema.optional(Schema.Unknown),
  target_audio_codec: Schema.optional(Schema.Unknown),
  target_audio_channels: Schema.optional(Schema.Unknown)
})
export const Sessions = page(Session)

const playerOf = (name: string | null | undefined) => name === null || name === undefined || name === "" ? "Silo" : name

/** Who a play is for: its profile, else its account. */
const viewerOf = (
  play: { readonly profile_name?: string | null | undefined; readonly username?: string | null | undefined }
) => play.profile_name || play.username || undefined

/** The title a content id is of, with the id it is made of: a movie's own, an episode's series'. */
const playingOf = (contentId: string | undefined): PlayingOf | undefined => {
  if (contentId === undefined) return undefined
  const id = contentId.startsWith("movie-") ? contentId : seriesOfEpisode(contentId)
  return id === null ? undefined : { kind: id.startsWith("movie-") ? "movie" : "series", id, ids: anchorOf(id) }
}

/** Silo's word for what it does with each stream. */
const methods: Readonly<Record<string, PlayMethod>> = {
  direct: "directPlay",
  remux: "directStream",
  transcode: "transcode"
}

/** What a session plays and how it is sent. */
const streamsPlayed = (session: typeof Session.Type) => {
  return streamsOf({
    video: streamOf({
      method: methods[textOf(session.video_decision) ?? ""],
      file: videoName({
        resolution: resolutionName({ named: session.source_video_resolution }) ??
          resolutionName({ height: session.source_video_height }),
        codec: session.source_video_codec
      }),
      sent: videoName({
        resolution: resolutionName({ named: session.target_resolution }),
        codec: session.target_video_codec
      })
    }),
    audio: streamOf({
      method: methods[textOf(session.audio_decision) ?? ""],
      file: audioName({ codec: session.source_audio_codec, channels: session.source_audio_channels }),
      sent: audioName({ codec: session.target_audio_codec, channels: session.target_audio_channels })
    })
  })
}

export const playingFrom = (sessions: typeof Sessions.Type): ReadonlyArray<Playing> =>
  sessions.items.map((session) => {
    const episode = session.series_title !== undefined && session.series_title !== "" &&
        session.season_number !== undefined && session.episode_number !== undefined
      ? episodeTitle(session.series_title, session.season_number, session.episode_number)
      : null
    const position = (session.position_seconds ?? 0) * 1000
    const runtime = session.file_duration === null || session.file_duration === undefined
      ? null
      : session.file_duration * 1000
    const viewer = viewerOf(session)
    const of = playingOf(session.media_item_id)
    return {
      // `silo` names the server: a Jellyfin session never does.
      key: `playback:silo:${session.session_id}:${session.media_item_id ?? ""}`,
      title: episode ?? (session.media_title || "Silo"),
      player: playerOf(session.client_name),
      paused: session.is_paused === true,
      remainingMs: runtime === null ? null : Math.max(0, runtime - position),
      positionMs: position,
      runtimeMs: runtime,
      ...(viewer === undefined ? {} : { viewer }),
      ...(of === undefined ? {} : { of }),
      ...streamsPlayed(session),
      ...(session.has_playback_control === false ? { controls: ["playback.stop" as const] } : {})
    }
  })

/** What plays: every live session of the server, anyone's. */
export const playingRead: Read<ReadonlyArray<Playing>> = {
  service: "silo",
  path: query("/api/v2/admin/sessions", [["limit", String(pageSize)]]),
  schema: readAs(Sessions, PlayingNow, playingFrom),
  keptMs: movingAnswerKeptMs
}

/** The Silo session a playback subject belongs to (`playback:silo:<session>:<item>`). */
export const sessionOf = (subjectKey: string): string | null => {
  const [kind, server, session] = subjectKey.split(":")
  return kind === "playback" && server === "silo" && session !== undefined && session !== "" ? session : null
}

const Play = Schema.Struct({
  media_item_id: Schema.optional(Schema.String),
  /** `movie`, `episode`, or another kind of the catalog (an audiobook). */
  media_type: Schema.optional(Schema.String),
  client_name: Schema.optional(Schema.NullOr(Schema.String)),
  profile_name: Schema.optional(Schema.String),
  username: Schema.optional(Schema.String),
  ended_at: Schema.optional(Schema.String)
})
export const History = page(Play)
export type History = typeof History.Type

/** Whom the plays the server recorded last were for, each once, the latest first: Silo lists its profiles nowhere else. */
export const viewersOf = (history: History): ReadonlyArray<string> => [
  ...new Set(history.items.flatMap((play) => viewerOf(play) ?? []))
]

/** The plays the server ended last, anyone's, the latest first: the viewers an iPhone can choose to follow. */
export const viewersRead: Read<ReadonlyArray<string>> = {
  service: "silo",
  path: query("/api/v2/admin/playback-history", [["limit", String(pageSize)]]),
  schema: readAs(History, Viewers, viewersOf)
}

/**
 * The players of the plays the server recorded last: each app once, the latest first. Silo's
 * devices aren't named in its sessions, so a player is the app, as it is there.
 */
export const playersOf = (history: History): ReadonlyArray<string> => [
  ...new Set(history.items.map((play) => playerOf(play.client_name)))
]

/** The plays the server ended last, anyone's, the latest first: the players a playback flow can follow. */
export const playersRead: Read<ReadonlyArray<string>> = {
  service: "silo",
  path: viewersRead.path,
  schema: readAs(History, Players, playersOf)
}

/**
 * Silo names a title by an id it is known by (its content id): `movie-tmdb-603`,
 * `series-tvdb-371980`, `episode-tvdb-371980-2-3`. A movie's is its TMDB id, else its IMDb id; a
 * series' its TVDB id, else TMDB, else IMDb; an episode's, its series' with its season and number.
 */
const contentIds = (lookup: MediaLookup): ReadonlyArray<string> => {
  const kind = lookup._tag === "Movie" ? "movie" : "series"
  const ids = lookup._tag === "Movie"
    ? [["tmdb", String(lookup.tmdbId)]]
    : [["tvdb", String(lookup.tvdbId)], ...(lookup.tmdbId === undefined ? [] : [["tmdb", String(lookup.tmdbId)]])]
  if (lookup.imdbId !== undefined) ids.push(["imdb", lookup.imdbId.toLowerCase()])
  return ids.map(([provider, id]) => `${kind}-${provider}-${id}`)
}

/** The id a content id is made of (`movie-tmdb-603` → `["tmdb", "603"]`); none for a title Silo couldn't match. */
const anchorOf = (contentId: string): ReadonlyArray<readonly [string, string]> => {
  const [kind, provider, id] = contentId.split("-")
  return (kind === "movie" || kind === "series") && provider !== undefined && id !== undefined && id !== ""
    ? [[provider, id]]
    : []
}

const Item = Schema.Struct({
  content_id: Schema.String,
  type: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  tmdb_id: Schema.optional(Schema.NullOr(Schema.String)),
  tvdb_id: Schema.optional(Schema.NullOr(Schema.String)),
  imdb_id: Schema.optional(Schema.NullOr(Schema.String)),
  season_number: Schema.optional(Schema.Number),
  episode_number: Schema.optional(Schema.Number)
})
export const Items = page(Item)
export type Items = typeof Items.Type

const idsOf = (item: typeof Item.Type): ReadonlyArray<readonly [string, string]> => {
  const ids = new Map<string, string>(anchorOf(item.content_id))
  for (const [provider, id] of [["tmdb", item.tmdb_id], ["tvdb", item.tvdb_id], ["imdb", item.imdb_id]] as const) {
    if (id !== undefined && id !== null && id !== "") ids.set(provider, id.toLowerCase())
  }
  return [...ids]
}

export const titlesOf = (items: Items): ReadonlyArray<ServerTitle> =>
  items.items.map((item) => ({ id: item.content_id, ids: idsOf(item) }))

const catalogItems = (ids: ReadonlyArray<string>, type?: "movie" | "series" | "episode") =>
  query("/api/v2/admin/catalog/items", [
    ...(type === undefined ? [] : [["type", type] as const]),
    ["limit", String(pageSize)],
    ...ids.map((id) => ["content_ids", id] as const)
  ])

/**
 * The movie or the series of the lookup, asked by the ids Silo would name it by: Silo lists its
 * catalog in content id order, not the latest first, and finds a title by its id at once.
 */
export const titleRead = (lookup: MediaLookup): Read<ReadonlyArray<ServerTitle>> => ({
  service: "silo",
  path: catalogItems(contentIds(lookup), lookup._tag === "Movie" ? "movie" : "series"),
  schema: readAs(Items, ServerTitles, titlesOf)
})

/**
 * The episodes of the lookup Silo has a file of, asked by their ids, made of the series'. Silo
 * answers no more than 200 ids in one read: a lookup of more is asked for its last 200, and the
 * others are taken as there once those are (a pack imports whole).
 */
export const episodesRead = (seriesId: string, lookup: EpisodesLookup): Read<ReadonlyArray<EpisodeOnServer>> => {
  const series = seriesId.startsWith("series-") ? seriesId.slice("series-".length) : seriesId
  const sorted = [...lookup.episodes].sort((left, right) => left.season - right.season || left.episode - right.episode)
  const asked = sorted.slice(-pageSize)
  const beyond = sorted.slice(0, -pageSize)
  return {
    service: "silo",
    path: catalogItems(asked.map((episode) => `episode-${series}-${episode.season}-${episode.episode}`), "episode"),
    schema: readAs(Items, EpisodesOnServer, (items) => {
      const found = episodesOf(items)
      return found.length === asked.length ? [...beyond, ...found] : found
    })
  }
}

/** The episodes Silo listed, by season and number. */
export const episodesOf = (items: Items): ReadonlyArray<EpisodeOnServer> =>
  items.items.flatMap((item) =>
    item.season_number === undefined || item.episode_number === undefined
      ? []
      : [{ season: item.season_number, episode: item.episode_number }]
  )

/** The plays watched to their end the server recorded last, anyone's, the latest first: what For you reads. */
export const historyRead: Read<History> = {
  service: "silo",
  path: query("/api/v2/admin/playback-history", [["completed", "true"], ["limit", String(pageSize)]]),
  schema: History
}

/** An episode's series, by its content id: `episode-tvdb-371980-2-3` → `series-tvdb-371980`. */
export const seriesOfEpisode = (contentId: string): string | null => {
  const parts = contentId.split("-")
  return parts[0] === "episode" && parts.length === 5 ? `series-${parts[1]}-${parts[2]}` : null
}

/**
 * The titles played, by content id, with when last (epoch seconds; 0 unknown): a movie's own, an
 * episode's series'. A play of another kind, or of nothing Silo knows, is left out.
 */
export const playedTitles = (history: History): ReadonlyMap<string, number> => {
  const played = new Map<string, number>()
  for (const play of history.items) {
    const item = play.media_item_id ?? ""
    const id = play.media_type === "movie" ? item : play.media_type === "episode" ? seriesOfEpisode(item) : null
    if (id === null || id === "") continue
    const at = Date.parse(play.ended_at ?? "")
    played.set(id, Math.max(played.get(id) ?? 0, Number.isNaN(at) ? 0 : Math.floor(at / 1000)))
  }
  return played
}

/** These titles, by content id, with every id Silo knows them by. */
export const titlesRead = (ids: ReadonlyArray<string>): Read<Items> => ({
  service: "silo",
  path: catalogItems([...ids].sort()),
  schema: Items
})

/** What was watched: each title played that Silo knows a TMDB id of (Seerr can't recommend from another). */
export const watchedOf = (played: ReadonlyMap<string, number>, titles: Items): ReadonlyArray<Watched> =>
  titles.items.flatMap((item) => {
    const kind = item.type === "movie" ? "movie" as const : item.type === "series" ? "series" as const : undefined
    const tmdbId = Number(idsOf(item).find(([provider]) => provider === "tmdb")?.[1])
    const playedAt = played.get(item.content_id)
    return kind === undefined || playedAt === undefined || !Number.isInteger(tmdbId) || tmdbId <= 0
      ? []
      : [{ kind, tmdbId, title: item.title ?? "", playedAt }]
  })

const watched = (reads: HomeReads["Service"]) =>
  Effect.gen(function*() {
    const history = yield* reads.read(historyRead)
    if (Option.isNone(history)) return []
    const played = playedTitles(history.value)
    if (played.size === 0) return []
    // At most 200 plays, so 200 titles: one read.
    const titles = yield* reads.read(titlesRead([...played.keys()]))
    return Option.isSome(titles) ? watchedOf(played, titles.value) : []
  })

/**
 * The identity Silo applies a command once by: a new id, and a number that rises within the
 * session (the time pressed, in milliseconds: above any count of its own web's).
 */
export const commandIdentity = (nowMs: number) => ({ command_id: randomUUID(), sequence: nowMs, reason: "From Quai" })

/**
 * Silo as a media server. Its administrator's commands reach the player through its control
 * connection; Pause and Resume need one (the player refuses otherwise), Stop ends the session from
 * the server when the player doesn't answer. Silo has no toggle, so the playback as last read says
 * which of the two to send.
 */
export const siloServer: MediaServer = {
  service: "silo",
  playingRead,
  viewersRead,
  playersRead,
  titlesRead: (ids) => ({
    service: "silo",
    path: catalogItems([...ids].sort()),
    schema: readAs(Items, ServerTitles, titlesOf)
  }),
  control: (action, subjectKey, playing, nowMs) => {
    const session = sessionOf(subjectKey)
    if (session === null) return say("silo.notItsPlayback")
    if (action === "playback.playPause" && playing === undefined) {
      return say("silo.noLongerPlays")
    }
    const command = action === "playback.stop" ? "stop" : playing?.paused === true ? "resume" : "pause"
    return {
      service: "silo",
      method: "POST",
      path: `/api/v2/admin/sessions/${encodeURIComponent(session)}/${command}`,
      body: commandIdentity(nowMs)
    }
  },
  library: {
    latestRead: (lookup) => titleRead(lookup),
    episodesRead: (titleId, _listedAs, lookup) => episodesRead(titleId, lookup)
  },
  watched
}
