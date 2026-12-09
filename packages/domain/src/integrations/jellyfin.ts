import { type ActionType, type Flow, InvalidAction, type JellyfinDevice } from "@quai/api"
import { Clock, Effect, Option, Schema } from "effect"
import type { Activity } from "../flows/Engine.ts"
import { type FlowEvent, lookupIds, type MediaLookup } from "../flows/Events.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import {
  actionCall,
  type ActionHandler,
  anyEnabledFlow,
  type Integration,
  readJson,
  runningWhere,
  type WatchContext
} from "./Integration.ts"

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

/** A title someone played on Jellyfin, by its TMDB id, and when last (epoch seconds; 0 unknown). */
export interface Watched {
  readonly kind: "movie" | "series"
  readonly tmdbId: number
  readonly title: string
  readonly playedAt: number
}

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

const DeviceInfo = Schema.Struct({
  Name: Schema.optional(Schema.NullOr(Schema.String)),
  /** The name set in Jellyfin's dashboard, which its sessions then carry instead of `Name`. */
  CustomName: Schema.optional(Schema.NullOr(Schema.String)),
  LastUserName: Schema.optional(Schema.NullOr(Schema.String)),
  DateLastActivity: Schema.optional(Schema.NullOr(Schema.String))
})
export const DevicesResult = Schema.Struct({ Items: Schema.Array(DeviceInfo) })

/** Every device Jellyfin has seen: the names a playback flow can follow. Needs an administrator's key. */
export const devicesRead: Read<typeof DevicesResult.Type> = {
  service: "jellyfin",
  path: "/Devices",
  schema: DevicesResult
}

const nameOf = (device: typeof DeviceInfo.Type) => {
  const name = (device.CustomName ?? "") !== "" ? device.CustomName : device.Name
  return name === null || name === undefined || name === "" ? null : name
}

const recentFirst = (result: typeof DevicesResult.Type): ReadonlyArray<JellyfinDevice> => {
  const known = new Map<string, JellyfinDevice>()
  // ISO dates sort as text; a device without one goes last.
  const sorted = [...result.Items].sort((left, right) =>
    (right.DateLastActivity ?? "").localeCompare(left.DateLastActivity ?? "")
  )
  for (const device of sorted) {
    const name = nameOf(device)
    if (name === null || known.has(name)) continue
    const user = device.LastUserName
    known.set(name, { name, ...(user === null || user === undefined || user === "" ? {} : { lastUser: user }) })
  }
  return [...known.values()]
}

/**
 * What a playback flow offers its iPhone to choose from: its filter's devices first (in its order,
 * known to Jellyfin or not), then every other device Jellyfin knows, most recently used first.
 * Nothing for another flow, or when there is nothing to list (Jellyfin unread, no filter).
 */
export const followedDevices = (
  flow: Flow,
  known: Option.Option<typeof DevicesResult.Type>
): { readonly devices?: ReadonlyArray<JellyfinDevice> } => {
  if (flow.subject !== "playback") return {}
  const filter = flow.filter.devices ?? []
  const devices = Option.map(known, recentFirst)
  if (filter.length === 0) return Option.match(devices, { onNone: () => ({}), onSome: (all) => ({ devices: all }) })
  // Those it follows first, even one Jellyfin no longer lists; then the others, to add.
  const all = Option.getOrElse(devices, () => [])
  const byName = new Map(all.map((device) => [device.name, device]))
  const followed = new Set(filter)
  return {
    devices: [
      ...filter.map((name) => byName.get(name) ?? { name }),
      ...all.filter((device) => !followed.has(device.name))
    ]
  }
}

const Session = Schema.Struct({
  Id: Schema.String,
  DeviceName: Schema.optional(Schema.String),
  NowPlayingItem: Schema.optional(Schema.Struct({
    Id: Schema.String,
    Name: Schema.String,
    SeriesName: Schema.optional(Schema.String),
    ParentIndexNumber: Schema.optional(Schema.Number),
    IndexNumber: Schema.optional(Schema.Number),
    RunTimeTicks: Schema.optional(Schema.Number)
  })),
  PlayState: Schema.optional(Schema.Struct({
    PositionTicks: Schema.optional(Schema.Number),
    IsPaused: Schema.optional(Schema.Boolean)
  }))
})
export const Sessions = Schema.Array(Session)

/** Something playing on a Jellyfin device, as Quai follows it. */
export interface Playing {
  readonly key: string
  readonly title: string
  readonly device: string
  readonly paused: boolean
  /** Milliseconds left and played, when Jellyfin knows the runtime. */
  readonly remainingMs: number | null
  readonly positionMs: number
  readonly runtimeMs: number | null
}

/** Remote control commands Quai sends to a Jellyfin session. */
export type PlaybackCommand = "PlayPause" | "Stop"

const pad = (value: number) => value.toString().padStart(2, "0")

