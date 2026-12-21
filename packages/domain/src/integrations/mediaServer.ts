import {
  type ActionType,
  type Flow,
  InvalidAction,
  journalSourceNames,
  type MediaServerService,
  type Player
} from "@quai/api"
import type { HomeOffline } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import type { Activity } from "../flows/Engine.ts"
import { type FlowEvent, lookupIds, type MediaLookup } from "../flows/Events.ts"

/** A lookup of a series' episodes: what a media server is asked which of them it has a file of. */
export type EpisodesLookup = Extract<MediaLookup, { readonly _tag: "Episodes" }>
import type { CallRequest } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import {
  actionCall,
  type ActionHandler,
  anyEnabledFlow,
  type Integration,
  readSnapshot,
  runningWhere,
  type WatchContext,
  watchOf
} from "./Integration.ts"

/** Something playing on a player, as Quai follows it. */
export interface Playing {
  /** Its playback subject: `playback:<session>:<item>`, unique among the home's media servers. */
  readonly key: string
  readonly title: string
  /** The player's name (GLOSSARY), as its media server gives it. */
  readonly player: string
  readonly paused: boolean
  /** Milliseconds left and played, when the server knows the runtime. */
  readonly remainingMs: number | null
  readonly positionMs: number
  readonly runtimeMs: number | null
  /** What the server's remote control addresses, when it isn't in the key (Plex: its player). */
  readonly remote?: Readonly<Record<string, string>>
}

/** The buttons of a playback: what a media server's remote control is asked. */
export type PlaybackCommand = "playPause" | "stop"

/** A title a media server has, with every id it knows it by: provider (lower-cased) and id. */
export interface ServerTitle {
  /** The server's own id of it: what its episodes are read by. */
  readonly id: string
  readonly ids: ReadonlyArray<readonly [provider: string, id: string]>
}

/** An episode a media server has a file of. */
export interface EpisodeOnServer {
  readonly season: number
  readonly episode: number
}

/** A title someone played on a media server, by its TMDB id, and when last (epoch seconds; 0 unknown). */
export interface Watched {
  readonly kind: "movie" | "series"
  readonly tmdbId: number
  readonly title: string
  readonly playedAt: number
}

// Every server's answers are read into these, never written back (`readAs`).
export const PlayingNow = Schema.Array(Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  player: Schema.String,
  paused: Schema.Boolean,
  remainingMs: Schema.NullOr(Schema.Number),
  positionMs: Schema.Number,
  runtimeMs: Schema.NullOr(Schema.Number),
  remote: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
}))
export const Players = Schema.Array(Schema.Struct({ name: Schema.String, lastUser: Schema.optionalKey(Schema.String) }))
export const ServerTitles = Schema.Array(
  Schema.Struct({ id: Schema.String, ids: Schema.Array(Schema.Tuple([Schema.String, Schema.String])) })
)
export const EpisodesOnServer = Schema.Array(Schema.Struct({ season: Schema.Number, episode: Schema.Number }))

const pad = (value: number) => value.toString().padStart(2, "0")

/** "Severance · S02E03": how an episode playing is titled, whatever the server. */
export const episodeTitle = (series: string, season: number, episode: number) =>
  `${series} · S${pad(season)}E${pad(episode)}`

/**
 * A media server (GLOSSARY): everything Quai reads of one and asks of it, each in the server's own
 * API, answered in the same words. Adding a server is writing this for it and listing it in
 * `mediaServers.ts`; the playback flow, a download's "Ready to watch", For you and the Services
 * tile follow.
 */
export interface MediaServer {
  readonly service: MediaServerService
  /** What plays on it now. */
  readonly playingRead: Read<ReadonlyArray<Playing>>
  /** Every player it has seen, most recently used first when it says: the names a playback flow can follow. */
  readonly playersRead: Read<ReadonlyArray<Player>>
  /**
   * Its remote control: the call for a button pressed on a playback. `playing` is the playback as
   * last read, when it still plays; `nowMs`, when it is pressed. A refusal in words (a string) when
   * the server can't.
   */
  readonly control: (
    command: PlaybackCommand,
    subjectKey: string,
    playing: Playing | undefined,
    nowMs: number
  ) => CallRequest | string
  /** Its titles, to tell when one just imported is ready to watch. */
  readonly library: {
    /**
     * For a server that lists its library per user (Jellyfin): whose it is listed as, read every
     * hour; null when it has none to list it as. Until it is read, the library is listed without one.
     */
    readonly listedAsRead?: Read<string | null>
    /** The titles of the lookup's kind it got last, newest first: one just imported is among them. */
    readonly latestRead: (lookup: MediaLookup, listedAs: string | null) => Read<ReadonlyArray<ServerTitle>>
    /**
     * The episodes of a series it has a file of: every one, or those of the lookup alone (Silo, which
     * finds an episode by the ids it is named by).
     */
    readonly episodesRead: (
      titleId: string,
      listedAs: string | null,
      lookup: EpisodesLookup
    ) => Read<ReadonlyArray<EpisodeOnServer>>
  }
  /** What the home watched on it, anyone: nothing for what it didn't answer. */
  readonly watched: (reads: HomeReads["Service"]) => Effect.Effect<ReadonlyArray<Watched>, HomeOffline>
}

