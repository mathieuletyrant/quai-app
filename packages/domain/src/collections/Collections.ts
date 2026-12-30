import type { HomeOffline, IncompleteCollection, IncompleteCollections } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { dayOf } from "../home/Day.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { type CollectionMovie, Seerr, type SeerrMovieCollection, versionRead } from "../integrations/seerr.ts"
import { Requests } from "../requests/Requests.ts"

/** How long the list serves once worked out, unless a movie is added, deleted or requested before. */
export const collectionsKeptMs = 3600_000
/** How long it serves when Radarr or Seerr didn't answer: not the hour, or a service restarting would empty the tile for one. */
export const unansweredKeptMs = 60_000
/** How long what Seerr said of one collection serves: a movie joins one a few times a year. */
export const collectionKeptMs = 24 * 3600_000
/** How long a collection Seerr couldn't read isn't asked again. */
export const unreadKeptMs = 3600_000
/** How many collections in a row Seerr fails to read before it is asked no more: TMDB is out of its reach. */
const failuresInARow = 8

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

/** Quai's place for a title: by its library and the requests waiting, else as Seerr said. */
type Place = (title: CollectionMovie["title"]) => CollectionMovie["title"]

/**
 * Whether a movie isn't free to request by what Seerr said alone: neither the library nor the requests
 * waiting know it. True of one only a media server has; outdated once it was deleted, or its request declined.
 */