export const playingFrom = (sessions: typeof Sessions.Type): ReadonlyArray<Playing> =>
  sessions.flatMap((session) => {
    const item = session.NowPlayingItem
    if (item === undefined) return []
    const episode =
      item.SeriesName !== undefined && item.ParentIndexNumber !== undefined && item.IndexNumber !== undefined
        ? `${item.SeriesName} · S${pad(item.ParentIndexNumber)}E${pad(item.IndexNumber)}`
        : null
    const runtime = item.RunTimeTicks
    const position = session.PlayState?.PositionTicks ?? 0
    return [{
      key: `playback:${session.Id}:${item.Id}`,
      title: episode ?? item.Name,
      device: session.DeviceName ?? "Jellyfin",
      paused: session.PlayState?.IsPaused === true,
      // Jellyfin ticks are 100 ns.
      remainingMs: runtime === undefined ? null : Math.max(0, (runtime - position) / 10_000),
      positionMs: position / 10_000,
      runtimeMs: runtime === undefined ? null : runtime / 10_000
    }]
  })

/**
 * Turns two successive snapshots of Jellyfin's sessions into playback events: new items started,
 * the ones still there moved on, the ones gone stopped.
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
    const subject = { kind: "playback" as const, key: playing.key, title: playing.title, device: playing.device }
    const values = playing.paused
      ? {
        paused: true,
        detail: playing.device,
        ...(playing.runtimeMs === null || playing.runtimeMs === 0
          ? {}
          : { progress: playing.positionMs / playing.runtimeMs })
      }
      : {
        paused: false,
        detail: playing.device,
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
        subject: { kind: "playback", key, title: previous.title, device: previous.device }
      })
    }
  }
  return events
}

/** The Jellyfin session a playback subject belongs to (`playback:<session>:<item>`). */
export const sessionOf = (subjectKey: string): string | null => {
  const [kind, session] = subjectKey.split(":")
  return kind === "playback" && session !== undefined && session !== "" ? session : null
}

/** Jellyfin's provider id keys are capitalized ("Tmdb", "Tvdb"), but be lenient: under any spelling of the provider. */
const hasProviderId = (item: typeof Item.Type, provider: string, id: string) =>
  Object.entries(item.ProviderIds ?? {}).some(([name, known]) => name.toLowerCase() === provider && known === id)

/**
 * The item of this title among Jellyfin's, by any id both know: TMDB or IMDb for a movie, TVDB,
 * TMDB or IMDb for a series. Never its name.
 */
export const matchItem = (result: typeof ItemsResult.Type, lookup: MediaLookup): string | null => {
  const ids = lookupIds(lookup)
  return result.Items.find((item) => ids.some(([provider, id]) => hasProviderId(item, provider, id)))?.Id ?? null
}

/** Whether every episode of the lookup has a file (Jellyfin also lists missing ones, as virtual). */
export const hasEpisodes = (
  result: typeof EpisodesResult.Type,
  lookup: Extract<MediaLookup, { readonly _tag: "Episodes" }>
) => {
  const present = new Set(
    result.Items.filter((episode) => episode.LocationType !== "Virtual").map((episode) =>
      `${episode.ParentIndexNumber}:${episode.IndexNumber}`
    )
  )
  return lookup.episodes.every((episode) => present.has(`${episode.season}:${episode.episode}`))
}

export const watchIds = {
  sessions: "jellyfin:sessions",
  users: "jellyfin:users",
  find: (subjectKey: string) => `jellyfin:find:${subjectKey}`,
  episodes: (subjectKey: string) => `jellyfin:episodes:${subjectKey}`
}

/** Running activities waiting for "Available in Jellyfin", with a lookup to search it by. */
const awaitingAvailability = (context: WatchContext): ReadonlyArray<Activity> =>
  runningWhere(context, (activity, flow) => {
    const target = flow.steps.findIndex((step) => step.on === "media.available")
    return activity.lookup !== null && target > activity.stepIndex
  })

/**
 * The titles Jellyfin got last, newest first, with their ids: a title just imported is among them.
 * Matched on its TMDB or TVDB id, never its name (Sonarr's "Our House (2022)" is Jellyfin's "Our
 * House", and a library in another language names it otherwise). Jellyfin can't filter on an id's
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

/** The sessions seen in the last two minutes: what plays, for the playback flow and the Services tile. */
export const sessionsRead: Read<typeof Sessions.Type> = {
  service: "jellyfin",
  path: query("/Sessions", { ActiveWithinSeconds: "120" }),
  schema: Sessions
}

/**
 * Jellyfin doesn't push to Quai: Quai Home reads, every 15 s, whether imported titles are available
 * (while some activity awaits it) and what plays (while a playback flow is on). A series is found
 * in two reads: the series among the latest by its TVDB id, then its episodes. Its remote control runs the playback
 * buttons, as one-off calls through Quai Home.
 */
