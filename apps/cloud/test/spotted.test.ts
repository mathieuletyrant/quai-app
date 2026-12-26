import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, QuaiApi, shareLinkMaxLength } from "@quai/api"
import { retryCall, spottedOf } from "@quai/domain/integrations/spotarr.ts"
import { spottedKeptMs } from "@quai/domain/spotted/Spotted.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { TestApp } from "./testApp.ts"

const rpc = (method: string) => `spotarr POST /api/spotarr.v1.SpotarrService/${method}`

// Recorded from Spotarr 0.20.0, on a history seeded for it. Radarr's fixture holds Dune: Part Two
// (TMDB 693134) and Sonarr's Severance (TMDB 95396): the two titles of it the library has.
const routes = {
  "radarr GET /api/v3/movie": "radarr/movies.json",
  "sonarr GET /api/v3/series": "sonarr/series.json",
  [rpc("ListCandidates")]: "spotarr/candidates.json",
  [rpc("GetShare")]: "spotarr/share.json",
  [rpc("CreateShare")]: "spotarr/created.json",
  [rpc("RetryIdentification")]: "spotarr/retry.json",
  [rpc("DeleteShare")]: { json: {} }
}

/** What Spotarr answers when it refuses, as recorded: its HTTP status with its code and its words. */
const refusal = (status: number, name: string): Recording => ({ status, json: fixture(`spotarr/${name}.json`) })

const newest = "shr_01a2add2-28d5-7549-84a5-c1e95369e97e"

/** Connects a fake home with Spotarr, pairs an iPhone, and returns its signed-in client. */
const phoneOn = (
  overrides: Readonly<Record<string, Recording>> = {},
  services: FakeHomeOptions["services"] = ["radarr", "sonarr", "spotarr"]
) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ services, answer: recordedHome(routes, overrides) })
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["spotted"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { home, api: api.spotted }
  })

/** What Spotarr was asked, in order: each method with its body. */
const asked = (home: FakeHome) =>
  home.calls.filter((call) => call.service === "spotarr").map((call) => [
    call.path.split("/").at(-1),
    call.body
  ])

