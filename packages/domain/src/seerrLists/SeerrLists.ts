import type { HomeOffline, SeerrList, SeerrListPage, SeerrLists as Lists } from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { dayOf } from "../home/Day.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { searchResults, type SeerrResult } from "../integrations/seerr.ts"
import {
  hasMore,
  lastPage,
  type ListedRow,
  listedRows,
  placed,
  SeerrListTitles,
  slidersRead
} from "../integrations/seerrLists.ts"
import { heldInLibrary } from "../library/Held.ts"
import { Requests } from "../requests/Requests.ts"

/**
 * How long what Seerr answered of a list serves: TMDB's lists move by the day, and a Home or a
 * Search tab opened again reads nothing. Past it Seerr is read again; silent, what was last read stays.
 */
export const seerrListKeptMs = 3600_000

/** A page of a list as Seerr gave it, before the library and the requests place its titles. */
interface ReadPage {
  readonly titles: ReadonlyArray<SeerrResult>
  readonly more: boolean
}

/** What was last read at a path, and when (epoch milliseconds). */
interface Kept<A> {
  readonly value: A
  readonly at: number
}

/** How many answers are kept: every list's five pages for a Seerr with many rows, no more. */
const keptLimit = 500

/**
 * The Seerr lists (GLOSSARY) for the app (`/api/seerr-lists`): the rows enabled in Seerr and their
 * titles, read when an iPhone asks and kept an hour. Not a worked-out list: nothing is notified,
 * so nothing is read while nobody looks. Where a title stands is Quai's to say, when it is served:
 * from the library and the requests waiting, never from what was kept.
 */
export class SeerrLists extends Context.Service<SeerrLists, {
  /** `pull`: Seerr read anew. */
  readonly list: (asked?: { readonly pull?: boolean }) => Effect.Effect<Lists, HomeOffline>
  /** A list's page after the first (2 to 5); NotFound for another page, a list Seerr no longer has, or no Seerr. */
  readonly page: (id: string, page: string) => Effect.Effect<SeerrListPage, HomeOffline | HttpApiError.NotFound>
}>()("quai/SeerrLists") {
  static readonly layer = Layer.effect(
    SeerrLists,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const time = yield* HomeTime
      const requests = yield* Requests

      const reaches = Effect.map(reads.services, (services) => services.includes("seerr"))

      const kept = new Map<string, Kept<unknown>>()
      /**
       * What Seerr answers at `key`, read again once the hour is over or on a pull; silent, what
       * it last answered there, however old. `answered`: whether Seerr did, now or within the hour.
       */
      const hourly = <A>(key: string, read: Read<A>, pull: boolean) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const before = kept.get(key) as Kept<A> | undefined
          if (!pull && before !== undefined && now - before.at < seerrListKeptMs) {
            return { value: Option.some(before.value), answered: true }
          }
          const answer = yield* reads.read(read)
          if (Option.isNone(answer)) {
            return { value: Option.map(Option.fromNullishOr(before), (last) => last.value), answered: false }
          }
          if (kept.size >= keptLimit) {
            kept.clear()
          }
          kept.set(key, { value: answer.value, at: now })
          return { value: answer, answered: true }
        })

      /** Seerr's rows that are lists, today's date dating what is to come. */
      const rows = (pull: boolean) =>
        Effect.gen(function*() {
          const today = dayOf(yield* Clock.currentTimeMillis, yield* time.zone)
          const { answered, value } = yield* hourly("rows", slidersRead, pull)
          return { rows: Option.map(value, (sliders) => listedRows(sliders, today)), answered }
        })

      /** A page of a row; the titles are tolerated: TMDB failing a list says nothing of Seerr's health. */
      const pageOf = (row: ListedRow, page: number, pull: boolean) =>
        Effect.map(
          hourly(`${row.id}:${page}`, {
            service: "seerr",
            path: row.path(page),
            schema: SeerrListTitles,
            tolerated: true
          }, pull),
          ({ answered, value }) => ({
            answered,
            page: Option.map(value, (titles): ReadPage => ({
              titles: searchResults(titles),
              more: hasMore(titles, page)
            }))
          })
        )

      /** Places a page's titles: the library's and the requests waiting, as they are now. */
      const placing = Effect.gen(function*() {
        const [{ held }, waiting] = yield* Effect.all([heldInLibrary(reads), requests.list()], {
          concurrency: "unbounded"
        })
        const asked = new Set(waiting.items.map((request) => `${request.kind}:${request.tmdbId}`))
        return (page: ReadPage) => ({ titles: page.titles.map((title) => placed(title, held, asked)), more: page.more })
      })

      return {
        list: (asked) =>
          Effect.gen(function*(): Effect.fn.Return<Lists, HomeOffline> {
            if (!(yield* reaches)) return { items: [], status: "notConfigured" }
            const pull = asked?.pull === true
            // A pull reads Seerr itself: not the answer a screen was served a moment ago.
            if (pull) yield* reads.forget("seerr")
            const listed = yield* rows(pull)
            if (Option.isNone(listed.rows)) return { items: [], status: "unavailable" }
            const [place, pages] = yield* Effect.all([
              placing,
              Effect.forEach(listed.rows.value, (row) => pageOf(row, 1, pull), { concurrency: 4 })
            ], { concurrency: "unbounded" })
            const items = listed.rows.value.flatMap((row, index): ReadonlyArray<SeerrList> =>
              Option.match(pages[index]!.page, {
                // Never read: left out, the others are lists all the same.
                onNone: () => [],
                onSome: (page) => [{ id: row.id, name: row.name, ...place(page) }]
              })
            )
            // Seerr itself silent, or every list it was asked: what is shown is what was last read.
            const silent = !listed.answered || (pages.length > 0 && pages.every((page) => !page.answered))
            return { items, status: silent ? "unavailable" : "ok" }
          }),

        page: (id, raw) =>
          Effect.gen(function*() {
            const page = Number(raw)
            if (!/^\d+$/.test(raw) || page < 2 || page > lastPage || !(yield* reaches)) {
              return yield* Effect.fail(new HttpApiError.NotFound())
            }
            const row = Option.getOrUndefined((yield* rows(false)).rows)?.find((listed) => listed.id === id)
            if (row === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
            const read = (yield* pageOf(row, page, false)).page
            // Seerr silent on a page never read: the list ends where it is.
            if (Option.isNone(read)) return { titles: [], more: false }
            return (yield* placing)(read.value)
          })
      }
    })
  )
}