export const jellyfin = Effect.gen(function*() {
  const reads = yield* HomeReads
  // What played at the last snapshot, to tell started, moved and stopped apart.
  let playing = new Map<string, Playing>()
  // Series found, by subject: their episodes are read next.
  const series = new Map<string, string>()
  // Whose library is listed, once Jellyfin's users are read.
  let userId: string | null = null

  const command = (name: PlaybackCommand): ActionHandler => (activity) => {
    const session = sessionOf(activity.subjectKey)
    if (session === null) return Effect.fail(new InvalidAction({ message: "Not a playback." }))
    return actionCall(reads, "Jellyfin", {
      service: "jellyfin",
      method: "POST",
      path: `/Sessions/${encodeURIComponent(session)}/Playing/${name}`
    })
  }

  const actions: Partial<Record<ActionType, ActionHandler>> = {
    "playback.playPause": command("PlayPause"),
    "playback.stop": command("Stop")
  }

  const available = (activity: Activity): ReadonlyArray<FlowEvent> => [{
    type: "media.available",
    subject: {
      kind: "media",
      key: activity.subjectKey,
      title: activity.title,
      mediaType: activity.lookup!._tag === "Movie" ? "movie" : "series"
    }
  }]

  /** The sessions now: what started, moved or stopped since the last read. */
  const readSessions = (body: string) =>
    Effect.gen(function*() {
      const sessions = readJson(Sessions, body)
      if (Option.isNone(sessions)) {
        return yield* Effect.as(Effect.logWarning("Jellyfin: could not read the sessions"), [])
      }
      const now = playingFrom(sessions.value)
      const events = playbackEvents(playing, now, yield* Clock.currentTimeMillis)
      playing = new Map(now.map((entry) => [entry.key, entry]))
      return events
    })

  /** The user the library is listed as. */
  const readUsers = (body: string) =>
    Effect.gen(function*() {
      const users = readJson(Users, body)
      if (Option.isNone(users)) return yield* Effect.as(Effect.logWarning("Jellyfin: could not read the users"), [])
      userId = libraryUser(users.value)
      if (userId === null) yield* Effect.logWarning("Jellyfin: no enabled user to list the library as")
      return []
    })

  /** A title an activity awaits: available once Jellyfin lists it (a series, then its episodes). */
  const readAvailability = (watchId: string, body: string, context: WatchContext) =>
    Effect.gen(function*() {
      const activity = awaitingAvailability(context).find((candidate) =>
        watchId === watchIds.find(candidate.subjectKey) || watchId === watchIds.episodes(candidate.subjectKey)
      )
      if (activity === undefined) return []
      const lookup = activity.lookup!
      if (watchId === watchIds.episodes(activity.subjectKey)) {
        const episodes = readJson(EpisodesResult, body)
        return lookup._tag === "Episodes" && Option.isSome(episodes) && hasEpisodes(episodes.value, lookup)
          ? available(activity)
          : []
      }
      const items = readJson(ItemsResult, body)
      if (Option.isNone(items)) return yield* Effect.as(Effect.logWarning("Jellyfin: could not read the search"), [])
      const id = matchItem(items.value, lookup)
      if (id === null) return []
      if (lookup._tag === "Movie") return available(activity)
      // The series is there: its episodes are watched next (the Hub syncs after each read).
      series.set(activity.subjectKey, id)
      return []
    })

  const integration: Integration = {
    service: "jellyfin",
    watcher: {
      watches: (context) => {
        const awaiting = awaitingAvailability(context)
        const keys = new Set(awaiting.map((activity) => activity.subjectKey))
        for (const key of series.keys()) if (!keys.has(key)) series.delete(key)
        const seen = new Set<string>()
        // The users, to list the library as one of them (`libraryUser`). Until they're read (or
        // with a Quai Home too old to read them), the library is listed without a user.
        const users = awaiting.length === 0
          ? []
          : [{ id: watchIds.users, service: "jellyfin" as const, path: "/Users", everySeconds: 3600 }]
        const user = userId
        const watches = [
          ...users,
          ...awaiting.flatMap((activity) => {
            if (seen.has(activity.subjectKey)) return []
            seen.add(activity.subjectKey)
            const lookup = activity.lookup!
            const found = series.get(activity.subjectKey)
            if (lookup._tag === "Episodes" && found !== undefined) {
              return [{
                id: watchIds.episodes(activity.subjectKey),
                service: "jellyfin" as const,
                path: query("/Items", {
                  ...(user === null ? {} : { userId: user }),
                  ParentId: found,
                  IncludeItemTypes: "Episode",
                  Recursive: "true",
                  Fields: "LocationType"
                }),
                everySeconds: 15
              }]
            }
            return [{
              id: watchIds.find(activity.subjectKey),
              service: "jellyfin" as const,
              path: query("/Items", latestItemsParams(lookup, user)),
              everySeconds: 15
            }]
          })
        ]
        if (anyEnabledFlow(context, "playback")) {
          watches.push({
            id: watchIds.sessions,
            service: "jellyfin",
            path: sessionsRead.path,
            everySeconds: 15
          })
        } else {
          playing = new Map()
        }
        return watches
      },
      read: ({ watch, status, body }, context) => {
        if (status !== 200) return Effect.as(Effect.logWarning(`Jellyfin answered HTTP ${status}`), [])
        if (watch.id === watchIds.sessions) return readSessions(body)
        if (watch.id === watchIds.users) return readUsers(body)
        return readAvailability(watch.id, body, context)
      }
    },
    actions
  }
  return integration
})
