import {
  type ActionType,
  InvalidAction,
  journalSourceNames,
  type MediaServerService,
  type PlayedTitle,
  say,
  type TitleKind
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
  /** The viewer (GLOSSARY), when the server names one. */
  readonly viewer?: string
  /** The title played, when the server says which. */
  readonly of?: PlayingOf
}

/**
 * The title a playback is of, by the server's own id of it: a movie's own, an episode's series'.
 * With the ids the session itself names it by, when it does.
 */
export interface PlayingOf {
  readonly kind: TitleKind
  readonly id: string
  readonly ids?: ReadonlyArray<readonly [provider: string, id: string]>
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
  remote: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  viewer: Schema.optionalKey(Schema.String),
  of: Schema.optionalKey(Schema.Struct({
    kind: Schema.Literals(["movie", "series"]),
    id: Schema.String,
    ids: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))
  }))
}))
export const Viewers = Schema.Array(Schema.String)
export const Players = Schema.Array(Schema.String)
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
/** What a media server's library holds. */
export interface LibraryCounts {
  readonly movies: number
  readonly series: number
  readonly episodes: number
}

export interface MediaServer {
  readonly service: MediaServerService
  /** What plays on it now. */
  readonly playingRead: Read<ReadonlyArray<Playing>>
  /** Its version, as it says it, for a server whose answer Quai knows. */
  readonly versionRead?: Read<string>
  /** How many movies, series and episodes its library holds, for a server that counts them; None when it didn't answer. */
  readonly counts?: (reads: HomeReads["Service"]) => Effect.Effect<Option.Option<LibraryCounts>, HomeOffline>
  /** The viewers it names, each once: those an iPhone can choose to follow. */
  readonly viewersRead: Read<ReadonlyArray<string>>
  /** The players it has seen, each once, most recently used first when it says: those a playback flow can follow. */
  readonly playersRead: Read<ReadonlyArray<string>>
  /**
   * These titles, by its own ids of them, with every id it knows them by: what a playback is of,
   * when its session doesn't say. `listedAs` as for its library.
   */
  readonly titlesRead: (ids: ReadonlyArray<string>, listedAs: string | null) => Read<ReadonlyArray<ServerTitle>>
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

/** A positive whole number a service gave as text; none for anything else. */
const wholeId = (value: string | undefined): number | undefined => {
  const id = Number(value)
  return value !== undefined && Number.isInteger(id) && id > 0 ? id : undefined
}

/**
 * The title a playback is of, by the ids the library knows a title by: a movie's TMDB id, a series'
 * TVDB or TMDB id. Null when the server knows it by none of them.
 */
export const playedTitle = (
  kind: TitleKind,
  ids: ReadonlyArray<readonly [provider: string, id: string]>
): PlayedTitle | null => {
  const idOf = (provider: string) => wholeId(ids.find(([known]) => known === provider)?.[1])
  const tmdbId = idOf("tmdb")
  const tvdbId = kind === "series" ? idOf("tvdb") : undefined
  return tmdbId === undefined && tvdbId === undefined
    ? null
    : { kind, ...(tmdbId === undefined ? {} : { tmdbId }), ...(tvdbId === undefined ? {} : { tvdbId }) }
}

const playbackSubject = (playing: Playing, of: PlayedTitle | undefined) => ({
  kind: "playback" as const,
  key: playing.key,
  title: playing.title,
  player: playing.player,
  ...(playing.viewer === undefined ? {} : { viewer: playing.viewer }),
  ...(of === undefined ? {} : { of }),
  ...(playing.runtimeMs === null || playing.runtimeMs === 0 ? {} : { runtimeMs: playing.runtimeMs })
})

/**
 * Turns two successive readings of what plays into playback events: new items started, the ones
 * still there moved on, the ones gone stopped. `titleOf` says the title each is of, once known.
 */
export const playbackEvents = (
  before: ReadonlyMap<string, Playing>,
  now: ReadonlyArray<Playing>,
  nowMs: number,
  titleOf: (playing: Playing) => PlayedTitle | undefined = () => undefined
): ReadonlyArray<FlowEvent> => {
  const events: Array<FlowEvent> = []
  const seen = new Set<string>()
  for (const playing of now) {
    seen.add(playing.key)
    const subject = playbackSubject(playing, titleOf(playing))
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
      events.push({ type: "playback.stopped", subject: playbackSubject(previous, titleOf(previous)) })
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

/** The players the home's media servers know, a name several know once, in the servers' order. */
export const knownPlayers = (answers: ReadonlyArray<Option.Option<ReadonlyArray<string>>>): ReadonlyArray<string> => [
  ...new Set(answers.flatMap(Option.toArray).flat())
]

/**
 * The viewers an iPhone can choose to follow: those it chose first (in its order, named by a media
 * server or not), then every other the home's media servers name, a name several know once.
 */
export const offeredViewers = (
  chosen: ReadonlyArray<string>,
  answers: ReadonlyArray<Option.Option<ReadonlyArray<string>>>
): ReadonlyArray<string> => [...new Set([...chosen, ...answers.flatMap(Option.toArray).flat()])]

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
    // The titles played, by the server's ids of them: null for one it knows by no id of the library's.
    const played = new Map<string, PlayedTitle | null>()

    /**
     * Finds the titles of what plays, each once: from its session when it names them, else asked
     * of the server. One it didn't answer for is asked again at the next reading.
     */
    const findPlayed = (now: ReadonlyArray<Playing>) =>
      Effect.gen(function*() {
        const playingIds = new Set(now.flatMap((entry) => entry.of === undefined ? [] : [entry.of.id]))
        for (const id of played.keys()) if (!playingIds.has(id)) played.delete(id)
        const asked = new Map<string, PlayingOf>()
        for (const { of } of now) {
          if (of === undefined || played.has(of.id)) continue
          const named = playedTitle(of.kind, of.ids ?? [])
          if (named === null) asked.set(of.id, of)
          else played.set(of.id, named)
        }
        if (asked.size === 0) return
        const titles = yield* reads.read(server.titlesRead([...asked.keys()], listedAs)).pipe(
          Effect.catchTag("HomeOffline", () => Effect.succeedNone)
        )
        if (Option.isNone(titles)) return
        for (const of of asked.values()) {
          const found = titles.value.find((title) => title.id === of.id)
          played.set(of.id, found === undefined ? null : playedTitle(of.kind, found.ids))
        }
      })

    const titleOf = (playing: Playing) => playing.of === undefined ? undefined : played.get(playing.of.id) ?? undefined

    const command = (pressed: PlaybackCommand): ActionHandler => (activity) => {
      if (!activity.subjectKey.startsWith("playback:")) {
        return Effect.fail(
          new InvalidAction({ message: say({ en: "Not a playback.", fr: "Ce n'est pas une lecture." }) })
        )
      }
      return Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
        const call = server.control(pressed, activity.subjectKey, playing.get(activity.subjectKey), nowMs)
        return typeof call === "string"
          ? Effect.fail(new InvalidAction({ message: say({ en: `${name}: ${call}`, fr: `${name}\u00a0: ${call}` }) }))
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
            played.clear()
          }
          return watches
        },
        read: (snapshot, context) =>
          Effect.gen(function*() {
            if (snapshot.watch.id === ids.sessions) {
              const now = yield* readSnapshot(server.playingRead, snapshot)
              if (Option.isNone(now)) return []
              yield* findPlayed(now.value)
              const events = playbackEvents(playing, now.value, yield* Clock.currentTimeMillis, titleOf)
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
