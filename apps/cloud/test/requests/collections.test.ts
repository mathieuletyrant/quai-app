import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { collectionKeptMs, collectionsKeptMs, shownMissing } from "@quai/domain/collections/Collections.ts"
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
    return { list: (read?: "now") => requests.collections({ query: read === undefined ? {} : { read } }), asked }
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

  it.effect("asks Seerr for a collection once a day, whatever is read again; one TMDB lost is left out", () =>
    Effect.gen(function*() {
      const { asked, list } = yield* setUp({
        services,
        answer: recordedHome({
          "radarr GET /api/v3/movie": library([1, 10], [2, 10], [21, 20]),
          "seerr GET /api/v1/collection/10": collection(10, [{ id: 1 }, { id: 2 }, { id: 3 }]),
          "seerr GET /api/v1/collection/20": { status: 404 }
        })
      })
      expect((yield* list()).items.map(({ id }) => id)).toEqual([10])
      expect(asked()).toBe(2)
      yield* list("now")
      yield* TestClock.adjust(collectionsKeptMs)
      yield* list()
      expect(asked()).toBe(2)
      yield* TestClock.adjust(collectionKeptMs)
      yield* list()
      expect(asked()).toBe(4)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr or Radarr silent: the last ones known, unavailable", () =>
    Effect.gen(function*() {
      let radarr: Answer = library([1, 10])
      let seerr: Answer = collection(10, [{ id: 1 }, { id: 2 }])
      const { list } = yield* setUp({
        services,
        answer: (call) =>
          recordedHome({ "radarr GET /api/v3/movie": radarr, "seerr GET /api/v1/collection/10": seerr })(call)
      })
      expect(yield* list()).toMatchObject({ items: [{ id: 10 }], status: "ok" })
      seerr = { status: 500 }
      yield* TestClock.adjust(collectionKeptMs)
      expect(yield* list()).toMatchObject({ items: [{ id: 10 }], status: "unavailable" })
      radarr = { status: 500 }
      expect(yield* list("now")).toMatchObject({ items: [{ id: 10 }], status: "unavailable" })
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