/** The media server a playback is on, when its key names it (`playback:plex:…`, `playback:silo:…`); Jellyfin's names none. */
export const playbackServer = (subjectKey: string): MediaServerService => {
  const [kind, server] = subjectKey.split(":")
  return kind === "playback" && (server === "plex" || server === "silo") ? server : "jellyfin"
}

/**
 * Turns two successive readings of what plays into playback events: new items started, the ones
 * still there moved on, the ones gone stopped.
 */
export const playbackEvents = (
  before: ReadonlyMap<string, Playing>,
  now: ReadonlyArray<Playing>,
  nowMs: number
): ReadonlyArray<FlowEvent> => {
  const events: Array<FlowEvent> = []
  const seen = new Set<string>()
  for (const playing of now) {
    seen.add(playing.key)
    const subject = { kind: "playback" as const, key: playing.key, title: playing.title, device: playing.player }
    const values = playing.paused
      ? {
        paused: true,
        detail: playing.player,
        ...(playing.runtimeMs === null || playing.runtimeMs === 0
          ? {}
          : { progress: playing.positionMs / playing.runtimeMs })
      }
      : {
        paused: false,
        detail: playing.player,
        ...(playing.remainingMs === null
          ? {}
          : { endsAt: nowMs + playing.remainingMs, startsAt: nowMs - playing.positionMs })
      }
    events.push({ type: before.has(playing.key) ? "playback.progress" : "playback.started", subject, values })
  }
  for (const [key, previous] of before) {
    if (!seen.has(key)) {
      events.push({
        type: "playback.stopped",
        subject: { kind: "playback", key, title: previous.title, device: previous.player }
      })
    }
  }
  return events
}

/**
 * The title of the lookup among a server's, by any id both know: TMDB or IMDb for a movie, TVDB,
 * TMDB or IMDb for a series. Never its name (Sonarr's "Our House (2022)" is the server's "Our
 * House", and a library in another language names it otherwise).
 */
export const matchTitle = (titles: ReadonlyArray<ServerTitle>, lookup: MediaLookup): string | null => {
  const wanted = lookupIds(lookup)
  return titles.find((title) =>
    wanted.some(([provider, id]) => title.ids.some(([known, value]) => known === provider && value === id))
  )?.id ?? null
}

/** Whether the server has a file of every episode of the lookup. */
export const hasEpisodes = (onServer: ReadonlyArray<EpisodeOnServer>, lookup: EpisodesLookup) => {
  const present = new Set(onServer.map((episode) => `${episode.season}:${episode.episode}`))
  return lookup.episodes.every((episode) => present.has(`${episode.season}:${episode.episode}`))
}

/** The players the home's media servers know, each name once, in the servers' order; None when none answered. */
export const knownPlayers = (
  answers: ReadonlyArray<Option.Option<ReadonlyArray<Player>>>
): Option.Option<ReadonlyArray<Player>> => {
  const answered = answers.flatMap(Option.toArray)
  if (answered.length === 0) return Option.none()
  const byName = new Map<string, Player>()
  for (const player of answered.flat()) if (!byName.has(player.name)) byName.set(player.name, player)
  return Option.some([...byName.values()])
}

/**
 * What a playback flow offers its iPhone to choose from: its filter's players first (in its order,
 * known to a media server or not), then every other player known. Nothing for another flow, or
 * when there is nothing to list (no media server read, no filter).
 */
export const followedPlayers = (
  flow: Flow,
  known: Option.Option<ReadonlyArray<Player>>
): { readonly devices?: ReadonlyArray<Player> } => {
  if (flow.subject !== "playback") return {}
  const filter = flow.filter.devices ?? []
  if (filter.length === 0) return Option.match(known, { onNone: () => ({}), onSome: (all) => ({ devices: all }) })
  // Those it follows first, even one no server lists any more; then the others, to add.
  const all = Option.getOrElse(known, () => [])
  const byName = new Map(all.map((player) => [player.name, player]))
  const followed = new Set(filter)
  return {
    devices: [
      ...filter.map((name) => byName.get(name) ?? { name }),
      ...all.filter((player) => !followed.has(player.name))
    ]
  }
}

export const watchIds = (service: MediaServerService) => ({
  sessions: `${service}:sessions`,
  users: `${service}:users`,
  find: (subjectKey: string) => `${service}:find:${subjectKey}`,
  episodes: (subjectKey: string) => `${service}:episodes:${subjectKey}`
})

/** Running activities waiting for "Ready to watch", with a lookup to search the server by. */
const awaitingAvailability = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(context, (activity, flow) => {
    const target = flow.steps.findIndex((step) => step.on === "media.available")
    return activity.lookup !== null && target > activity.stepIndex
  })

const available = (activity: Activity): ReadonlyArray<FlowEvent> => [{
  type: "media.available",
  subject: {
    kind: "media",
    key: activity.subjectKey,
    title: activity.title,
    mediaType: activity.lookup!._tag === "Movie" ? "movie" : "series"
  }
}]