const bySeerrAlone = (place: Place) => ({ title }: CollectionMovie): boolean =>
  title.state !== "requestable" && place({ ...title, state: "requestable" }).state === "requestable"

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
  /** A movie was just requested: only Seerr knows it until Radarr has it, so its collection is read again. */
  readonly requested: (tmdbId: number) => Effect.Effect<void>
}>()("quai/Collections") {
  static readonly layer = Layer.effect(
    Collections,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const time = yield* HomeTime
      const seerr = yield* Seerr
      const requests = yield* Requests

      const scope = yield* Effect.scope

      /** What Seerr last said of each collection (`"unknown"`: TMDB doesn't have it), when, and how much Quai had changed. */
      const kept = new Map<
        number,
        { readonly read: SeerrMovieCollection | "unknown"; readonly at: number; readonly changed: number }
      >()
      /** The collections Seerr couldn't read, and when. */
      const unread = new Map<number, number>()
      /** The movies that weren't free to request when the list was last worked out, or were requested since. */
      let taken = new Set<number>()
      /** How many movies `requested` was told of. */
      let requestedSoFar = 0
      const changedSoFar = Effect.map(reads.writtenSoFar(["radarr", "seerr"]), (written) => written + requestedSoFar)

      /**
       * Reads these collections; `true` when Seerr didn't answer, and was asked no more. Seerr fails for one
       * TMDB no longer has as when it can't reach TMDB: while it says its version, only that collection is left out.
       */
      const readAll = (ids: ReadonlyArray<number>, at: number) =>
        Effect.gen(function*() {
          const changed = yield* changedSoFar
          const failed: Array<number> = []
          let inARow = 0
          let silent = false
          yield* Effect.forEach(ids, (id) =>
            Effect.gen(function*() {
              if (silent) return
              const read = yield* seerr.collection(id)
              if (Option.isSome(read)) {
                inARow = 0
                kept.set(id, { read: read.value, at, changed })
                unread.delete(id)
                return
              }
              failed.push(id)
              inARow += 1
              if (inARow >= failuresInARow || Option.isNone(yield* reads.read(versionRead))) silent = true
            }), { concurrency: 4, discard: true })
          if (!silent) { for (const id of failed) unread.set(id, at) }
          return silent
        })

      let refreshing = false
      /** Reads again those kept over a day, without the reader waiting: what was kept serves until then. */
      const refresh = (ids: ReadonlyArray<number>, at: number) =>
        Effect.suspend(() => {
          if (refreshing || ids.length === 0) return Effect.void
          refreshing = true
          return readAll(ids, at).pipe(
            Effect.ignore,
            Effect.ensuring(Effect.sync(() => (refreshing = false))),
            Effect.forkIn(scope),
            Effect.asVoid
          )
        })

      /**
       * What Seerr says of these collections, `silent` when some is missing or outdated for want of an answer. One never
       * read is waited for, and one a movie of which may no longer stand where Seerr said, after a change or on a pull.
       */
      const known = (ids: ReadonlyArray<number>, place: Place, pull: boolean, now: number) =>
        Effect.gen(function*() {
          const listed = new Set(ids)
          for (const id of [...kept.keys(), ...unread.keys()].filter((id) => !listed.has(id))) {
            kept.delete(id)
            unread.delete(id)
          }
          const changed = yield* changedSoFar
          // Its request was approved or declined, or it was deleted: Seerr says which.
          const isFreeAgain = ({ title }: CollectionMovie) =>
            taken.has(title.tmdbId) && place(title).state === "requestable"
          const isOutdated = (id: number) => {
            const last = kept.get(id)
            if (last === undefined) return true
            return last.read !== "unknown" && (pull || last.changed !== changed) &&
              last.read.movies.some((movie) => bySeerrAlone(place)(movie) || isFreeAgain(movie))
          }
          const asked = ids.filter((id) => now - (unread.get(id) ?? Number.NEGATIVE_INFINITY) >= unreadKeptMs)
          const silent = yield* readAll(asked.filter(isOutdated), now)
          if (!silent) yield* refresh(asked.filter((id) => now - (kept.get(id)?.at ?? now) >= collectionKeptMs), now)
          return {
            silent,
            collections: ids.flatMap((id) => {
              const read = kept.get(id)?.read
              return read === undefined || read === "unknown" ? [] : [{ id, read }]
            })
          }
        })

      const workedOut = yield* workedOutList<IncompleteCollections, HomeOffline, never>({
        name: "collections",
        everyMs: ({ status }) => status === "unavailable" ? unansweredKeptMs : collectionsKeptMs,
        changed: changedSoFar,
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            const services = yield* reads.services
            if (!services.includes("seerr") || !services.includes("radarr")) {
              return { items: [], status: "notConfigured" as const }
            }
            const library = yield* reads.read(radarrMoviesRead)
            if (Option.isNone(library)) return { items: before?.value.items ?? [], status: "unavailable" as const }
            const ids = [...new Set(library.value.map((movie) => movie.collection?.tmdbId ?? 0))].filter((id) => id > 0)
            const [place, zone] = yield* Effect.all([requests.placing("movie"), time.zone], {
              concurrency: "unbounded"
            })
            const { collections, silent } = yield* known(ids, place, why === "pull", startedAt)
            const today = dayOf(startedAt, zone)
            const newSince = dayOf(startedAt - newDays * dayMs, zone)
            const placed = collections.map(({ id, read }) => ({
              id,
              read: { ...read, movies: read.movies.map((movie) => ({ ...movie, title: place(movie.title) })) }
            }))
            // Seerr silent: those it was to be asked about still are.
            taken = new Set([
              ...(silent ? taken : []),
              ...placed.flatMap(({ read }) =>
                read.movies.flatMap(({ title }) => title.state === "requestable" ? [] : [title.tmdbId])
              )
            ])
            const items = placed.flatMap(({ id, read }) => incompleteCollection(id, read, today, newSince) ?? [])
              .toSorted(latestOutFirst(today)).map(({ item }) => item)
            return { items, status: silent ? "unavailable" as const : "ok" as const }
          })
      })

      return {
        incomplete: (asked) => Effect.map(workedOut.latest(asked), ({ value }) => value),
        requested: (tmdbId) =>
          Effect.sync(() => {
            requestedSoFar += 1
            taken.add(tmdbId)
          })
      }
    })
  )
}
