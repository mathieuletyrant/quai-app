import { say } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { MediaLookup } from "../flows/Events.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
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

// Plex Media Server's API (developer.plex.tv/pms): JSON when asked for it (Quai Home does), every
// answer a `MediaContainer`, whose `Metadata` is left out when it holds nothing.

/** An id of Plex's: a string in its JSON, a number in places. */
const Id = Schema.Union([Schema.String, Schema.Number])

const container = <Fields extends Schema.Struct.Fields>(item: Schema.Struct<Fields>) =>
  Schema.Struct({ MediaContainer: Schema.Struct({ Metadata: Schema.optional(Schema.Array(item)) }) })

const query = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`

/** One page from the start: Plex pages by these, as headers or in the query. */
const firstPage = (size: number) => ({ "X-Plex-Container-Start": "0", "X-Plex-Container-Size": String(size) })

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
    state: Schema.optional(Schema.NullOr(Schema.String))
  })),
  Session: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.NullOr(Id)) }))
})
export const Sessions = container(SessionItem)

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
      ...(of === undefined ? {} : { of })
    }]
  })

/** What plays: every session of the server. */
export const playingRead: Read<ReadonlyArray<Playing>> = {
  service: "plex",
  path: "/status/sessions",
  schema: readAs(Sessions, PlayingNow, playingFrom)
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
export const latestParams = (lookup: MediaLookup): Record<string, string> => ({
  type: lookup._tag === "Movie" ? "1" : "2",
  sort: lookup._tag === "Movie" ? "addedAt:desc" : "episode.addedAt:desc",
  includeGuids: "1",
  ...firstPage(100)
})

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
  path: query("/status/sessions/history/all", { sort: "viewedAt:desc", ...firstPage(historyLimit) }),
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
 * Plex as a media server. Stop ends the session from the server, which Plex does with a Plex Pass
 * only (it refuses otherwise). Play / Pause goes to the player through the server, as Plex's own
 * remotes do: a player that takes no remote control (a browser, some TVs) refuses it. Plex has no
 * toggle, so the playback as last read says which of the two to send.
 */
/**
 * A list asked for none of its items: Plex still says how many it holds, in `totalSize`. Its `size`
 * is how many it sent, always 0 here: an answer without `totalSize` is no count.
 */
const Total = Schema.Struct({ MediaContainer: Schema.Struct({ totalSize: Schema.Number }) })

/** How many items of a type every library holds together: 1 a movie, 2 a series, 4 an episode. */
export const totalRead = (type: "1" | "2" | "4"): Read<number> => ({
  service: "plex",
  path: query("/library/all", { type, ...firstPage(0) }),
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

export const plexServer: MediaServer = {
  service: "plex",
  playingRead,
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
  control: (command, subjectKey, playing) => {
    const session = sessionOf(subjectKey)
    if (session === null) return say({ en: "not a playback of its own", fr: "ce n'est pas une de ses lectures" })
    if (command === "stop") {
      return {
        service: "plex",
        method: "POST",
        path: query("/status/sessions/terminate", { sessionId: session, reason: "Stopped from Quai" })
      }
    }
    const player = playing?.remote?.player
    if (playing === undefined || player === undefined) {
      return say({ en: "this player takes no remote control", fr: "ce lecteur ne se pilote pas à distance" })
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
    latestRead: (lookup) => ({
      service: "plex",
      path: query("/library/all", latestParams(lookup)),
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
