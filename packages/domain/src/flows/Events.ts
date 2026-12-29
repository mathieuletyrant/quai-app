import type { ActionType, EventType, JournalMetadatum, PlaybackAction, PlayedTitle, TitleKind } from "@quai/api"

/**
 * How to find a title in the media server: set by the service that imported it, read by the one
 * that says it's ready. Travels with the activity. It carries every id the service knows: the
 * media server may know the title by any one of them (Jellyfin has no TVDB id without its plugin).
 */
export type MediaLookup =
  | { readonly _tag: "Movie"; readonly tmdbId: number; readonly imdbId?: string; readonly title: string }
  | {
    readonly _tag: "Episodes"
    readonly tvdbId: number
    readonly tmdbId?: number
    readonly imdbId?: string
    readonly title: string
    readonly episodes: ReadonlyArray<{ readonly season: number; readonly episode: number }>
  }

/** The ids a lookup carries, by provider as media servers name them, lower-cased. */
export const lookupIds = (lookup: MediaLookup): ReadonlyArray<readonly [provider: string, id: string]> => {
  const ids: Array<readonly [string, string]> = lookup._tag === "Movie"
    ? [["tmdb", String(lookup.tmdbId)]]
    : [
      ["tvdb", String(lookup.tvdbId)],
      ...(lookup.tmdbId === undefined ? [] : [["tmdb", String(lookup.tmdbId)] as const])
    ]
  if (lookup.imdbId !== undefined) ids.push(["imdb", lookup.imdbId])
  return ids
}

/** An id a service sent: 0 and "" mean it has none. */
export const knownId = <A extends number | string>(id: A | undefined | null): A | undefined =>
  id === undefined || id === null || id === 0 || id === "" ? undefined : id

const episodeKey = (episode: { readonly season: number; readonly episode: number }) =>
  `${episode.season}:${episode.episode}`

/**
 * What an activity follows after a new event about its subject. A season pack's imports arrive one
 * webhook per episode: the episodes add up, never narrow to the last one imported. Any other
 * lookup replaces the current one.
 */
export const widenLookup = (current: MediaLookup | null, incoming: MediaLookup | null): MediaLookup | null => {
  if (incoming === null) return current
  if (current?._tag !== "Episodes" || incoming._tag !== "Episodes" || current.tvdbId !== incoming.tvdbId) {
    return incoming
  }
  const known = new Set(current.episodes.map(episodeKey))
  const added = incoming.episodes.filter((episode) => !known.has(episodeKey(episode)))
  const tmdbId = current.tmdbId ?? incoming.tmdbId
  const imdbId = current.imdbId ?? incoming.imdbId
  const ids = { ...(tmdbId === undefined ? {} : { tmdbId }), ...(imdbId === undefined ? {} : { imdbId }) }
  return added.length === 0 && tmdbId === current.tmdbId && imdbId === current.imdbId
    ? current
    : { ...current, ...ids, episodes: [...current.episodes, ...added] }
}

/** The event is about part of what the activity follows (one episode of the pack): its title would narrow it. */
export const narrowsLookup = (current: MediaLookup | null, incoming: MediaLookup | null): boolean => {
  if (current?._tag !== "Episodes" || incoming?._tag !== "Episodes" || current.tvdbId !== incoming.tvdbId) return false
  const known = new Set(current.episodes.map(episodeKey))
  return incoming.episodes.length < current.episodes.length &&
    incoming.episodes.every((episode) => known.has(episodeKey(episode)))
}

/** Whether a playback's player takes a button: any, when its media server doesn't say which. */
export const takesButton = (controls: ReadonlyArray<PlaybackAction> | undefined, action: ActionType) =>
  controls === undefined || controls.some((taken) => taken === action)

/**
 * What one activity follows. `key` is unique per subject: `movie:tmdb:1`, `playback:<session>:<item>`
 * (Plex's: `playback:plex:<session>:<item>`, Silo's: `playback:silo:<session>:<item>`), `request:12`.
 */
export type Subject =
  | {
    readonly kind: "media"
    readonly key: string
    readonly title: string
    readonly mediaType: TitleKind
    readonly lookup?: MediaLookup
  }
  | {
    readonly kind: "playback"
    readonly key: string
    readonly title: string
    /** The player (GLOSSARY) it plays on. */
    readonly player: string
    /** The viewer (GLOSSARY), when the server names one. */
    readonly viewer?: string
    /** The title it is of, once the server said by which ids. */
    readonly of?: PlayedTitle
    readonly runtimeMs?: number
    /** The buttons its player takes; absent when its server doesn't say: all of them. */
    readonly controls?: ReadonlyArray<PlaybackAction>
  }
  | {
    readonly kind: "request"
    readonly key: string
    readonly title: string
    readonly mediaType: TitleKind
    readonly requester: string
  }

/** Live values an event can carry. Times are epoch milliseconds. */
export interface Values {
  readonly progress?: number
  readonly bytesPerSecond?: number
  readonly remainingSeconds?: number
  readonly endsAt?: number
  /** With `endsAt`: when the timeline began, so the iPhone can animate the bar itself. */
  readonly startsAt?: number
  readonly paused?: boolean
  readonly since?: number
  readonly detail?: string
}

/**
 * A normalized event from the stack. Step events carry a subject;
 * `download.progress` is routed by torrent id instead.
 */
export interface FlowEvent {
  readonly type: EventType
  readonly subject?: Subject
  readonly downloadId?: string
  /** What the journal's line leaves out, as the service said it: a grab's indexer, release, quality. */
  readonly metadata?: ReadonlyArray<JournalMetadatum>
  readonly values?: Values
}

export const movieKey = (tmdbId: number) => `movie:tmdb:${tmdbId}`
export const seriesKey = (tvdbId: number) => `series:tvdb:${tvdbId}`
/** The title a media subject is about: a series' activities are one per torrent (`series:tvdb:1:dl:<hash>`). */
export const titleKeyOf = (subjectKey: string) => subjectKey.split(":dl:")[0]!
export const requestKey = (requestId: number) => `request:${requestId}`
