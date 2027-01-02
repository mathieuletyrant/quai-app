import {
  type ActionType,
  InvalidAction,
  journalSourceNames,
  type MediaServerService,
  PlaybackAction,
  PlaybackStream,
  type PlayedTitle,
  say
} from "@quai/api"
import type { HomeOffline } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import { type Activity, awaitsAvailability } from "../flows/Engine.ts"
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
import { makePlayedTitles } from "./playedTitles.ts"
import { episodeCode } from "./sonarr.ts"

/** Something playing on a player, as Quai follows it. */
export type Playing = (typeof PlayingNow.Type)[number]

/**
 * The title a playback is of, by the server's own id of it: a movie's own, an episode's series'.
 * With the ids the session itself names it by, when it does.
 */
export type PlayingOf = NonNullable<Playing["of"]>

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
  /** Its playback subject: `playback:<session>:<item>`, unique among the home's media servers. */
  key: Schema.String,
  title: Schema.String,
  /** The player's name (GLOSSARY), as its media server gives it. */
  player: Schema.String,
  paused: Schema.Boolean,
  /** Milliseconds left and played, when the server knows the runtime. */
  remainingMs: Schema.NullOr(Schema.Number),
  positionMs: Schema.Number,
  runtimeMs: Schema.NullOr(Schema.Number),
  /** What the server's remote control addresses, when it isn't in the key (Plex: its player). */
  remote: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** The viewer (GLOSSARY), when the server names one. */
  viewer: Schema.optionalKey(Schema.String),
  /** The title played, when the server says which. */
  of: Schema.optionalKey(Schema.Struct({
    kind: Schema.Literals(["movie", "series"]),
    id: Schema.String,
    ids: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))
  })),
  /** The app it plays in, when the server names one. */
  app: Schema.optionalKey(Schema.String),
  /** What is played and how it is sent, as far as the server says. */
  video: Schema.optionalKey(PlaybackStream),
  audio: Schema.optionalKey(PlaybackStream),
  /** The buttons its player takes; absent when the server doesn't say: all of them. */
  controls: Schema.optionalKey(Schema.Array(PlaybackAction)),
  /** The file it plays, by the server's own ids, when its session says too little of it (Plex, transcoding). */
  file: Schema.optionalKey(Schema.Struct({ item: Schema.String, media: Schema.optionalKey(Schema.String) }))
}))
export const Viewers = Schema.Array(Schema.String)
export const Players = Schema.Array(Schema.String)
export const ServerTitles = Schema.Array(
  Schema.Struct({ id: Schema.String, ids: Schema.Array(Schema.Tuple([Schema.String, Schema.String])) })
)
export const EpisodesOnServer = Schema.Array(Schema.Struct({ season: Schema.Number, episode: Schema.Number }))

/** "Severance · S02E03": how an episode playing is titled, whatever the server. */
export const episodeTitle = (series: string, season: number, episode: number) =>
  `${series} · ${episodeCode(season, episode)}`

/** What a media server's library holds. */
export interface LibraryCounts {
  readonly movies: number
  readonly series: number
  readonly episodes: number
}

/** Adds to what plays what the server says elsewhere than in its sessions. */
type Completes = (
  playing: ReadonlyArray<Playing>,
  reads: HomeReads["Service"]
) => Effect.Effect<ReadonlyArray<Playing>, HomeOffline>

/** What plays, completed by a server that has something to add; nothing playing asks it nothing. */
export const completedBy = (
  completes: Completes | undefined,
  playing: ReadonlyArray<Playing>,
  reads: HomeReads["Service"]
) => completes === undefined || playing.length === 0 ? Effect.succeed(playing) : completes(playing, reads)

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
  /** What plays, with the buttons each player takes, when the server says them elsewhere than in its sessions. */
  readonly controlled?: Completes
  /** What plays, with what its sessions leave out of the files; as it was when the server doesn't answer. */
  readonly withFiles?: Completes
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
    action: PlaybackAction,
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
    /** Servers with offset paging can look beyond the newest titles after an import. */
    readonly pageSize?: number
    readonly latestRead: (
      lookup: MediaLookup,
      listedAs: string | null,
      start?: number
    ) => Read<ReadonlyArray<ServerTitle>>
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

const playbackSubject = (playing: Playing, of: PlayedTitle | undefined) => ({
  kind: "playback" as const,
  key: playing.key,
  title: playing.title,
  player: playing.player,
  ...(playing.viewer === undefined ? {} : { viewer: playing.viewer }),
  ...(of === undefined ? {} : { of }),
  ...(playing.runtimeMs === null || playing.runtimeMs === 0 ? {} : { runtimeMs: playing.runtimeMs }),
  ...(playing.controls === undefined ? {} : { controls: playing.controls })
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
  return lookup.episodes.length > 0 &&
    lookup.episodes.every((episode) => present.has(`${episode.season}:${episode.episode}`))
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
  older: (kind: MediaLookup["_tag"], start: number) => `${service}:older:${kind}:${start}`,
  find: (subjectKey: string) => `${service}:find:${subjectKey}`,
  episodes: (subjectKey: string) => `${service}:episodes:${subjectKey}`
})

