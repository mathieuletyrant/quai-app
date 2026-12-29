import type { PlayedTitle, TitleKind } from "@quai/api"
import { Effect, Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import type { MediaServer, Playing, PlayingOf } from "./mediaServer.ts"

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

/** The titles of what plays on a media server, each asked of it once while it plays. */
export const makePlayedTitles = (server: MediaServer, reads: HomeReads["Service"]) => {
  // By the server's ids of them: null for one it knows by no id of the library's.
  const played = new Map<string, PlayedTitle | null>()
  return {
    /**
     * Finds the titles of what plays: from its session when it names them, else asked of the
     * server. One it didn't answer for is asked again at the next reading. `listedAs` as for its library.
     */
    find: (now: ReadonlyArray<Playing>, listedAs: string | null) =>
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
      }),
    /** The title a playback is of, once found. */
    of: (playing: Playing): PlayedTitle | undefined =>
      playing.of === undefined ? undefined : played.get(playing.of.id) ?? undefined,
    clear: () => played.clear()
  }
}
