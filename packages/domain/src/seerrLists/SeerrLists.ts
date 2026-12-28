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
import { logoTitles, shownLogos } from "../integrations/seerrLogos.ts"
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
  /**
   * A list's page after the first (2 to 5), or a studio's or a network's (1 to 5: none comes with the
   * lists); NotFound for another page, one Seerr no longer has, or no Seerr.
   */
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
       * What Seerr answers to `read`, as `keep` makes it, read again once the hour is over; silent,
       * or not asked (`ask` false: Seerr just failed to answer), what it last answered there, however
       * old. `answered`: whether Seerr did, now or within the hour. Kept by the path asked: a row
       * its admin changed, or what is to come on another day, is another read.
       */
      const hourly = <A, B>(read: Read<A>, keep: (answer: A) => B, ask = true) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const before = kept.get(read.path) as Kept<B> | undefined
          if (before !== undefined && now - before.at < seerrListKeptMs) {
            return { value: Option.some(before.value), answered: true }
          }
          const answer = ask ? yield* reads.read(read) : Option.none<A>()
          if (Option.isNone(answer)) {
            return { value: Option.map(Option.fromNullishOr(before), (last) => last.value), answered: false }
          }
          if (kept.size >= keptLimit) {
            kept.clear()
          }
          const value = keep(answer.value)
          kept.set(read.path, { value, at: now })
          return { value: Option.some(value), answered: true }
        })

      /** A pull: every answer kept is past its hour, so read anew, and still there if Seerr is silent. */
      const expire = Effect.sync(() => {
        for (const [path, answer] of kept) kept.set(path, { value: answer.value, at: 0 })
      })

      /** Seerr's rows, and those that are lists, today's date dating what is to come. */
      const rows = Effect.gen(function*() {
        const today = dayOf(yield* Clock.currentTimeMillis, yield* time.zone)
        const { answered, value } = yield* hourly(slidersRead, (sliders) => sliders)
        return { rows: Option.map(value, (sliders) => ({ sliders, lists: listedRows(sliders, today) })), answered }
      })

      /**
       * A page of a row; the titles are tolerated: TMDB failing a list says nothing of Seerr's health.
       * `ask` false: Seerr didn't list its rows a moment ago, so it is asked nothing more.
       */
      const pageOf = (row: ListedRow, page: number, ask = true) =>
        Effect.map(
          hourly(
            { service: "seerr", path: row.path(page), schema: SeerrListTitles, tolerated: true },
            (titles): ReadPage => ({ titles: searchResults(titles), more: hasMore(titles, page) }),
            ask
          ),
          ({ answered, value }) => ({ answered, page: value })
        )

      /** Places a page's titles: the library's and the requests waiting, as they are now. */
      const placing = Effect.gen(function*() {
        const [{ held }, asked] = yield* Effect.all([heldInLibrary(reads), requests.requested], {
          concurrency: "unbounded"
        })
        return (page: ReadPage) => ({ titles: page.titles.map((title) => placed(title, held, asked)), more: page.more })
      })

      return {
        list: (asked) =>
          Effect.gen(function*(): Effect.fn.Return<Lists, HomeOffline> {
            if (!(yield* reaches)) return { items: [], status: "notConfigured" }
            if (asked?.pull === true) {
              // A list's next pages are asked later, by requests that aren't a pull: Seerr's answers
              // are forgotten, so those read Seerr itself and not an answer from before the pull.
              yield* reads.forget("seerr")
              yield* expire
            }
            const listed = yield* rows
            if (Option.isNone(listed.rows)) return { items: [], status: "unavailable" }
            const { lists, sliders } = listed.rows.value
            const [place, pages] = yield* Effect.all([
              placing,
              Effect.forEach(lists, (row) => pageOf(row, 1, listed.answered), { concurrency: 4 })
            ], { concurrency: "unbounded" })
            const items = lists.flatMap((row, index): ReadonlyArray<SeerrList> =>
              Option.match(pages[index]!.page, {
                // Never read: left out, the others are lists all the same.
                onNone: () => [],
                onSome: (page) => [{ id: row.id, name: row.name, ...place(page) }]
              })
            )
            // Seerr itself silent, or every list it was asked: what is shown is what was last read.
            const silent = !listed.answered || (pages.length > 0 && pages.every((page) => !page.answered))
            return { items, ...shownLogos(sliders), status: silent ? "unavailable" : "ok" }
          }),

        page: (id, raw) =>
          Effect.gen(function*() {
            const page = Number(raw)
            if (!/^\d+$/.test(raw) || page < 1 || page > lastPage || !(yield* reaches)) {
              return yield* Effect.fail(new HttpApiError.NotFound())
            }
            const { lists, sliders } = Option.getOrElse((yield* rows).rows, () => ({ lists: [], sliders: [] }))
            // A list's first page came with it.
            const list = page === 1 ? undefined : lists.find((row) => row.id === id)
            const titles = list ?? logoTitles(sliders, id)
            if (titles === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
            const read = (yield* pageOf(titles, page)).page
            // Seerr silent on a page never read: the list ends where it is.
            if (Option.isNone(read)) return { titles: [], more: false }
            return (yield* placing)(read.value)
          })
      }
    })
  )
}
