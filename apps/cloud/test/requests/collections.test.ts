import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import {
  collectionKeptMs,
  collectionsKeptMs,
  shownMissing,
  unansweredKeptMs,
  unreadKeptMs
} from "@quai/domain/collections/Collections.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type Answer, type FakeHomeOptions, makeFakeHome, recordedHome } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-09T12:00:00Z")
const services = ["radarr", "sonarr", "seerr"] as const

interface Part {
  readonly id: number
  readonly out?: string
  readonly backdrop?: string
}

/** A collection as Seerr answers it. */
const collection = (id: number, parts: ReadonlyArray<Part>, backdropPath: string | null = null) => ({
  json: {
    id,
    name: `Collection ${id}`,
    backdropPath,
    parts: parts.map((part) => ({
      id: part.id,
      mediaType: "movie",
      title: `Movie ${part.id}`,
      releaseDate: part.out ?? "",
      posterPath: `/p${part.id}.jpg`,
      backdropPath: part.backdrop ?? null
    }))
  }
})

/** Radarr's library: each movie's TMDB id, and its collection's. */
const library = (...movies: ReadonlyArray<readonly [tmdbId: number, collection?: number]>) => ({
  json: movies.map(([tmdbId, collectionId], index) => ({
    id: index + 1,
    title: `Movie ${tmdbId}`,
    tmdbId,
    ...(collectionId === undefined ? {} : { collection: { title: "C", tmdbId: collectionId } })
  }))
})

const setUp = (options: FakeHomeOptions) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome(options)
    yield* home.connect
    const { console } = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.createPairingCode({ payload: { serverUrls: [] } })
    const { devices } = yield* HttpApiTest.groups(QuaiApi, ["devices"])
    const { token } = yield* devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const { requests } = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
      Effect.provide(
        HttpApiMiddleware.layerClient(DeviceAuth, ({ next, request }) =>
          next(HttpClientRequest.bearerToken(request, token)))
      )
    )
    const asked = () =>
      home.calls.filter((call) => call.path.startsWith("/api/v1/collection/")).length
    return {
      list: (read?: "now") => requests.collections({ query: read === undefined ? {} : { read } }),
      asked,
      requests
    }
  })

describe("the movie shown for a collection", () => {
  const movie = (id: number, releaseDate?: string) => ({
    title: { kind: "movie" as const, tmdbId: id, title: `Movie ${id}`, state: "requestable" as const },
    ...(releaseDate === undefined ? {} : { releaseDate })
  })
  const shown = (...movies: ReadonlyArray<ReturnType<typeof movie>>) => shownMissing(movies, "2026-12-09")?.title.tmdbId

  it("the last one out, one out today included; else the next to come out; one with no date last", () => {
    expect(shown(movie(1, "1999-01-01"), movie(2, "2026-12-09"), movie(3, "2026-12-10"), movie(4))).toBe(2)
    expect(shown(movie(3, "2028-01-01"), movie(5, "2027-01-01"), movie(4))).toBe(5)
    expect(shown(movie(4))).toBe(4)
    expect(shown()).toBeUndefined()
  })
})