/** Running activities waiting for "Ready to watch", with a lookup to search the server by. */
const awaitingAvailability = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(context, (activity, flow) => activity.lookup !== null && awaitsAvailability(flow, activity))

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
 * Presses a playback's button on its media server: `playing` as last read, when it still plays. What
 * was kept of the server is forgotten: Plex's Play and Pause are GETs, which forget nothing by themselves.
 */
export const pressOn = (
  server: MediaServer,
  reads: HomeReads["Service"],
  { action, playing, subjectKey }: {
    readonly action: PlaybackAction
    readonly subjectKey: string
    readonly playing: Playing | undefined
  }
): Effect.Effect<void, InvalidAction> =>
  Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
    const name = journalSourceNames[server.service]
    const call = server.control(action, subjectKey, playing, nowMs)
    return typeof call === "string"
      ? Effect.fail(new InvalidAction({ message: say("mediaServer.saidBy", { name, call }) }))
      : Effect.andThen(actionCall(reads, name, call), reads.forget(server.service))
  })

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
    const titles = makePlayedTitles(server, reads)

    const press = (action: PlaybackAction): ActionHandler => (activity) => {
      if (!activity.subjectKey.startsWith("playback:")) {
        return Effect.fail(
          new InvalidAction({ message: say("mediaServer.notAPlayback") })
        )
      }
      return pressOn(server, reads, {
        action,
        subjectKey: activity.subjectKey,
        playing: playing.get(activity.subjectKey)
      })
    }

    const actions: Partial<Record<ActionType, ActionHandler>> = {
      "playback.playPause": press("playback.playPause"),
      "playback.stop": press("playback.stop")
    }

    // A large import can push a title out of the latest page before the first reading.
    // Keep that watch running. Share one older page per kind across all waiting downloads.
    const pages = new Map<MediaLookup["_tag"], { start: number; after: number; previous?: string }>()
    const olderTitles = (context: WatchContext, awaiting: ReadonlyArray<Activity>) => {
      const size = server.library.pageSize
      if (!size) return []
      const waiting = awaiting.filter((activity) => {
        if (series.has(activity.subjectKey)) return false
        // Activities already at Imported before this version have no imported flag.
        const flow = context.flows.find((flow) => flow.id === activity.flowId)
        return activity.imported ?? flow?.steps[activity.stepIndex]?.on === "media.imported"
      })
      return (["Movie", "Episodes"] as const).flatMap((kind) => {
        const jobs = waiting.filter((activity) => activity.lookup?._tag === kind)
        const lookup = jobs[0]?.lookup
        if (!lookup) {
          pages.delete(kind)
          return []
        }
        const page = pages.get(kind)
        if (!page) {
          pages.set(kind, { start: size, after: context.now + 15_000 })
          return []
        }
        if (page.after > context.now) return []
        const read = server.library.latestRead(lookup, listedAs, page.start)
        const watch = watchOf(ids.older(kind, page.start), read, 15)
        return [{ kind, jobs, read, watch, size, ...page }]
      })
    }

    const foundTitle = (activity: Activity, titles: ReadonlyArray<ServerTitle>) => {
      const id = matchTitle(titles, activity.lookup!)
      if (id === null) return []
      if (activity.lookup!._tag === "Movie") return available(activity)
      // The series is there: its episodes are watched next (the Hub syncs after each read).
      series.set(activity.subjectKey, id)
      return []
    }

    /** A title an activity awaits: available once the server lists it (a series, then its episodes). */
    const readAvailability = (
      snapshot: Parameters<NonNullable<Integration["watcher"]>["read"]>[0],
      context: WatchContext
    ) =>
      Effect.gen(function*() {
        const watchId = snapshot.watch.id
        const awaiting = awaitingAvailability(context)
        const page = olderTitles(context, awaiting).find(({ watch }) => watch.id === watchId)
        if (page) {
          const answer = yield* readSnapshot(page.read, snapshot)
          if (Option.isNone(answer)) return []
          // Stop on a short page or if the server ignored the offset. Give a late scan
          // five minutes before checking older entries again.
          const first = answer.value[0]?.id
          const more = answer.value.length === page.size && first !== undefined && first !== page.previous
          pages.set(
            page.kind,
            more
              ? { start: page.start + page.size, after: context.now + 15_000, previous: first }
              : { start: page.size, after: context.now + 300_000 }
          )

          const jobs = new Map(page.jobs.map((job) => [job.subjectKey, job]))
          return [...jobs.values()].flatMap((job) => foundTitle(job, answer.value))
        }
        const activity = awaiting.find((candidate) =>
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
        return foundTitle(activity, titles.value)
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
            ...olderTitles(context, awaiting).map(({ watch }) => watch),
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
            titles.clear()
          }
          return watches
        },
        read: (snapshot, context) =>
          Effect.gen(function*() {
            if (snapshot.watch.id === ids.sessions) {
              const read = yield* readSnapshot(server.playingRead, snapshot)
              if (Option.isNone(read)) return []
              const now = yield* completedBy(server.controlled, read.value, reads).pipe(
                Effect.catchTag("HomeOffline", () => Effect.succeed(read.value))
              )
              yield* titles.find(now, listedAs)
              const events = playbackEvents(playing, now, yield* Clock.currentTimeMillis, titles.of)
              playing = new Map(now.map((entry) => [entry.key, entry]))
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
