import type { HomeOffline, IncompleteCollection, IncompleteCollections } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { dayOf } from "../home/Day.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { type CollectionMovie, Seerr, type SeerrMovieCollection } from "../integrations/seerr.ts"
import { Requests } from "../requests/Requests.ts"

/** How long the list serves once worked out, unless a movie is added, deleted or requested before. */
export const collectionsKeptMs = 3600_000
/** How long what Seerr said of one collection serves: a movie joins one a few times a year. */
export const collectionKeptMs = 24 * 3600_000
/** How long after it came out a missing movie is new. */
export const newDays = 30

const dayMs = 24 * 3600_000

/**
 * The missing movie shown for a collection: the last one out, else the next to come out, one with no
 * date last. Never the first of the list: a movie that just came out would go unseen.
 */
export const shownMissing = (
  missing: ReadonlyArray<CollectionMovie>,
  today: string
): CollectionMovie | undefined => {
  const dated = missing.filter(({ releaseDate }) => releaseDate !== undefined)
    .toSorted((left, right) => left.releaseDate!.localeCompare(right.releaseDate!))
  return dated.findLast((movie) => movie.releaseDate! <= today) ?? dated[0] ?? missing[0]
}

/** A collection with a movie free to request, as the list has it, and that movie's release date to sort it by. */
interface Sortable {
  readonly item: IncompleteCollection
  readonly releaseDate: string | undefined
}

/** None when nothing of it is left to request: every movie is in the library, or requested. */
export const incompleteCollection = (
  id: number,
  collection: SeerrMovieCollection,
  today: string,
  newSince: string
): Sortable | undefined => {
  const { movies } = collection
  const missing = shownMissing(movies.filter(({ title }) => title.state === "requestable"), today)
  if (missing === undefined || movies.length < 2) return undefined
  const { releaseDate, title } = missing
  const backdropUrl = missing.backdropUrl ?? collection.backdropUrl
  return {
    releaseDate,
    item: {
      id,
      name: collection.name,
      have: movies.filter((movie) => movie.title.state === "available").length,
      total: movies.length,
      missing: title.title,
      isNew: releaseDate !== undefined && releaseDate <= today && releaseDate > newSince,
      ...(backdropUrl === undefined ? {} : { backdropUrl }),
      ...(title.posterUrl === undefined ? {} : { posterUrl: title.posterUrl })
    }
  }
}

/** The one whose missing movie came out last first; then those not out yet, the next one first; no date last. */
export const latestOutFirst = (today: string) => (left: Sortable, right: Sortable): number => {
  const [first, second] = [left.releaseDate, right.releaseDate]
  if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined)
  const [firstOut, secondOut] = [first <= today, second <= today]
  if (firstOut !== secondOut) return firstOut ? -1 : 1
  return firstOut ? second.localeCompare(first) : first.localeCompare(second)
}

/**
 * The home's collections to complete (GLOSSARY: Collection), for the Collections tile (`/api/collections`):
 * Radarr says which ones the library's movies are part of, Seerr each one's movies. Read when an iPhone
 * asks: nothing is notified, so nothing is read while nobody looks.
 */
export class Collections extends Context.Service<Collections, {
  /** `pull`: the library and the requests read anew; what Seerr said of a collection serves its day. */
  readonly incomplete: (asked?: { readonly pull?: boolean }) => Effect.Effect<IncompleteCollections, HomeOffline>
}>()("quai/Collections") {
  static readonly layer = Layer.effect(
    Collections,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const time = yield* HomeTime
      const seerr = yield* Seerr
      const requests = yield* Requests

      /** What Seerr last said of each collection, and when; `"unknown"` for one TMDB doesn't have. */
      let kept = new Map<number, { readonly read: SeerrMovieCollection | "unknown"; readonly at: number }>()

      /** The collections by id, as Seerr says them. Silent once, it is asked nothing more: the last known serve. */
      const readAll = (ids: ReadonlyArray<number>, now: number) =>
        Effect.gen(function*() {
          let silent = false
          yield* Effect.forEach(ids, (id) =>
            Effect.gen(function*() {
              const before = kept.get(id)
              if (silent || (before !== undefined && now - before.at < collectionKeptMs)) return
              const read = yield* seerr.collection(id)
              if (Option.isNone(read)) silent = true
              else kept.set(id, { read: read.value, at: now })
            }), { concurrency: 4, discard: true })
          // Those no movie of the library is part of any more are forgotten.
          kept = new Map(ids.flatMap((id) => {
            const known = kept.get(id)
            return known === undefined ? [] : [[id, known] as const]
          }))
          return { silent, known: kept }
        })

      const workedOut = yield* workedOutList<IncompleteCollections, HomeOffline, never>({
        name: "collections",
        everyMs: collectionsKeptMs,
        changed: reads.writtenSoFar(["radarr", "seerr"]),
        workOut: (_why, before, startedAt) =>
          Effect.gen(function*() {
            const services = yield* reads.services
            if (!services.includes("seerr") || !services.includes("radarr")) {
              return { items: [], status: "notConfigured" as const }
            }
            const library = yield* reads.read(radarrMoviesRead)
            if (Option.isNone(library)) return { items: before?.value.items ?? [], status: "unavailable" as const }
            const ids = [...new Set(library.value.map((movie) => movie.collection?.tmdbId ?? 0))].filter((id) => id > 0)
            const [{ known, silent }, place, zone] = yield* Effect.all([
              readAll(ids, startedAt),
              requests.placing("movie"),
              time.zone
            ], { concurrency: "unbounded" })
            const today = dayOf(startedAt, zone)
            const newSince = dayOf(startedAt - newDays * dayMs, zone)
            const items = [...known].flatMap(([id, { read }]) => {
              if (read === "unknown") return []
              const movies = read.movies.map((movie) => ({ ...movie, title: place(movie.title) }))
              return incompleteCollection(id, { ...read, movies }, today, newSince) ?? []
            }).toSorted(latestOutFirst(today)).map(({ item }) => item)
            return { items, status: silent ? "unavailable" as const : "ok" as const }
          })
      })

      return { incomplete: (asked) => Effect.map(workedOut.latest(asked), ({ value }) => value) }
    })
  )
}