describe("GET /api/spotted", () => {
  it.effect("each title once, in Spotarr's order, in library when Radarr or Sonarr holds it", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      const spotted = yield* api.list()
      expect(spotted.status).toBe("ok")
      expect(spotted.items.map((item) => [item.title.kind, item.title.title, item.title.state])).toEqual([
        ["movie", "Dune: Part Two", "available"],
        ["movie", "Dune", "requestable"],
        ["series", "Severance", "available"],
        ["series", "Game of Thrones", "requestable"]
      ])
      // Dune: Part Two was found by two Shares: it comes once, with the latest.
      expect(spotted.items[0]).toEqual({
        title: {
          kind: "movie",
          tmdbId: 693134,
          title: "Dune: Part Two",
          year: 2024,
          posterUrl: "https://image.tmdb.org/t/p/w342/dune2.jpg",
          rating: 8.1,
          genres: ["Science Fiction", "Adventure"],
          state: "available"
        },
        shareId: newest,
        source: "instagram.com",
        spottedAt: Math.floor(Date.parse("2026-12-25T15:29:21.109Z") / 1000),
        confidence: 0.92
      })
      // A Candidate Spotarr gave no confidence, poster or rating to has none.
      expect(spotted.items[3]).toEqual({
        title: { kind: "series", tmdbId: 1399, title: "Game of Thrones", year: 2011, state: "requestable" },
        shareId: "shr_01a2add2-28af-769a-98fb-0690d19aea14",
        source: "tiktok.com",
        spottedAt: Math.floor(Date.parse("2026-12-25T15:29:21.072Z") / 1000)
      })
      // One light call for the whole history, and never Spotarr's Add.
      expect(asked(home)).toEqual([["ListCandidates", {}]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the Shares without a title are listed apart, with their source and where they stand", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn()
      expect((yield* api.list()).shares.map((share) => [share.source, share.identification])).toEqual([
        ["tiktok.com", "processing"],
        ["instagram.com", "noMatch"],
        ["youtube.com", "failed"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an empty history: nothing, and Spotarr answered", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ [rpc("ListCandidates")]: { json: {} } })
      expect(yield* api.list()).toEqual({ items: [], shares: [], status: "ok", unavailable: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a home without Spotarr says so, and asks nothing", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({}, ["radarr", "sonarr"])
      expect(yield* api.list()).toEqual({ items: [], shares: [], status: "notConfigured", unavailable: [] })
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Spotarr not answering: unavailable, nothing listed", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ [rpc("ListCandidates")]: { status: 502 } })
      expect(yield* api.list()).toEqual({ items: [], shares: [], status: "unavailable", unavailable: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Radarr and Sonarr silent, or a home without them: every title reads as not in library", () =>
    Effect.gen(function*() {
      const silent = yield* phoneOn({
        "radarr GET /api/v3/movie": { status: 500 },
        "sonarr GET /api/v3/series": { status: 500 }
      })
      const unread = yield* silent.api.list()
      expect(unread.items.map((item) => item.title.state)).toEqual(Array.from({ length: 4 }, () => "requestable"))
      // The silent ones are named, so the app can say its "In library" isn't whole.
      expect(unread.unavailable).toEqual(["radarr", "sonarr"])
      const without = yield* phoneOn({}, ["spotarr"])
      const none = yield* without.api.list()
      expect(none.items.every((item) => item.title.state === "requestable")).toBe(true)
      expect(none.unavailable).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("followed: Spotarr is asked again after two seconds, the library is not", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.list()
      yield* TestClock.adjust(spottedKeptMs - 1)
      yield* api.list()
      expect(asked(home)).toHaveLength(1)
      yield* TestClock.adjust(1)
      yield* api.list()
      expect(asked(home)).toHaveLength(2)
      expect(home.calls.filter((call) => call.service === "radarr")).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))

  it("a series Sonarr links to no TMDB id, a movie and a series of one TMDB id, a type Quai doesn't know", () => {
    const answer = {
      candidates: [
        { tmdbId: 7, type: "MEDIA_TYPE_MOVIE", title: "Seven", shareId: "shr_1" },
        { tmdbId: 7, type: "MEDIA_TYPE_TV", title: "Seven, the show", shareId: "shr_1" },
        { tmdbId: 8, type: "MEDIA_TYPE_PODCAST", title: "Eight", shareId: "shr_1" }
      ],
      sharesWithoutCandidate: [{ id: "shr_2", status: "IDENTIFICATION_STATUS_PAUSED" }]
    }
    const spotted = spottedOf(answer, (kind, tmdbId) => kind === "movie" && tmdbId === 7)
    expect(spotted.items.map((item) => [item.title.kind, item.title.state])).toEqual([
      ["movie", "available"],
      ["series", "requestable"]
    ])
    // A date Spotarr left out reads as 0, a state Quai doesn't know as failed.
    expect(spotted.items[0]).toMatchObject({ source: "", spottedAt: 0 })
    expect(spotted.shares).toEqual([{ id: "shr_2", source: "", sharedAt: 0, identification: "failed" }])
  })
})

describe("GET /api/spotted/:id", () => {
  it.effect("a Share in full: its Candidates, its Clues, the reasoning, the method, how long it took", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      expect(yield* api.share({ params: { id: newest } })).toEqual({
        id: newest,
        source: "instagram.com",
        url: "https://www.instagram.com/reel/dune/",
        sharedAt: Math.floor(Date.parse("2026-12-25T15:29:21.109Z") / 1000),
        identification: "ready",
        candidates: [
          {
            title: {
              kind: "movie",
              tmdbId: 693134,
              title: "Dune: Part Two",
              year: 2024,
              posterUrl: "https://image.tmdb.org/t/p/w342/dune2.jpg",
              overview: "Paul Atreides unites with the Fremen.",
              rating: 8.1,
              genres: ["Science Fiction", "Adventure"],
              state: "available"
            },
            confidence: 0.92
          },
          {
            title: {
              kind: "movie",
              tmdbId: 438631,
              title: "Dune",
              year: 2021,
              posterUrl: "https://image.tmdb.org/t/p/w342/dune.jpg",
              rating: 7.8,
              genres: ["Science Fiction"],
              state: "requestable"
            },
            confidence: 0.41
          }
        ],
        clues: {
          caption: "Wait for the worm 🪱",
          author: "@cinema.daily",
          subtitles: "May thy knife chip and shatter."
        },
        reasoning: "The line is spoken before the duel in Dune: Part Two; the first film is less likely.",
        method: "llm",
        tookSeconds: 23.4
      })
      expect(asked(home)).toEqual([["GetShare", { id: newest }]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a failed one says why, in Spotarr's words, and has no Candidate", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ [rpc("GetShare")]: "spotarr/share-failed.json" })
      expect(yield* api.share({ params: { id: "shr_failed" } })).toMatchObject({
        identification: "failed",
        candidates: [],
        clues: {},
        error: "the video is private"
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("no such Share, or a home without Spotarr: not found; Spotarr silent: it says so", () =>
    Effect.gen(function*() {
      const gone = yield* phoneOn({ [rpc("GetShare")]: refusal(404, "share-unknown") })
      expect((yield* Effect.flip(gone.api.share({ params: { id: "shr_nope" } })))._tag).toBe("NotFound")
      const without = yield* phoneOn({}, ["radarr"])
      expect((yield* Effect.flip(without.api.share({ params: { id: newest } })))._tag).toBe("NotFound")
      expect(without.home.calls).toEqual([])
      const silent = yield* phoneOn({ [rpc("GetShare")]: { status: 502 } })
      expect(yield* Effect.flip(silent.api.share({ params: { id: newest } }))).toMatchObject({
        _tag: "SpottedFailed",
        message: "Spotarr didn't answer"
      })
      const refused = yield* Effect.flip(silent.api.share({ params: { id: newest } }))
      expect(inLanguage(refused.message, "fr")).toBe("Spotarr n'a pas répondu")
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/spotted", () => {
  it.effect("sends the link, and answers the Share at once, its Identification queued", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      const share = yield* api.send({ payload: { url: " https://www.instagram.com/reel/new/ " } })
      expect(share).toMatchObject({
        source: "instagram.com",
        url: "https://www.instagram.com/reel/new/",
        identification: "queued",
        candidates: [],
        effort: "low"
      })
      expect(asked(home)).toEqual([["CreateShare", { url: "https://www.instagram.com/reel/new/" }]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a link Spotarr refuses, or Spotarr silent: refused at once, in words; nothing is kept for later", () =>
    Effect.gen(function*() {
      const refused = yield* phoneOn({ [rpc("CreateShare")]: refusal(400, "create-refused") })
      expect(yield* Effect.flip(refused.api.send({ payload: { url: "https://x.test/refused" } }))).toMatchObject({
        _tag: "SpottedFailed",
        message: "url: only http and https links"
      })
      const silent = yield* phoneOn({ [rpc("CreateShare")]: { status: 502 } })
      expect((yield* Effect.flip(silent.api.send({ payload: { url: "https://x.test/a" } })))._tag).toBe("SpottedFailed")
      expect(asked(silent.home)).toHaveLength(1)
      const without = yield* phoneOn({}, ["radarr"])
      expect((yield* Effect.flip(without.api.send({ payload: { url: "https://x.test/a" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Spotarr answering what Quai can't read: refused, in English and in French", () =>
    Effect.gen(function*() {
      const { api } = yield* phoneOn({ [rpc("CreateShare")]: { json: { not: "a share" } } })
      const refused = yield* Effect.flip(api.send({ payload: { url: "https://x.test/a" } }))
      expect(refused).toMatchObject({ _tag: "SpottedFailed", message: "Spotarr answered what Quai can't read" })
      expect(inLanguage(refused.message, "fr")).toBe("Spotarr a répondu quelque chose que Quai ne sait pas lire")
    }).pipe(Effect.provide(TestApp)))

  it.effect("an empty link is refused before Spotarr is asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* Effect.flip(api.send({ payload: { url: "" } }))
      expect(asked(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("only a web link is taken: spaces, another scheme and a bare word are refused before Spotarr is asked", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      for (
        const url of ["   ", "file:///etc/passwd", "ftp://x.test/a", "javascript:alert(1)", "x.test/a", "https://"]
      ) {
        yield* Effect.flip(api.send({ payload: { url } }))
      }
      expect(asked(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a web link of 2000 characters reaches Spotarr, whatever the case of its scheme; one more is refused", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      const longest = "https://x.test/".padEnd(shareLinkMaxLength, "a")
      yield* api.send({ payload: { url: longest } })
      yield* api.send({ payload: { url: "HTTPS://x.test/a" } })
      yield* Effect.flip(api.send({ payload: { url: `${longest}a` } }))
      expect(asked(home).map(([, body]) => (body as { url: string }).url)).toEqual([longest, "HTTPS://x.test/a"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a link not identified yet doesn't read the library", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.send({ payload: { url: "https://www.instagram.com/reel/abc/" } })
      expect(home.calls.filter((call) => call.service === "radarr" || call.service === "sonarr")).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("a changed Share and the library", () => {
  const library = (home: FakeHome) =>
    home.calls.filter((call) => call.service === "radarr" || call.service === "sonarr")

  it.effect("a link Spotarr identifies at once has its titles placed in the library", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn({ [rpc("CreateShare")]: "spotarr/share.json" })
      const share = yield* api.send({ payload: { url: "https://www.themoviedb.org/movie/693134" } })
      expect(share.candidates.map((candidate) => [candidate.title.title, candidate.title.state])).toEqual([
        ["Dune: Part Two", "available"],
        ["Dune", "requestable"]
      ])
      expect(library(home).length).toBeGreaterThan(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a retry, queued again without a title, doesn't read the library", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.retry({ params: { id: "shr_1" }, payload: {} })
      expect(library(home)).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})

describe("POST /api/spotted/:id/retry", () => {
  it.effect("passes the Hint and the effort, and answers the Share queued again", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      const share = yield* api.retry({
        params: { id: "shr_1" },
        payload: { hint: " the Korean show ", effort: "high" }
      })
      expect(share).toMatchObject({ identification: "queued", hint: "the Korean show", effort: "high" })
      expect(asked(home)).toEqual([["RetryIdentification", { id: "shr_1", hint: "the Korean show", effort: "high" }]])
    }).pipe(Effect.provide(TestApp)))

  it("without a Hint or an effort, Spotarr is given neither: it uses its own", () => {
    expect(retryCall("shr_1", {}).body).toEqual({ id: "shr_1" })
    expect(retryCall("shr_1", { hint: "  " }).body).toEqual({ id: "shr_1" })
  })

  it.effect("an Identification still running is refused in Spotarr's words; an unknown Share is not found", () =>
    Effect.gen(function*() {
      const busy = yield* phoneOn({ [rpc("RetryIdentification")]: refusal(400, "retry-busy") })
      expect(yield* Effect.flip(busy.api.retry({ params: { id: "shr_1" }, payload: {} }))).toMatchObject({
        _tag: "SpottedFailed",
        message: "identification still in progress"
      })
      const gone = yield* phoneOn({ [rpc("RetryIdentification")]: refusal(404, "share-unknown") })
      expect((yield* Effect.flip(gone.api.retry({ params: { id: "shr_nope" }, payload: {} })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))
})

describe("DELETE /api/spotted/:id", () => {
  it.effect("deletes the Share in Spotarr", () =>
    Effect.gen(function*() {
      const { api, home } = yield* phoneOn()
      yield* api.remove({ params: { id: "shr_1" } })
      expect(asked(home)).toEqual([["DeleteShare", { id: "shr_1" }]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("refused while its Identification runs, in Spotarr's words; deleted meanwhile: not found", () =>
    Effect.gen(function*() {
      const busy = yield* phoneOn({ [rpc("DeleteShare")]: refusal(400, "delete-busy") })
      expect(yield* Effect.flip(busy.api.remove({ params: { id: "shr_1" } }))).toMatchObject({
        _tag: "SpottedFailed",
        message: "identification in progress: wait for it to end"
      })
      const gone = yield* phoneOn({ [rpc("DeleteShare")]: refusal(404, "share-unknown") })
      expect((yield* Effect.flip(gone.api.remove({ params: { id: "shr_1" } })))._tag).toBe("NotFound")
    }).pipe(Effect.provide(TestApp)))
})

describe("an iPhone that isn't paired", () => {
  it.effect("is refused on every route, and Spotarr is asked nothing", () =>
    Effect.gen(function*() {
      const { home } = yield* phoneOn()
      const api = (yield* HttpApiTest.groups(QuaiApi, ["spotted"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, "not-a-token"))))
      )).spotted
      const refused = yield* Effect.all([
        Effect.flip(api.list()),
        Effect.flip(api.share({ params: { id: "shr_1" } })),
        Effect.flip(api.send({ payload: { url: "https://x.test/a" } })),
        Effect.flip(api.retry({ params: { id: "shr_1" }, payload: {} })),
        Effect.flip(api.remove({ params: { id: "shr_1" } }))
      ])
      expect(refused.map((error) =>
        error._tag
      )).toEqual(Array.from({ length: 5 }, () => "Unauthorized"))
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
