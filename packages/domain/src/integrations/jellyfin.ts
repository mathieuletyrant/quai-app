import { type PlayMethod, say } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { MediaLookup } from "../flows/Events.ts"
import { type HomeReads, movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import { readAs } from "./Integration.ts"
import {
  type EpisodeOnServer,
  EpisodesOnServer,
  episodeTitle,
  type MediaServer,
  playbackServer,
  Players,
  type Playing,
  PlayingNow,
  type PlayingOf,
  type ServerTitle,
  ServerTitles,
  Viewers,
  type Watched
} from "./mediaServer.ts"
import { audioName, readLeniently, resolutionName, streamOf, streamsOf, textOf, videoName } from "./streams.ts"

const Item = Schema.Struct({
  Id: Schema.String,
  ProviderIds: Schema.optional(Schema.Record(Schema.String, Schema.String))
})
export const ItemsResult = Schema.Struct({ Items: Schema.Array(Item) })

const Episode = Schema.Struct({
  ParentIndexNumber: Schema.optional(Schema.Number),
  IndexNumber: Schema.optional(Schema.Number),
  LocationType: Schema.optional(Schema.String)
})
export const EpisodesResult = Schema.Struct({ Items: Schema.Array(Episode) })

const User = Schema.Struct({
  Id: Schema.String,
  Name: Schema.optional(Schema.NullOr(Schema.String)),
  Policy: Schema.optional(Schema.Struct({
    IsAdministrator: Schema.optional(Schema.Boolean),
    IsDisabled: Schema.optional(Schema.Boolean)
  }))
})
export const Users = Schema.Array(User)

/**
 * Whose library Quai lists: an administrator's, who sees every library. Without a user, Jellyfin
 * lists only part of it, and leaves out titles just added.
 */
export const libraryUser = (users: typeof Users.Type): string | null => {
  const enabled = users.filter((user) => user.Policy?.IsDisabled !== true)
  return (enabled.find((user) => user.Policy?.IsAdministrator === true) ?? enabled[0])?.Id ?? null
}

/** Jellyfin's enabled users, by name: the viewers an iPhone can choose to follow. */
export const viewersOf = (users: typeof Users.Type): ReadonlyArray<string> => [
  ...new Set(users.flatMap((user) => user.Policy?.IsDisabled !== true && user.Name ? [user.Name] : []))
]

const DeviceInfo = Schema.Struct({
  Name: Schema.optional(Schema.NullOr(Schema.String)),
  /** The name set in Jellyfin's dashboard, which its sessions then carry instead of `Name`. */
  CustomName: Schema.optional(Schema.NullOr(Schema.String)),
  DateLastActivity: Schema.optional(Schema.NullOr(Schema.String))
})
export const DevicesResult = Schema.Struct({ Items: Schema.Array(DeviceInfo) })

/** Jellyfin's devices as players: by the name its sessions carry, once each, most recently used first. */
export const playersOf = (result: typeof DevicesResult.Type): ReadonlyArray<string> => {
  // ISO dates sort as text; a device without one goes last.
  const sorted = [...result.Items].sort((left, right) =>
    (right.DateLastActivity ?? "").localeCompare(left.DateLastActivity ?? "")
  )
  return [...new Set(sorted.flatMap((device) => device.CustomName || device.Name || []))]
}

/** Every device Jellyfin has seen: the players a playback flow can follow. Needs an administrator's key. */
export const playersRead: Read<ReadonlyArray<string>> = {
  service: "jellyfin",
  path: "/Devices",
  schema: readAs(DevicesResult, Players, playersOf)
}

const query = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`

/** Every user of Jellyfin: what each of them watched makes For you. */
export const usersRead: Read<typeof Users.Type> = { service: "jellyfin", path: "/Users", schema: Users }

const PlayedItem = Schema.Struct({
  Id: Schema.String,
  Name: Schema.optional(Schema.NullOr(Schema.String)),
  SeriesId: Schema.optional(Schema.NullOr(Schema.String)),
  SeriesName: Schema.optional(Schema.NullOr(Schema.String)),
  ProviderIds: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
  UserData: Schema.optional(Schema.NullOr(Schema.Struct({
    LastPlayedDate: Schema.optional(Schema.NullOr(Schema.String))
  })))
})
export const PlayedResult = Schema.Struct({ Items: Schema.Array(PlayedItem) })
export type PlayedResult = typeof PlayedResult.Type

/** How many of a user's movies, and of their episodes, For you reads: the latest played first. */
export const playedLimits = { movies: 500, episodes: 300 } as const

/** The movies, or the episodes, `userId` played, the latest first, with their ids. */
export const playedRead = (userId: string, type: "Movie" | "Episode"): Read<PlayedResult> => ({
  service: "jellyfin",
  path: query("/Items", {
    userId,
    Recursive: "true",
    IncludeItemTypes: type,
    Filters: "IsPlayed",
    SortBy: "DatePlayed",
    SortOrder: "Descending",
    Limit: String(type === "Movie" ? playedLimits.movies : playedLimits.episodes),
    Fields: "ProviderIds"
  }),
  schema: PlayedResult
})

/** The series of the episodes played, for their TMDB ids (an episode carries its own). */
export const seriesRead = (userId: string, ids: ReadonlyArray<string>): Read<PlayedResult> => ({
  service: "jellyfin",
  // Recursive as every other `/Items` read: the series live in a library folder, not at the root.
  path: query("/Items", {
    userId,
    Ids: [...ids].sort().join(","),
    Recursive: "true",
    IncludeItemTypes: "Series",
    Fields: "ProviderIds"
  }),
  schema: PlayedResult
})

const tmdbIdOf = (item: typeof PlayedItem.Type): number | undefined => {
  const found = Object.entries(item.ProviderIds ?? {}).find(([name]) => name.toLowerCase() === "tmdb")?.[1]
  const id = found === undefined ? Number.NaN : Number(found)
  return Number.isInteger(id) && id > 0 ? id : undefined
}

const playedAtOf = (item: typeof PlayedItem.Type): number => {
  const at = Date.parse(item.UserData?.LastPlayedDate ?? "")
  return Number.isNaN(at) ? 0 : Math.floor(at / 1000)
}

/**
 * What one user watched: each movie played, each series one of its episodes was (the last of them
 * dates it). A title Jellyfin knows no TMDB id of is left out: Seerr can't recommend from it.
 */
export const watchedOf = (played: {
  readonly movies: PlayedResult
  readonly episodes: PlayedResult
  readonly series: PlayedResult
}): ReadonlyArray<Watched> => {
  const watched: Array<Watched> = []
  for (const movie of played.movies.Items) {
    const tmdbId = tmdbIdOf(movie)
    if (tmdbId !== undefined) {
      watched.push({ kind: "movie", tmdbId, title: movie.Name ?? "", playedAt: playedAtOf(movie) })
    }
  }
  const series = new Map(played.series.Items.map((show) => [show.Id, show]))
  const lastPlayed = new Map<string, number>()
  for (const episode of played.episodes.Items) {
    if (episode.SeriesId === undefined || episode.SeriesId === null) continue
    lastPlayed.set(episode.SeriesId, Math.max(lastPlayed.get(episode.SeriesId) ?? 0, playedAtOf(episode)))
  }
  for (const [id, playedAt] of lastPlayed) {
    const show = series.get(id)
    const tmdbId = show === undefined ? undefined : tmdbIdOf(show)
    if (tmdbId !== undefined) watched.push({ kind: "series", tmdbId, title: show?.Name ?? "", playedAt })
  }
  return watched
}

/** The series ids `watchedOf` needs read, from the episodes played. */
export const playedSeriesIds = (episodes: PlayedResult): ReadonlyArray<string> => [
  ...new Set(episodes.Items.flatMap((episode) => episode.SeriesId ? [episode.SeriesId] : []))
]

const Session = Schema.Struct({
  Id: Schema.String,
  DeviceName: Schema.optional(Schema.String),
  UserName: Schema.optional(Schema.NullOr(Schema.String)),
  /** The app: "Jellyfin Web". */
  Client: Schema.optional(Schema.Unknown),
  /** Whether its app takes commands: Jellyfin drops one sent to an app that doesn't. */
  SupportsRemoteControl: Schema.optional(Schema.Unknown),
  /** Read apart (`transcodingOf`, `tracksOf`): what they lack never costs the playback. */
  TranscodingInfo: Schema.optional(Schema.Unknown),
  NowPlayingItem: Schema.optional(Schema.Struct({
    Id: Schema.String,
    Name: Schema.String,
    /** `Movie`, `Episode`, or what Quai knows no title of (a trailer, a music video). */
    Type: Schema.optional(Schema.String),
    /** An episode's series, by Jellyfin's id. */
    SeriesId: Schema.optional(Schema.NullOr(Schema.String)),
    /** The item's own: a movie's are its title's, an episode's are not its series'. */
    ProviderIds: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
    SeriesName: Schema.optional(Schema.String),
    ParentIndexNumber: Schema.optional(Schema.Number),
    IndexNumber: Schema.optional(Schema.Number),
    RunTimeTicks: Schema.optional(Schema.Number),
    /** The file's tracks, once its app said which file it plays. */
    MediaStreams: Schema.optional(Schema.Unknown)
  })),
  PlayState: Schema.optional(Schema.Struct({
    PositionTicks: Schema.optional(Schema.Number),
    IsPaused: Schema.optional(Schema.Boolean),
    PlayMethod: Schema.optional(Schema.Unknown),
    AudioStreamIndex: Schema.optional(Schema.Unknown)
  }))
})
export const Sessions = Schema.Array(Session)

type NowPlaying = NonNullable<(typeof Session.Type)["NowPlayingItem"]>

/** The title an item playing is of: an episode's series, to ask its ids of; a movie, with its own. */
const playingOf = (item: NowPlaying): PlayingOf | undefined => {
  if (item.SeriesId) return { kind: "series", id: item.SeriesId }
  if (item.Type !== "Movie") return undefined
  const ids = Object.entries(item.ProviderIds ?? {}).map(([provider, id]) => [provider.toLowerCase(), id] as const)
  return { kind: "movie", id: item.Id, ids }
}

const Unread = Schema.optional(Schema.Unknown)
const tracksOf = readLeniently(Schema.Array(Schema.Struct({
  Type: Unread,
  Index: Unread,
  IsDefault: Unread,
  Codec: Unread,
  Width: Unread,
  Height: Unread,
  VideoRangeType: Unread,
  Channels: Unread
})))
const transcodingOf = readLeniently(Schema.Struct({
  IsVideoDirect: Unread,
  IsAudioDirect: Unread,
  VideoCodec: Unread,
  AudioCodec: Unread,
  Width: Unread,
  Height: Unread,
  AudioChannels: Unread
}))

/** "Dolby Vision", "HDR10": Jellyfin's range types, Dolby Vision's (`DOVIWithHDR10`…) as one. */
const rangeOf = (type: unknown): string | undefined => {
  const range = textOf(type)
  if (range === undefined || range === "SDR" || range === "Unknown") return undefined
  if (range === "DOVIInvalid") return undefined
  return range.startsWith("DOVI") ? "Dolby Vision" : range === "HDR10Plus" ? "HDR10+" : range
}

/** What a session plays and how it is sent: transcoding, each stream may still go as it is. */
const streamsPlayed = (session: typeof Session.Type) => {
  const tracks = tracksOf(session.NowPlayingItem?.MediaStreams)
  const video = tracks?.find((track) => track.Type === "Video")
  const audios = tracks?.filter((track) => track.Type === "Audio") ?? []
  const audio = audios.find((track) => track.Index === session.PlayState?.AudioStreamIndex) ??
    audios.find((track) => track.IsDefault === true) ?? audios[0]
  const sent = transcodingOf(session.TranscodingInfo)
  const methodOf = (direct: unknown): PlayMethod | undefined => {
    const method = session.PlayState?.PlayMethod
    if (method === "DirectPlay") return "directPlay"
    if (method === "DirectStream") return "directStream"
    return method === "Transcode" ? (direct === true ? "directStream" : "transcode") : undefined
  }
  return streamsOf({
    // A song: its tracks are known, none a video.
    video: tracks !== undefined && tracks.length > 0 && video === undefined ? undefined : streamOf({
      method: methodOf(sent?.IsVideoDirect),
      file: videoName({
        resolution: resolutionName({ width: video?.Width, height: video?.Height }),
        codec: video?.Codec,
        range: rangeOf(video?.VideoRangeType)
      }),
      sent: videoName({
        resolution: resolutionName({ width: sent?.Width, height: sent?.Height }),
        codec: sent?.VideoCodec
      })
    }),
    audio: streamOf({
      method: methodOf(sent?.IsAudioDirect),
      file: audioName({ codec: audio?.Codec, channels: audio?.Channels }),
      sent: audioName({ codec: sent?.AudioCodec, channels: sent?.AudioChannels })
    })
  })
}

export const playingFrom = (sessions: typeof Sessions.Type): ReadonlyArray<Playing> =>
  sessions.flatMap((session) => {
    const item = session.NowPlayingItem
    if (item === undefined) return []
    const of = playingOf(item)
    const episode =
      item.SeriesName !== undefined && item.ParentIndexNumber !== undefined && item.IndexNumber !== undefined
        ? episodeTitle(item.SeriesName, item.ParentIndexNumber, item.IndexNumber)
        : null
    const runtime = item.RunTimeTicks
    const position = session.PlayState?.PositionTicks ?? 0
    const app = textOf(session.Client)
    return [{
      key: `playback:${session.Id}:${item.Id}`,
      title: episode ?? item.Name,
      player: session.DeviceName ?? "Jellyfin",
      paused: session.PlayState?.IsPaused === true,
      // Jellyfin ticks are 100 ns.
      remainingMs: runtime === undefined ? null : Math.max(0, (runtime - position) / 10_000),
      positionMs: position / 10_000,
      runtimeMs: runtime === undefined ? null : runtime / 10_000,
      ...(session.UserName ? { viewer: session.UserName } : {}),
      ...(of === undefined ? {} : { of }),
      ...(app === undefined ? {} : { app }),
      ...streamsPlayed(session),
      ...(session.SupportsRemoteControl === false ? { controls: [] } : {})
    }]
  })

/** The sessions seen in the last two minutes: what plays, for the playback flow and the Services tile. */
export const playingRead: Read<ReadonlyArray<Playing>> = {
  service: "jellyfin",
  path: query("/Sessions", { ActiveWithinSeconds: "120" }),
  schema: readAs(Sessions, PlayingNow, playingFrom),
  keptMs: movingAnswerKeptMs
}

/** The Jellyfin session a playback subject belongs to (`playback:<session>:<item>`). */
export const sessionOf = (subjectKey: string): string | null => {
  const [kind, session] = subjectKey.split(":")
  return kind === "playback" && session !== undefined && session !== "" ? session : null
}

/** Jellyfin's provider id keys are capitalized ("Tmdb", "Tvdb"), but be lenient: read under any spelling. */
export const titlesOf = (result: typeof ItemsResult.Type): ReadonlyArray<ServerTitle> =>
  result.Items.map((item) => ({
    id: item.Id,
    ids: Object.entries(item.ProviderIds ?? {}).map(([provider, id]) => [provider.toLowerCase(), id] as const)
  }))

/** The episodes with a file (Jellyfin also lists missing ones, as virtual). */
export const episodesOf = (result: typeof EpisodesResult.Type): ReadonlyArray<EpisodeOnServer> =>
  result.Items.flatMap((episode) =>
    episode.LocationType === "Virtual" || episode.ParentIndexNumber === undefined || episode.IndexNumber === undefined
      ? []
      : [{ season: episode.ParentIndexNumber, episode: episode.IndexNumber }]
  )

/**
 * The titles Jellyfin got last, newest first, with their ids. Jellyfin can't filter on an id's
 * value, and a series' date is that of its last episode added.
 */
export const latestItemsParams = (lookup: MediaLookup, userId: string | null): Record<string, string> => ({
  ...(userId === null ? {} : { userId }),
  Recursive: "true",
  IncludeItemTypes: lookup._tag === "Movie" ? "Movie" : "Series",
  SortBy: lookup._tag === "Movie" ? "DateCreated" : "DateLastContentAdded",
  SortOrder: "Descending",
  Limit: "100",
  Fields: "ProviderIds"
})

/** What the home watched on Jellyfin, every enabled user of it. */
const watched = (reads: HomeReads["Service"]) =>
  Effect.gen(function*() {
    const users = Option.getOrElse(yield* reads.read(usersRead), () => [])
    const perUser = yield* Effect.forEach(
      users.filter((user) => user.Policy?.IsDisabled !== true),
      (user) =>
        Effect.gen(function*() {
          const { values: { episodes, movies } } = yield* reads.all({
            movies: playedRead(user.Id, "Movie"),
            episodes: playedRead(user.Id, "Episode")
          })
          const played = Option.getOrElse(episodes, () => ({ Items: [] }))
          const ids = playedSeriesIds(played)
          const series = ids.length === 0 ? Option.none() : yield* reads.read(seriesRead(user.Id, ids))
          return watchedOf({
            movies: Option.getOrElse(movies, () => ({ Items: [] })),
            episodes: played,
            series: Option.getOrElse(series, () => ({ Items: [] }))
          })
        }),
      { concurrency: 2 }
    )
    return perUser.flat()
  })

/** `GET /Items/Counts`: what the whole library holds. */
const Counts = Schema.Struct({
  MovieCount: Schema.optional(Schema.Number),
  SeriesCount: Schema.optional(Schema.Number),
  EpisodeCount: Schema.optional(Schema.Number)
})
export const countsRead: Read<typeof Counts.Type> = {
  service: "jellyfin",
  path: "/Items/Counts",
  schema: Counts,
  tolerated: true
}

/** Public: answers without the key. */
export const versionRead: Read<string> = {
  service: "jellyfin",
  path: "/System/Info/Public",
  schema: readAs(Schema.Struct({ Version: Schema.String }), Schema.String, (info) => info.Version),
  tolerated: true
}

/** Jellyfin as a media server: its sessions, its devices, its `/Items`, its remote control. */
export const jellyfinServer: MediaServer = {
  service: "jellyfin",
  playingRead,
  versionRead,
  counts: (reads) =>
    Effect.map(
      reads.read(countsRead),
      Option.map((counts) => ({
        movies: counts.MovieCount ?? 0,
        series: counts.SeriesCount ?? 0,
        episodes: counts.EpisodeCount ?? 0
      }))
    ),
  viewersRead: { service: "jellyfin", path: "/Users", schema: readAs(Users, Viewers, viewersOf) },
  playersRead,
  titlesRead: (ids, listedAs) => ({
    service: "jellyfin",
    // Recursive as every other `/Items` read: the titles live in a library folder, not at the root.
    path: query("/Items", {
      ...(listedAs === null ? {} : { userId: listedAs }),
      Ids: [...ids].sort().join(","),
      Recursive: "true",
      Fields: "ProviderIds"
    }),
    schema: readAs(ItemsResult, ServerTitles, titlesOf)
  }),
  // Jellyfin toggles by itself, and needs the session alone, which the subject names.
  control: (action, subjectKey) => {
    // A playback whose key names another server (Plex) is none of Jellyfin's.
    const session = playbackServer(subjectKey) === "jellyfin" ? sessionOf(subjectKey) : null
    return session === null ? say("jellyfin.notItsPlayback") : {
      service: "jellyfin",
      method: "POST",
      path: `/Sessions/${encodeURIComponent(session)}/Playing/${action === "playback.stop" ? "Stop" : "PlayPause"}`
    }
  },
  library: {
    // An administrator's, who sees every library: without a user, Jellyfin leaves out titles just added.
    listedAsRead: {
      service: "jellyfin",
      path: "/Users",
      schema: readAs(Users, Schema.NullOr(Schema.String), libraryUser)
    },
    latestRead: (lookup, listedAs) => ({
      service: "jellyfin",
      path: query("/Items", latestItemsParams(lookup, listedAs)),
      schema: readAs(ItemsResult, ServerTitles, titlesOf)
    }),
    episodesRead: (titleId, listedAs) => ({
      service: "jellyfin",
      path: query("/Items", {
        ...(listedAs === null ? {} : { userId: listedAs }),
        ParentId: titleId,
        IncludeItemTypes: "Episode",
        Recursive: "true",
        Fields: "LocationType"
      }),
      schema: readAs(EpisodesResult, EpisodesOnServer, episodesOf)
    })
  },
  watched
}