/**
 * A media server doesn't push to Quai: Quai Home reads, every 15 s, whether imported titles are
 * available (while some activity awaits it) and what plays (while a playback flow is on). A series
 * is found in two reads: the series among the latest by its ids, then its episodes. Its remote
 * control runs the buttons of its own playbacks, as one-off calls through Quai Home. With several
 * servers, a title is available once any has it.
 */
export const mediaServerIntegration = (server: MediaServer) =>
  Effect.gen(function*() {
    const reads = yield* HomeReads
    const name = journalSourceNames[server.service]
    const ids = watchIds(server.service)
    // What played at the last reading, to tell started, moved and stopped apart.
    let playing = new Map<string, Playing>()
    // Series found, by subject: their episodes are read next.
    const series = new Map<string, string>()
    // Whose library is listed, once the server said.
    let listedAs: string | null = null

    const command = (pressed: PlaybackCommand): ActionHandler => (activity) => {
      if (!activity.subjectKey.startsWith("playback:")) {
        return Effect.fail(new InvalidAction({ message: "Not a playback." }))
      }
      return Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
        const call = server.control(pressed, activity.subjectKey, playing.get(activity.subjectKey), nowMs)
        return typeof call === "string"
          ? Effect.fail(new InvalidAction({ message: `${name}: ${call}` }))
          : actionCall(reads, name, call)
      })
    }

    const actions: Partial<Record<ActionType, ActionHandler>> = {
      "playback.playPause": command("playPause"),
      "playback.stop": command("stop")
    }

    /** A title an activity awaits: available once the server lists it (a series, then its episodes). */
    const readAvailability = (
      snapshot: Parameters<NonNullable<Integration["watcher"]>["read"]>[0],
      context: WatchContext
    ) =>
      Effect.gen(function*() {
        const watchId = snapshot.watch.id
        const activity = awaitingAvailability(context).find((candidate) =>
          watchId === ids.find(candidate.subjectKey) || watchId === ids.episodes(candidate.subjectKey)
        )
        if (activity === undefined) return []
        const lookup = activity.lookup!
        if (watchId === ids.episodes(activity.subjectKey)) {
          const found = series.get(activity.subjectKey)
          if (lookup._tag !== "Episodes" || found === undefined) return []
          const episodes = yield* readSnapshot(server.library.episodesRead(found, listedAs, lookup), snapshot)
          return Option.isSome(episodes) && hasEpisodes(episodes.value, lookup) ? available(activity) : []
        }
        const titles = yield* readSnapshot(server.library.latestRead(lookup, listedAs), snapshot)
        if (Option.isNone(titles)) return []
        const id = matchTitle(titles.value, lookup)
        if (id === null) return []
        if (lookup._tag === "Movie") return available(activity)
        // The series is there: its episodes are watched next (the Hub syncs after each read).
        series.set(activity.subjectKey, id)
        return []
      })

    const integration: Integration = {
      service: server.service,
      watcher: {
        watches: (context) => {
          const awaiting = awaitingAvailability(context)
          const keys = new Set(awaiting.map((activity) => activity.subjectKey))
          for (const key of series.keys()) if (!keys.has(key)) series.delete(key)
          const seen = new Set<string>()
          const listedAsRead = server.library.listedAsRead
          const watches = [
            ...(awaiting.length === 0 || listedAsRead === undefined ? [] : [watchOf(ids.users, listedAsRead, 3600)]),
            ...awaiting.flatMap((activity) => {
              if (seen.has(activity.subjectKey)) return []
              seen.add(activity.subjectKey)
              const lookup = activity.lookup!
              const found = series.get(activity.subjectKey)
              return lookup._tag === "Episodes" && found !== undefined
                ? [watchOf(ids.episodes(activity.subjectKey), server.library.episodesRead(found, listedAs, lookup), 15)]
                : [watchOf(ids.find(activity.subjectKey), server.library.latestRead(lookup, listedAs), 15)]
            })
          ]
          if (anyEnabledFlow(context, "playback")) {
            watches.push(watchOf(ids.sessions, server.playingRead, 15))
          } else {
            playing = new Map()
          }
          return watches
        },
        read: (snapshot, context) =>
          Effect.gen(function*() {
            if (snapshot.watch.id === ids.sessions) {
              const now = yield* readSnapshot(server.playingRead, snapshot)
              if (Option.isNone(now)) return []
              const events = playbackEvents(playing, now.value, yield* Clock.currentTimeMillis)
              playing = new Map(now.value.map((entry) => [entry.key, entry]))
              return events
            }
            if (snapshot.watch.id === ids.users && server.library.listedAsRead !== undefined) {
              const user = yield* readSnapshot(server.library.listedAsRead, snapshot)
              if (Option.isSome(user)) {
                listedAs = user.value
                if (listedAs === null) yield* Effect.logWarning(`${name}: no enabled user to list the library as`)
              }
              return []
            }
            return yield* readAvailability(snapshot, context)
          })
      },
      actions
    }
    return integration
  })
