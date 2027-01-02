import { type PlaybackAction, type PlayMethod, say } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { MediaLookup } from "../flows/Events.ts"
import { type HomeReads, movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import { readAs } from "./Integration.ts"
import {
  type EpisodeOnServer,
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
import { audioName, isOn, readLeniently, resolutionName, streamOf, streamsOf, textOf, videoName } from "./streams.ts"

// Plex Media Server's API (developer.plex.tv/pms): JSON when asked for it (Quai Home does), every
// answer a `MediaContainer`, whose `Metadata` is left out when it holds nothing.

/** An id of Plex's: a string in its JSON, a number in places. */
const Id = Schema.Union([Schema.String, Schema.Number])

const container = <Fields extends Schema.Struct.Fields>(item: Schema.Struct<Fields>) =>
  Schema.Struct({ MediaContainer: Schema.Struct({ Metadata: Schema.optional(Schema.Array(item)) }) })

const query = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`

/** One page: Plex pages by these, as headers or in the query. */
const pageOf = (size: number, start = 0) => ({
  "X-Plex-Container-Start": String(start),
  "X-Plex-Container-Size": String(size)
})

const SessionItem = Schema.Struct({
  ratingKey: Schema.optional(Id),
  type: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  grandparentTitle: Schema.optional(Schema.String),
  /** An episode's series, by Plex's id. */
  grandparentRatingKey: Schema.optional(Id),
  parentIndex: Schema.optional(Schema.Number),
  index: Schema.optional(Schema.Number),
  /** The account that plays it, by its name. */
  User: Schema.optional(Schema.Struct({ title: Schema.optional(Schema.NullOr(Schema.String)) })),
  /** Milliseconds, both. */
  duration: Schema.optional(Schema.Number),
  viewOffset: Schema.optional(Schema.Number),
  Player: Schema.optional(Schema.Struct({
    title: Schema.optional(Schema.NullOr(Schema.String)),
    machineIdentifier: Schema.optional(Schema.NullOr(Schema.String)),
    /** `playing`, `paused` or `buffering`. */
    state: Schema.optional(Schema.NullOr(Schema.String)),
    /** The app, as it names itself: "Plex for Apple TV". */
    product: Schema.optional(Schema.Unknown)
  })),
  /** Read apart (`MediaPlayed`, `Transcoding`): what they lack never costs the playback. */
  Media: Schema.optional(Schema.Unknown),
  TranscodeSession: Schema.optional(Schema.Unknown),
  Session: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.NullOr(Id)) }))
})
export const Sessions = container(SessionItem)

const Unread = Schema.optional(Schema.Unknown)
const MediaPlayed = Schema.Array(Schema.Struct({
  id: Schema.optional(Id),
  selected: Unread,
  width: Unread,
  height: Unread,
  videoResolution: Unread,
  videoCodec: Unread,
  audioCodec: Unread,
  audioChannels: Unread,
  Part: Schema.optional(Schema.Array(Schema.Struct({
    selected: Unread,
    decision: Unread,
    Stream: Schema.optional(Schema.Array(Schema.Struct({
      /** 1 a video, 2 an audio, 3 subtitles. */
      streamType: Unread,
      selected: Unread,
      decision: Unread,
      colorTrc: Unread,
      DOVIPresent: Unread
    })))
  })))
}))
type MediaPlayed = (typeof MediaPlayed.Type)[number]
const mediaPlayed = readLeniently(MediaPlayed)

const transcoding = readLeniently(Schema.Struct({
  videoDecision: Unread,
  audioDecision: Unread,
  sourceVideoCodec: Unread,
  sourceAudioCodec: Unread
}))

/** The one played among several (versions, parts, tracks): the one marked so, else the first. */
const played = <A extends { readonly selected?: unknown }>(all: ReadonlyArray<A> | undefined): A | undefined =>
  all?.find((one) => isOn(one.selected)) ?? all?.[0]

const trackOf = (media: MediaPlayed, type: 1 | 2) =>
  played(played(media.Part)?.Stream?.filter((stream) => Number(stream.streamType) === type))

/** Its HDR, by what ffmpeg names its transfer: PQ is HDR10, whatever its metadata adds. */
const rangeOf = (media: MediaPlayed): string | undefined => {
  const video = trackOf(media, 1)
  if (isOn(video?.DOVIPresent)) return "Dolby Vision"
  return video?.colorTrc === "smpte2084" ? "HDR10" : video?.colorTrc === "arib-std-b67" ? "HLG" : undefined
}

const videoOf = (media: MediaPlayed) =>
  videoName({
    resolution: resolutionName({ width: media.width, height: media.height, named: media.videoResolution }),
    codec: media.videoCodec,
    range: rangeOf(media)
  })
const audioOf = (media: MediaPlayed) => audioName({ codec: media.audioCodec, channels: media.audioChannels })

const methods: Readonly<Record<string, PlayMethod>> = {
  directplay: "directPlay",
  copy: "directStream",
  transcode: "transcode"
}

/**
 * What a session plays and how it is sent. Transcoding, its media is what the player is sent: of the
 * file it says the codecs alone, until `withFiles` reads it. A song has no video.
 */
const streamsPlayed = (item: typeof SessionItem.Type) => {
  const media = played(mediaPlayed(item.Media))
  if (media === undefined) return {}
  const session = transcoding(item.TranscodeSession)
  const part = played(media.Part)
  const methodOf = (type: 1 | 2, decision: unknown): PlayMethod =>
    methods[textOf(decision) ?? textOf(trackOf(media, type)?.decision) ?? textOf(part?.decision) ?? ""] ?? "directPlay"
  const hasVideo = textOf(media.videoCodec) !== undefined || trackOf(media, 1) !== undefined
  const [video, audio] = [methodOf(1, session?.videoDecision), methodOf(2, session?.audioDecision)]
  return {
    ...streamsOf({
      video: hasVideo
        ? streamOf({
          method: video,
          file: video === "transcode" ? videoName({ codec: session?.sourceVideoCodec }) : videoOf(media),
          sent: videoOf(media)
        })
        : undefined,
      audio: streamOf({
        method: audio,
        file: audio === "transcode" ? audioName({ codec: session?.sourceAudioCodec }) : audioOf(media),
        sent: audioOf(media)
      })
    }),
    ...((video === "transcode" || audio === "transcode") && item.ratingKey !== undefined
      ? { file: { item: String(item.ratingKey), ...(media.id === undefined ? {} : { media: String(media.id) }) } }
      : {})
  }
}

/** The player's machine identifier, which `control` addresses: Plex's remote control needs it. */
const remoteOf = (item: typeof SessionItem.Type) => ({
  ...(item.Player?.machineIdentifier ? { player: item.Player.machineIdentifier } : {})
})

/** The title a session's item is of, to ask its ids of: a movie's own, an episode's series'. */
const playingOf = (item: typeof SessionItem.Type): PlayingOf | undefined => {
  if (item.type === "movie" && item.ratingKey !== undefined) return { kind: "movie", id: String(item.ratingKey) }
  return item.type === "episode" && item.grandparentRatingKey !== undefined
    ? { kind: "series", id: String(item.grandparentRatingKey) }
    : undefined
}

export const playingFrom = (sessions: typeof Sessions.Type): ReadonlyArray<Playing> =>
  (sessions.MediaContainer.Metadata ?? []).flatMap((item) => {
    // A session without its id can't be told from another, nor stopped: left out.
    const session = item.Session?.id
    if (session === undefined || session === null || item.ratingKey === undefined) return []
    const episode = item.type === "episode" && item.grandparentTitle !== undefined && item.parentIndex !== undefined &&
        item.index !== undefined
      ? episodeTitle(item.grandparentTitle, item.parentIndex, item.index)
      : null
    const runtime = item.duration
    const position = item.viewOffset ?? 0
    const of = playingOf(item)
    // "Plex for Apple TV" is "Apple TV" on a Plex playback: its whole name doesn't fit beside its player's.
    const app = textOf(textOf(item.Player?.product)?.replace(/^Plex for /, ""))
    return [{
      // `plex` names the server: a Jellyfin session never does.
      key: `playback:plex:${session}:${item.ratingKey}`,
      title: episode ?? item.title ?? "Plex",
      player: item.Player?.title ?? "Plex",
      paused: item.Player?.state === "paused",
      remainingMs: runtime === undefined ? null : Math.max(0, runtime - position),
      positionMs: position,
      runtimeMs: runtime === undefined ? null : runtime,
      remote: remoteOf(item),
      ...(item.User?.title ? { viewer: item.User.title } : {}),
      ...(of === undefined ? {} : { of }),
      ...(app === undefined ? {} : { app }),
      ...streamsPlayed(item)
    }]
  })

/** What plays: every session of the server. */
export const playingRead: Read<ReadonlyArray<Playing>> = {
  service: "plex",
  path: "/status/sessions",
  schema: readAs(Sessions, PlayingNow, playingFrom),
  keptMs: movingAnswerKeptMs
}

const Client = Schema.Struct({
  machineIdentifier: Schema.optional(Schema.NullOr(Schema.String)),
  /** "timeline,playback,navigation": left out by some. */
  protocolCapabilities: Schema.optional(Schema.NullOr(Schema.String))
})
export const Clients = Schema.Struct({
  MediaContainer: Schema.Struct({
    size: Schema.optional(Schema.Number),
    Server: Schema.optional(Schema.Array(Client))
  })
}).check(Schema.makeFilter(({ MediaContainer: { Server, size } }) => Server !== undefined || size === 0))

/** The players Plex passes a command to, by their machine identifiers. */
export const controllableOf = (clients: typeof Clients.Type): ReadonlyArray<string> =>
  (clients.MediaContainer.Server ?? []).flatMap((client) =>
    client.machineIdentifier && (client.protocolCapabilities ?? "playback").split(",").includes("playback")
      ? [client.machineIdentifier]
      : []
  )

/** The players that advertise themselves to the server: it answers 404 to a command for any other. */
export const clientsRead: Read<ReadonlyArray<string>> = {
  service: "plex",
  path: "/clients",
  schema: readAs(Clients, Players, controllableOf),
  tolerated: true,
  // As the sessions they go with: an app opened a moment ago advertises itself since.
  keptMs: movingAnswerKeptMs
}

const Files = container(Schema.Struct({ ratingKey: Id, Media: Schema.optional(Schema.Unknown) }))

/** These items as the library has them: the files a transcoding session no longer describes. */
export const filesRead = (items: ReadonlyArray<string>): Read<typeof Files.Type> => ({
  service: "plex",
  path: `/library/metadata/${[...new Set(items)].sort().join(",")}`,
  schema: Files,
  tolerated: true
})

/** The streams a playback transcodes, said by its file as the library has it. */
const withFile = (playing: Playing, files: typeof Files.Type): Playing => {
  const { audio, file, video } = playing
  if (file === undefined) return playing
  const versions = mediaPlayed(
    files.MediaContainer.Metadata?.find((item) => String(item.ratingKey) === file.item)?.Media
  )
  const media = versions?.find((version) => String(version.id) === file.media) ?? versions?.[0]
  if (media === undefined) return playing
  const [videoFile, audioFile] = [videoOf(media), audioOf(media)]
  return {
    ...playing,
    ...(video?.method === "transcode" && videoFile !== undefined ? { video: { ...video, file: videoFile } } : {}),
    ...(audio?.method === "transcode" && audioFile !== undefined ? { audio: { ...audio, file: audioFile } } : {})
  }
}

/**
 * The buttons a playback's player takes. Play / Pause: a player Plex can command (`clients`; when it
 * didn't say which, any). Stop: any whose app gave its session an id. Without one, Plex makes the id up
 * from the app's token (`token=…`): ending that session takes it off Plex, and the app plays on.
 */
const controlsOf = (
  playing: Playing,
  clients: Option.Option<ReadonlyArray<string>>
): ReadonlyArray<PlaybackAction> => {
  const player = playing.remote?.player
  const commanded = player !== undefined && (Option.isNone(clients) || clients.value.includes(player))
  return [
    ...(commanded ? ["playback.playPause" as const] : []),
    ...(sessionOf(playing.key)?.startsWith("token=") === true ? [] : ["playback.stop" as const])
  ]
}

/**
 * What plays, with the buttons each player takes. Plex slow to say which it commands hasn't said: the
 * watcher that asks also follows every other service.
 */
const controlled = (playing: ReadonlyArray<Playing>, reads: HomeReads["Service"]) =>
  Effect.map(
    Effect.timeoutOption(reads.read(clientsRead), "2 seconds"),
    (clients) => playing.map((entry) => ({ ...entry, controls: controlsOf(entry, Option.flatten(clients)) }))
  )

/** What plays, with the file of what is transcoded. */
const withFiles = (playing: ReadonlyArray<Playing>, reads: HomeReads["Service"]) => {
  const items = playing.flatMap(({ file }) => file === undefined ? [] : [file.item])
  if (items.length === 0) return Effect.succeed(playing)
  return Effect.map(
    reads.read(filesRead(items)),
    (files) => Option.isNone(files) ? playing : playing.map((entry) => withFile(entry, files.value))
  )
}

/** The Plex session a playback subject belongs to (`playback:plex:<session>:<item>`). */
export const sessionOf = (subjectKey: string): string | null => {
  const [kind, server, session] = subjectKey.split(":")
  return kind === "playback" && server === "plex" && session !== undefined && session !== "" ? session : null
}

const Account = Schema.Struct({ name: Schema.optional(Schema.NullOr(Schema.String)) })
export const Accounts = Schema.Struct({
  MediaContainer: Schema.Struct({ Account: Schema.optional(Schema.Array(Account)) })
})

/** Plex's accounts by name, each once: its owner, its home's and those it shares with. One without a name is left out. */
export const viewersOf = (accounts: typeof Accounts.Type): ReadonlyArray<string> => [
  ...new Set((accounts.MediaContainer.Account ?? []).flatMap((account) => account.name ? [account.name] : []))
]

/** Every account the server knows: the viewers an iPhone can choose to follow. Needs the owner's token. */
export const viewersRead: Read<ReadonlyArray<string>> = {
  service: "plex",
  path: "/accounts",
  schema: readAs(Accounts, Viewers, viewersOf)
}

const Device = Schema.Struct({ name: Schema.optional(Schema.NullOr(Schema.String)) })
export const Devices = Schema.Struct({
  MediaContainer: Schema.Struct({ Device: Schema.optional(Schema.Array(Device)) })
})

/** Plex's devices as players: each name once, in Plex's order (it doesn't say when each played last). */
export const playersOf = (devices: typeof Devices.Type): ReadonlyArray<string> => [
  ...new Set((devices.MediaContainer.Device ?? []).flatMap((device) => device.name ? [device.name] : []))
]

/** Every device the server has seen: the players a playback flow can follow. Needs the owner's token. */
export const playersRead: Read<ReadonlyArray<string>> = {
  service: "plex",
  path: "/devices",
  schema: readAs(Devices, Players, playersOf)
}

const Guids = Schema.optional(Schema.Array(Schema.Struct({ id: Schema.optional(Schema.Unknown) })))

/** `tmdb://603` → `["tmdb", "603"]`: the ids Plex knows a title by; its own (`plex://movie/…`) is left with the rest. */
const idsOf = (guids: typeof Guids.Type): ReadonlyArray<readonly [string, string]> =>
  (guids ?? []).flatMap(({ id }) => {
    const [provider, value] = typeof id === "string" ? id.split("://") : []
    return provider === undefined || value === undefined || value === ""
      ? []
      : [[provider.toLowerCase(), value] as const]
  })

const LibraryItem = Schema.Struct({ ratingKey: Id, Guid: Guids })
export const LibraryItems = container(LibraryItem)

export const titlesOf = (items: typeof LibraryItems.Type): ReadonlyArray<ServerTitle> =>
  (items.MediaContainer.Metadata ?? []).map((item) => ({ id: String(item.ratingKey), ids: idsOf(item.Guid) }))

/**
 * The movies (type 1) or the series (type 2) Plex got last, across its libraries, newest first, with
 * their ids. A series' date is that of its last episode added, as in Jellyfin.
 */
export const latestParams = (lookup: MediaLookup, start = 0): Record<string, string> => ({
  type: lookup._tag === "Movie" ? "1" : "2",
  sort: lookup._tag === "Movie" ? "addedAt:desc" : "episode.addedAt:desc",
  includeGuids: "1",
  ...pageOf(pageSize, start)
})

const pageSize = 100

const Leaf = Schema.Struct({ parentIndex: Schema.optional(Schema.Number), index: Schema.optional(Schema.Number) })
export const Leaves = container(Leaf)

/** A series' episodes: Plex lists only those it has a file of. */
export const episodesOf = (leaves: typeof Leaves.Type): ReadonlyArray<EpisodeOnServer> =>
  (leaves.MediaContainer.Metadata ?? []).flatMap((leaf) =>
    leaf.parentIndex === undefined || leaf.index === undefined
      ? []
      : [{ season: leaf.parentIndex, episode: leaf.index }]
  )

const HistoryRow = Schema.Struct({
  ratingKey: Schema.optional(Id),
  type: Schema.optional(Schema.String),
  /** An episode's series: `/library/metadata/<its ratingKey>`. */
  grandparentKey: Schema.optional(Schema.String),
  /** Epoch seconds. */
  viewedAt: Schema.optional(Schema.Number)
})
export const History = container(HistoryRow)
export type History = typeof History.Type

/** How many plays of the home For you reads: the latest first, every account's. */
export const historyLimit = 1000

/** What was played on the server, the latest first: anyone's, as its owner's token sees it. */
export const historyRead: Read<History> = {
  service: "plex",
  path: query("/status/sessions/history/all", { sort: "viewedAt:desc", ...pageOf(historyLimit) }),
  schema: History
}

/**
 * The titles played, by Plex's id of each, with when last: a movie's own, an episode's series'. A
 * play of what Plex no longer has (no id) is left out.
 */
export const playedTitles = (history: History): ReadonlyMap<string, number> => {
  const played = new Map<string, number>()
  for (const row of history.MediaContainer.Metadata ?? []) {
    const id = row.type === "movie"
      ? row.ratingKey === undefined ? undefined : String(row.ratingKey)
      : row.type === "episode"
      ? row.grandparentKey?.split("/").pop()
      : undefined
    if (id === undefined || id === "") continue
    played.set(id, Math.max(played.get(id) ?? 0, row.viewedAt ?? 0))
  }
  return played
}

const Title = Schema.Struct({
  ratingKey: Id,
  type: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  Guid: Guids
})
export const Titles = container(Title)
export type Titles = typeof Titles.Type

/** How many titles one read asks Plex about: their ids make its path. */
export const titlesPerRead = 100

/** These titles (movies or series), by Plex's ids, with the ids the others know them by. */
export const titlesRead = (ids: ReadonlyArray<string>): Read<Titles> => ({
  service: "plex",
  path: query(`/library/metadata/${[...ids].sort().join(",")}`, { includeGuids: "1" }),
  schema: Titles
})

/** What was watched: each title played that Plex knows a TMDB id of (Seerr can't recommend from another). */
export const watchedOf = (played: ReadonlyMap<string, number>, titles: Titles): ReadonlyArray<Watched> =>
  (titles.MediaContainer.Metadata ?? []).flatMap((title) => {
    const kind = title.type === "movie" ? "movie" as const : title.type === "show" ? "series" as const : undefined
    const tmdbId = Number(idsOf(title.Guid).find(([provider]) => provider === "tmdb")?.[1])
    const playedAt = played.get(String(title.ratingKey))
    return kind === undefined || playedAt === undefined || !Number.isInteger(tmdbId) || tmdbId <= 0
      ? []
      : [{ kind, tmdbId, title: title.title ?? "", playedAt }]
  })

const watched = (reads: HomeReads["Service"]) =>
  Effect.gen(function*() {
    const history = yield* reads.read(historyRead)
    if (Option.isNone(history)) return []
    const played = playedTitles(history.value)
    const ids = [...played.keys()].sort()
    const pages = Array.from(
      { length: Math.ceil(ids.length / titlesPerRead) },
      (_, page) => ids.slice(page * titlesPerRead, (page + 1) * titlesPerRead)
    )
    const titles = yield* Effect.forEach(pages, (page) => reads.read(titlesRead(page)), { concurrency: 2 })
    return titles.flatMap((answer) => Option.isSome(answer) ? watchedOf(played, answer.value) : [])
  })

/**
 * A list asked for none of its items: Plex still says how many it holds, in `totalSize`. Its `size`
 * is how many it sent, always 0 here: an answer without `totalSize` is no count.
 */
const Total = Schema.Struct({ MediaContainer: Schema.Struct({ totalSize: Schema.Number }) })

/** How many items of a type every library holds together: 1 a movie, 2 a series, 4 an episode. */
export const totalRead = (type: "1" | "2" | "4"): Read<number> => ({
  service: "plex",
  path: query("/library/all", { type, ...pageOf(0) }),
  schema: readAs(Total, Schema.Number, (list) => list.MediaContainer.totalSize),
  tolerated: true
})

/** Public: answers without the token. Its version with its build: "1.42.1.10060-4e8b05daf". */
export const versionRead: Read<string> = {
  service: "plex",
  path: "/identity",
  schema: readAs(
    Schema.Struct({ MediaContainer: Schema.Struct({ version: Schema.String }) }),
    Schema.String,
    (identity) => identity.MediaContainer.version
  ),
  tolerated: true
}

/**
 * Plex as a media server. Stop ends the session from the server, which Plex does with a Plex Pass
 * only (it refuses otherwise). Play / Pause goes to the player through the server, as Plex's own
 * remotes do: a player that takes no remote control (a browser, some TVs) refuses it. Plex has no
 * toggle, so the playback as last read says which of the two to send.
 */
export const plexServer: MediaServer = {
  service: "plex",
  playingRead,
  controlled,
  withFiles,
  versionRead,
  counts: (reads) =>
    Effect.map(
      Effect.all([reads.read(totalRead("1")), reads.read(totalRead("2")), reads.read(totalRead("4"))], {
        concurrency: "unbounded"
      }),
      (totals) => Option.map(Option.all(totals), ([movies, series, episodes]) => ({ movies, series, episodes }))
    ),
  viewersRead,
  playersRead,
  titlesRead: (ids) => ({
    service: "plex",
    path: query(`/library/metadata/${[...ids].sort().join(",")}`, { includeGuids: "1" }),
    schema: readAs(LibraryItems, ServerTitles, titlesOf)
  }),
  control: (action, subjectKey, playing) => {
    const session = sessionOf(subjectKey)
    if (session === null) return say("plex.notItsPlayback")
    if (action === "playback.stop") {
      return {
        service: "plex",
        method: "POST",
        path: query("/status/sessions/terminate", { sessionId: session, reason: "Stopped from Quai" })
      }
    }
    const player = playing?.remote?.player
    if (playing === undefined || player === undefined) {
      return say("plex.noRemoteControl")
    }
    return {
      service: "plex",
      method: "GET",
      path: query(`/player/playback/${playing.paused ? "play" : "pause"}`, {
        type: "video",
        commandID: "1",
        // The player the server passes the command to; Plex reads its `X-Plex-` headers from the query too.
        "X-Plex-Target-Client-Identifier": player
      })
    }
  },
  library: {
    pageSize,
    latestRead: (lookup, _listedAs, start) => ({
      service: "plex",
      path: query("/library/all", latestParams(lookup, start)),
      schema: readAs(LibraryItems, ServerTitles, titlesOf)
    }),
    episodesRead: (titleId) => ({
      service: "plex",
      path: `/library/metadata/${encodeURIComponent(titleId)}/allLeaves`,
      schema: readAs(Leaves, EpisodesOnServer, episodesOf)
    })
  },
  watched
}
