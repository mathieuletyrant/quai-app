import { type GrabRelease, type HomeOffline, type Release, type Releases, say } from "@quai/api"
import { Clock, Effect, Option } from "effect"
import { createHash } from "node:crypto"
import type { HomeReads } from "../home/HomeReads.ts"
import {
  isStillDownloading,
  type QueueRecord,
  type ReleaseRecord,
  ReleaseRecords,
  toReleases
} from "../integrations/arr.ts"
import { readJson } from "../integrations/Integration.ts"
import { libraryServiceOf } from "../integrations/libraryServices.ts"
import { serviceName } from "../library/TitleReads.ts"

/**
 * An interactive search (GLOSSARY): the releases the indexers have for what a title misses, or
 * to replace the file it has, and grabbing the one picked. The To fix list and a title's page both
 * run it here, each with its own way to say what is wanted and what went wrong.
 */

/** What is searched for: a movie, or episodes of one season. */
export type Wanted =
  | { readonly kind: "movie"; readonly movieId: number }
  | {
    readonly kind: "series"
    readonly seriesId: number
    readonly seasonNumber: number
    readonly episodeIds: ReadonlyArray<number>
    /** Every episode a release may bring, when it is more than those searched for: the season's missing ones. */
    readonly missingIds?: ReadonlyArray<number>
    /** The episodes of the file it replaces: one a release doesn't bring would be left without its file. */
    readonly replacedIds?: ReadonlyArray<number>
  }

/** How long Radarr and Sonarr keep what a search found: past it, they grab none of it. */
const foundKeptMs = 30 * 60_000

/** How many are kept, the last found: a dozen large searches. */
const foundKept = 5_000

/**
 * The releases found lately. A release's own `guid` is often its download address, with the account's key on the
 * tracker in it: it stays on Quai Home, and the app gets an id that is good for 30 minutes, or until Quai Home restarts.
 */
export class FoundReleases {
  private readonly found = new Map<string, { readonly guid: string; readonly foundAtMs: number }>()

  /** The same release always gets the same id. */
  forApp(releases: ReadonlyArray<Release>, nowMs: number): ReadonlyArray<Release> {
    const named = releases.map((release) => {
      const id = createHash("sha256").update(release.guid).digest("hex")
      // Taken out first: the map's order is then when each was last found.
      this.found.delete(id)
      this.found.set(id, { guid: release.guid, foundAtMs: nowMs })
      return { ...release, guid: id }
    })
    for (const [id, { foundAtMs }] of this.found) {
      if (this.found.size <= foundKept && nowMs - foundAtMs < foundKeptMs) break
      this.found.delete(id)
    }
    return named
  }

  /** What Radarr or Sonarr calls the release the app picked; none when it was found too long ago, or before Quai Home restarted. */
  guidOf(id: string, nowMs: number): string | undefined {
    const release = this.found.get(id)
    return release === undefined || nowMs - release.foundAtMs >= foundKeptMs ? undefined : release.guid
  }
}

/** How the searcher reaches the home, what it found lately, and how it says what went wrong. */
interface Searcher<E> {
  readonly reads: HomeReads["Service"]
  readonly found: FoundReleases
  readonly failed: (message: string) => E
}

/** It asks every indexer: it may take this long, much longer than a read. */
const searchTimeoutMs = 55_000

/** What a search names to its library service: the movie, the one episode, or the season. */
const searched = (wanted: Wanted) =>
  wanted.kind === "movie"
    ? `movieId=${wanted.movieId}`
    : wanted.episodeIds.length === 1
    ? `episodeId=${wanted.episodeIds[0]}`
    : `seriesId=${wanted.seriesId}&seasonNumber=${wanted.seasonNumber}`

/** Whether a download is for what is searched for, or for another episode of the file it replaces. */
const isFor = (wanted: Wanted, { episodeId, movieId }: QueueRecord) =>
  wanted.kind === "movie"
    ? movieId === wanted.movieId
    : typeof episodeId === "number" && [...wanted.episodeIds, ...wanted.replacedIds ?? []].includes(episodeId)

/**
 * Which releases to offer, so that grabbing never replaces a file but the one asked for: for episodes, only
 * those bringing one searched for, every episode of the file replaced, and nothing else but missing ones.
 * `packsLeftOut` counts those that bring more; a release of other episodes, that Sonarr matched to none, or
 * of only a part of the file replaced, is neither.
 */
export const offered = (
  wanted: Wanted,
  records: ReadonlyArray<ReleaseRecord>
): { readonly items: ReadonlyArray<ReleaseRecord>; readonly packsLeftOut: number } => {
  if (wanted.kind === "movie") return { items: records, packsLeftOut: 0 }
  const searched = new Set(wanted.episodeIds)
  const replaced = wanted.replacedIds ?? []
  const allowed = new Set([...wanted.episodeIds, ...wanted.missingIds ?? [], ...replaced])
  const brings = (record: ReleaseRecord) => (record.mappedEpisodeInfo ?? []).map((info) => info.id)
  const bringing = records.filter((record) => {
    const ids = brings(record)
    return ids.some((id) => id !== undefined && searched.has(id)) && replaced.every((id) => ids.includes(id))
  })
  const items = bringing.filter((record) => brings(record).every((id) => id !== undefined && allowed.has(id)))
  return { items, packsLeftOut: bringing.length - items.length }
}

/** The releases the indexers have now, accepted ones first, then as Radarr or Sonarr ranks them. */
export const searchReleases = <E>(
  { failed, found, reads }: Searcher<E>,
  wanted: Wanted
): Effect.Effect<Releases, HomeOffline | E> =>
  Effect.gen(function*() {
    const library = libraryServiceOf(wanted.kind)
    const [body, queue] = yield* Effect.all([
      reads.write(library.releasesCall(searched(wanted)), failed, { timeoutMs: searchTimeoutMs }),
      // What a grab would double.
      reads.read(library.queueRowsRead)
    ], { concurrency: "unbounded" })
    const records = readJson(ReleaseRecords, body)
    if (Option.isNone(records)) {
      return yield* Effect.fail(failed(say("interactiveSearch.unreadable", { service: serviceName[library.service] })))
    }
    const { items, packsLeftOut } = offered(wanted, records.value)
    return {
      items: found.forApp(toReleases(items), yield* Clock.currentTimeMillis),
      packsLeftOut,
      ...(Option.isSome(queue)
        ? { downloading: queue.value.records.some((record) => isFor(wanted, record) && isStillDownloading(record)) }
        : {})
    }
  })

/** Grabs the release picked: Radarr or Sonarr sends it to the download client. */
export const grabRelease = <E>(
  { failed, found, reads }: Searcher<E>,
  wanted: Wanted,
  release: GrabRelease
): Effect.Effect<void, HomeOffline | E> =>
  Effect.gen(function*() {
    const guid = found.guidOf(release.guid, yield* Clock.currentTimeMillis)
    if (guid === undefined) return yield* Effect.fail(failed(say("interactiveSearch.noLongerKnown")))
    yield* reads.write(libraryServiceOf(wanted.kind).grab({ guid, indexerId: release.indexerId }), failed)
  })