describe("the collections to complete", () => {
  it.effect("those of the library's movies, the one whose missing movie came out last first", () =>
    Effect.gen(function*() {
      const { list } = yield* setUp({
        services,
        answer: recordedHome({
          "radarr GET /api/v3/movie": library([1, 10], [2, 10], [21, 20], [31, 30], [41, 40], [51, 50], [6], [7, 0]),
          // Its missing movie is an old one, then a new one came out: that one shows.
          "seerr GET /api/v1/collection/10": collection(10, [
            { id: 1, out: "2001-01-01" },
            { id: 2, out: "2003-01-01" },
            { id: 3, out: "2005-01-01" },
            { id: 4, out: "2026-12-01", backdrop: "/b4.jpg" }
          ]),
          "seerr GET /api/v1/collection/20": collection(20, [
            { id: 21, out: "2010-01-01" },
            { id: 22, out: "2026-11-01" }
          ], "/c20.jpg"),
          // Only one to come: last.
          "seerr GET /api/v1/collection/30": collection(30, [{ id: 31, out: "2020-01-01" }, {
            id: 32,
            out: "2027-06-01"
          }]),
          // Complete, and alone in its collection: not listed.
          "seerr GET /api/v1/collection/40": collection(40, [{ id: 41, out: "2020-01-01" }]),
          "seerr GET /api/v1/collection/50": collection(50, [{ id: 51, out: "2020-01-01" }, {
            id: 1,
            out: "2001-01-01"
          }])
        })
      })
      const { items, status } = yield* list()
      expect(status).toBe("ok")
      expect(items).toEqual([
        {
          id: 10,
          name: "Collection 10",
          have: 2,
          total: 4,
          missing: "Movie 4",
          isNew: true,
          backdropUrl: "https://image.tmdb.org/t/p/w342/b4.jpg",
          posterUrl: "https://image.tmdb.org/t/p/w342/p4.jpg"
        },
        {
          id: 20,
          name: "Collection 20",
          have: 1,
          total: 2,
          missing: "Movie 22",
          // Out for more than 30 days.
          isNew: false,
          // The movie has none of its own: the collection's.
          backdropUrl: "https://image.tmdb.org/t/p/w342/c20.jpg",
          posterUrl: "https://image.tmdb.org/t/p/w342/p22.jpg"
        },
        {
          id: 30,
          name: "Collection 30",
          have: 1,
          total: 2,
          missing: "Movie 32",
          isNew: false,
          posterUrl: "https://image.tmdb.org/t/p/w342/p32.jpg"
        }
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("asks Seerr for a collection once a day, whatever is read again, and serves the one kept meanwhile", () =>
    Effect.gen(function*() {
      let ten: Answer = collection(10, [{ id: 1 }, { id: 2 }, { id: 3 }])
      const { asked, list } = yield* setUp({
        services,
        answer: (call) =>
          recordedHome({
            "radarr GET /api/v3/movie": library([1, 10], [2, 10]),
            "seerr GET /api/v1/collection/10": ten
          })(call)
      })
      expect((yield* list()).items).toMatchObject([{ id: 10, total: 3 }])
      yield* list("now")
      yield* TestClock.adjust(collectionsKeptMs)
      yield* list()
      expect(asked()).toBe(1)
      // The day over: what was kept is served at once, and read again behind it.
      ten = collection(10, [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }])
      yield* TestClock.adjust(collectionKeptMs)
      expect((yield* list()).items).toMatchObject([{ total: 3 }])
      yield* TestClock.adjust(collectionsKeptMs)
      expect(asked()).toBe(2)
      expect((yield* list()).items).toMatchObject([{ total: 4 }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a collection Seerr can't read is left out, and those after it are read; asked again an hour later", () =>
    Effect.gen(function*() {
      const ids = Array.from({ length: 12 }, (_, index) => index + 1)
      const { asked, list } = yield* setUp({
        services,
        answer: recordedHome({
          "radarr GET /api/v3/movie": library(...ids.map((id) => [id, id * 10] as const)),
          "seerr GET /api/v1/status": { json: { version: "3.0.1" } },
          ...Object.fromEntries(ids.map((id) => [
            `seerr GET /api/v1/collection/${id * 10}`,
            // Seerr answers a 500, not a 404, for one TMDB no longer has.
            id === 2 ? { status: 500 } : collection(id * 10, [{ id }, { id: id + 100 }])
          ]))
        })
      })
      const { items, status } = yield* list()
      expect(items).toHaveLength(11)
      expect(status).toBe("ok")
      yield* list("now")
      expect(asked()).toBe(12)
      yield* TestClock.adjust(unreadKeptMs)
      yield* list()
      expect(asked()).toBe(13)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr reaching TMDB no more isn't asked for every collection, and is asked again a minute later", () =>
    Effect.gen(function*() {
      const ids = Array.from({ length: 40 }, (_, index) => index + 1)
      const { asked, list } = yield* setUp({
        services,
        answer: recordedHome({
          "radarr GET /api/v3/movie": library(...ids.map((id) => [id, id * 10] as const)),
          "seerr GET /api/v1/status": { json: { version: "3.0.1" } },
          ...Object.fromEntries(ids.map((id) => [`seerr GET /api/v1/collection/${id * 10}`, { status: 500 }]))
        })
      })
      expect(yield* list()).toEqual({ items: [], status: "unavailable" })
      expect(asked()).toBeLessThan(15)
      const before = asked()
      yield* TestClock.adjust(unansweredKeptMs)
      yield* list()
      expect(asked()).toBeGreaterThan(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr or Seerr silent: the last ones known, unavailable, read again a minute later", () =>
    Effect.gen(function*() {
      let radarr: Answer = { status: 500 }
      let seerr: Answer = collection(10, [{ id: 1 }, { id: 2 }])
      const { list } = yield* setUp({
        services,
        answer: (call) =>
          recordedHome({
            "radarr GET /api/v3/movie": radarr,
            "seerr GET /api/v1/collection/10": seerr,
            "seerr GET /api/v1/collection/20": seerr,
            "seerr GET /api/v1/status": { status: 500 }
          })(call)
      })
      expect(yield* list()).toEqual({ items: [], status: "unavailable" })
      radarr = library([1, 10])
      yield* TestClock.adjust(unansweredKeptMs)
      expect(yield* list()).toMatchObject({ items: [{ id: 10 }], status: "ok" })
      seerr = { status: 500 }
      radarr = library([1, 10], [21, 20])
      expect(yield* list("now")).toMatchObject({ items: [{ id: 10 }], status: "unavailable" })
      radarr = { status: 500 }
      expect(yield* list("now")).toMatchObject({ items: [{ id: 10 }], status: "unavailable" })
    }).pipe(Effect.provide(TestApp)))

  // Seerr's 5: available, 3: on its way.
  it.effect.each([["deleted", 5], ["declined", 3]] as const)(
    "a movie Seerr alone still says is there or requested is asked again on a pull: %s since, it is missing",
    ([, state]) =>
      Effect.gen(function*() {
        const parts = (second: object) => ({
          json: {
            id: 10,
            name: "Collection 10",
            parts: [
              { id: 1, mediaType: "movie", title: "Movie 1" },
              { id: 2, mediaType: "movie", title: "Movie 2", ...second }
            ]
          }
        })
        let seerr: Answer = parts({ mediaInfo: { tmdbId: 2, status: state } })
        const { asked, list } = yield* setUp({
          services,
          answer: (call) =>
            recordedHome({
              "radarr GET /api/v3/movie": library([1, 10]),
              "seerr GET /api/v1/collection/10": seerr
            })(call)
        })
        expect((yield* list()).items).toEqual([])
        seerr = parts({})
        expect((yield* list("now")).items).toMatchObject([{ have: 1, total: 2, missing: "Movie 2" }])
        // Free to request since: nothing in doubt, so not asked again.
        const before = asked()
        yield* list("now")
        expect(asked()).toBe(before)
      }).pipe(Effect.provide(TestApp))
  )

  /** The collection 10, its movie 2 where Seerr says it stands (none: free to request). */
  const withSecond = (state?: number) => ({
    json: {
      id: 10,
      name: "Collection 10",
      parts: [1, 2].map((id) => ({
        id,
        mediaType: "movie",
        title: `Movie ${id}`,
        releaseDate: `200${id}-01-01`,
        ...(id === 2 && state !== undefined ? { mediaInfo: { tmdbId: 2, status: state } } : {})
      }))
    }
  })

  it.effect("a movie requested and approved at once is no longer missing, before Radarr has it", () =>
    Effect.gen(function*() {
      let seerr: Answer = withSecond()
      const { list, requests } = yield* setUp({
        services,
        answer: (call) =>
          recordedHome({
            "radarr GET /api/v3/movie": library([1, 10]),
            "seerr GET /api/v1/collection/10": seerr,
            "seerr POST /api/v1/request": { status: 201, json: { id: 9, status: 2 } }
          })(call)
      })
      expect((yield* list()).items).toMatchObject([{ missing: "Movie 2" }])
      yield* requests.create({ payload: { kind: "movie", tmdbId: 2 } })
      // Silent just then: the collection stays as it was known, and is asked again.
      seerr = { status: 500 }
      expect(yield* list()).toMatchObject({ items: [{ missing: "Movie 2" }], status: "unavailable" })
      seerr = withSecond(3)
      yield* TestClock.adjust(unansweredKeptMs)
      expect((yield* list()).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a request approved in Quai doesn't make its movie missing until Radarr has it", () =>
    Effect.gen(function*() {
      const waits = {
        id: 5,
        status: 1,
        type: "movie",
        is4k: false,
        media: { id: 9, tmdbId: 2, mediaType: "movie", status: 2 },
        requestedBy: { displayName: "Alex" }
      }
      let waiting: ReadonlyArray<object> = []
      let seerr: Answer = withSecond()
      const { list, requests } = yield* setUp({
        services,
        answer: (call) =>
          recordedHome({
            "radarr GET /api/v3/movie": library([1, 10]),
            "seerr GET /api/v1/collection/10": seerr,
            "seerr GET /api/v1/request": { json: { results: waiting } },
            "seerr GET /api/v1/request/5": { json: waits },
            "seerr POST /api/v1/request/5/approve": { json: { ...waits, status: 2 } }
          })(call)
      })
      expect((yield* list()).items).toMatchObject([{ missing: "Movie 2" }])
      // Requested in Seerr since: the collection as it was read still says it is free.
      waiting = [waits]
      yield* requests.list({ query: { read: "now" } })
      expect((yield* list("now")).items).toEqual([])
      yield* requests.approve({ params: { id: "5" } })
      waiting = []
      seerr = withSecond(3)
      expect((yield* list()).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("none, and nothing asked, in a home without Seerr", () =>
    Effect.gen(function*() {
      const { asked, list } = yield* setUp({
        services: ["radarr"],
        answer: recordedHome({ "radarr GET /api/v3/movie": library([1, 10]) })
      })
      expect(yield* list()).toEqual({ items: [], status: "notConfigured" })
      expect(asked()).toBe(0)
    }).pipe(Effect.provide(TestApp)))
})
