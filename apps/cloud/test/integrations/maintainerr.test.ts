import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, QuaiApi } from "@quai/api"
import { plannedDeletionFixes, plannedTitle } from "@quai/domain/fixes/PlannedDeletion.ts"
import { workedOutEveryMs } from "@quai/domain/fixes/WorkedOut.ts"
import { readBody } from "@quai/domain/integrations/Integration.ts"
import {
  type CollectionReading,
  Collections,
  deletes,
  excludedBy,
  ExclusionPage,
  isExcluded,
  maintainerrPlannedDeletions,
  MediaPage,
  plannedDeletions
} from "@quai/domain/integrations/maintainerr.ts"
import { SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import { Effect, Option, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, makeFakeHome, recordedHome, type Recording } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp } from "../testApp.ts"

/**
 * Recorded from Maintainerr 3.34.0 on a Jellyfin with Up, Cars 2 and two seasons of Severance: the
 * collections "Unwatched movies" (1, deletes after 30 days), "Unwatched seasons" (2, after 14 days)
 * and "Kept forever" (3, does nothing, no delay), all filled on 2026-12-22; Up excluded from the
 * rules of collection 1.
 */
const at = (iso: string) => Date.parse(iso) / 1000
const now = Date.parse("2026-12-23T12:00:00Z")

const decode = <A, I>(schema: Schema.Codec<A, I>, path: string) =>
  Schema.decodeUnknownSync(schema)(fixture(`maintainerr/${path}`))

const collections = decode(Collections, "collections.json")
const [movies, , kept] = collections

const reading = (index: 0 | 1, media: string, exclusions: string): CollectionReading => {
  const collection = collections.filter(deletes)[index]!
  return {
    collection,
    media: decode(MediaPage, media).items,
    excluded: new Set(decode(ExclusionPage, exclusions).items.map((exclusion) => exclusion.mediaServerId))
  }
}

describe("Maintainerr's planned deletions", () => {
  it("its version is its status', none from an answer that has none", () => {
    const { versionRead } = maintainerrPlannedDeletions
    expect(readBody(versionRead!, JSON.stringify(fixture("maintainerr/status.json")))).toEqual(Option.some("3.34.0"))
    expect(readBody(versionRead!, "{\"status\":1}")).toEqual(Option.none())
    expect(readBody(versionRead!, "<html>")).toEqual(Option.none())
  })

  it("a collection deletes when it is active, its action takes files, and it has a delay", () => {
    expect(collections.map((collection) => [collection.title, deletes(collection)])).toEqual([
      ["Unwatched movies", true],
      ["Unwatched seasons", true],
      // Does nothing, and waits for good.
      ["Kept forever", false]
    ])
    const deleting = { ...movies!, deleteAfterDays: 30 }
    expect(deletes({ ...deleting, isActive: false })).toBe(false)
    expect(deletes({ ...deleting, deleteAfterDays: null })).toBe(false)
    // Unmonitor, do nothing, unmonitor the show once empty, another quality profile: the files stay.
    expect([0, 1, 2, 3, 4, 5, 6, 7].filter((arrAction) => deletes({ ...deleting, arrAction }))).toEqual([0, 1, 2, 5])
    expect(kept!.title).toBe("Kept forever")
  })

  it("each media goes its collection's days after it entered it, at the earliest", () => {
    const planned = plannedDeletions([reading(0, "content-movies.json", "exclusions-none.json")])
    expect(planned.map(({ deletesAt, exact, title }) => [title, deletesAt, exact])).toEqual([
      ["Cars 2", at("2027-01-21T00:00:00Z"), false],
      ["Up", at("2027-01-21T00:00:00Z"), false]
    ])
    expect(planned[0]).toEqual({
      service: "maintainerr",
      id: 2,
      mediaServerId: "c59920328aa8161ef5cd8a0cd7eeb2dc",
      title: "Cars 2",
      year: 2011,
      tmdbId: 49013,
      media: "movie",
      scope: "whole",
      sizeBytes: 113160,
      reason: "Unwatched movies",
      since: at("2026-12-22T00:00:00Z"),
      deletesAt: at("2027-01-21T00:00:00Z"),
      exact: false,
      operation: "delete"
    })
  })

  it("a season is named after its series, and is its series' season in Sonarr", () => {
    const planned = plannedDeletions([reading(1, "content-seasons.json", "exclusions-none.json")])
    expect(planned.map(({ deletesAt, scope, seasonNumber, shownAs, title, tmdbId, year }) => ({
      title,
      shownAs,
      scope,
      seasonNumber,
      tmdbId,
      year,
      deletesAt
    }))).toEqual([1, 2].map((seasonNumber) => ({
      // Its series' title, which finds it in Sonarr; its fix says which season.
      title: "Severance",
      shownAs: `Severance S0${seasonNumber}`,
      scope: "season",
      seasonNumber,
      // The series' TMDB id; a season's own year would name another title.
      tmdbId: 95396,
      year: undefined,
      deletesAt: at("2027-01-05T00:00:00Z")
    })))
    const series = Schema.decodeUnknownSync(SonarrSeries)([{
      id: 12,
      title: "Severance",
      tvdbId: 371980,
      tmdbId: 95396
    }])
    expect(planned.map((entry) => plannedTitle(entry, { series })?.deletedWhole)).toEqual([
      "series:12:s1",
      "series:12:s2"
    ])
    // No TMDB id on the season: its series is found by its title all the same.
    const unnumbered = planned.map((entry) => ({ ...entry, tmdbId: undefined }))
    expect(unnumbered.map((entry) => plannedTitle(entry, { series })?.deletedWhole)).toEqual([
      "series:12:s1",
      "series:12:s2"
    ])
    expect(plannedDeletionFixes(unnumbered, { series }).map((detected) => [detected.fix.title, detected.target]))
      .toMatchObject([["Severance S01", { libraryId: "series:12" }], ["Severance S02", { libraryId: "series:12" }]])
    expect(plannedDeletionFixes(planned, { series }).map((detected) => [detected.fix.id, detected.target])).toEqual([
      ["deletion-maintainerr-4", {
        kind: "deletion",
        service: "maintainerr",
        deletionId: 4,
        mediaServerId: "4fd2af9218506eced1d9ef710c6d0d73",
        libraryId: "series:12"
      }],
      ["deletion-maintainerr-3", {
        kind: "deletion",
        service: "maintainerr",
        deletionId: 3,
        mediaServerId: "6cdbdc8f6921d1ae8072ee687e5c89c4",
        libraryId: "series:12"
      }]
    ])
  })

  it("an excluded media isn't planned, though it stays in its collection; nor one of an excluded season or series", () => {
    const planned = plannedDeletions([reading(0, "content-movies.json", "exclusions-movies.json")])
    expect(planned.map((entry) => entry.title)).toEqual(["Cars 2"])
    const [season] = decode(MediaPage, "content-seasons.json").items
    expect(isExcluded(season!, new Set([season!.mediaData!.parentId!]))).toBe(true)
    const episode = { ...season!, mediaData: { title: "Half Loop", parentId: "season", grandparentId: "series" } }
    expect(isExcluded(episode, new Set(["series"]))).toBe(true)
    expect(isExcluded(episode, new Set(["another"]))).toBe(false)
  })

  it("a media in two collections that delete goes once, with the one that takes it first", () => {
    const later = reading(0, "content-movies.json", "exclusions-none.json")
    const sooner = {
      ...later,
      collection: { ...later.collection, id: 4, title: "Seen movies", deleteAfterDays: 7 },
      media: later.media.filter((media) => media.mediaData?.title === "Up").map((media) => ({ ...media, id: 9 }))
    }
    const planned = plannedDeletions([later, sooner])
    expect(planned.map(({ deletesAt, id, reason, title }) => [title, id, reason, deletesAt])).toEqual([
      ["Up", 9, "Seen movies", at("2026-12-29T00:00:00Z")],
      ["Cars 2", 2, "Unwatched movies", at("2027-01-21T00:00:00Z")]
    ])
    // Excluded from the sooner one only, it goes with the other.
    const excluded = { ...sooner, excluded: new Set(sooner.media.map((media) => media.mediaServerId)) }
    expect(plannedDeletions([later, excluded]).map(({ reason, title }) => [title, reason])).toEqual([
      ["Cars 2", "Unwatched movies"],
      ["Up", "Unwatched movies"]
    ])
  })

  it("an episode is part of its series; a media the media server lost, or without a date, isn't planned", () => {
    const base = reading(1, "content-seasons.json", "exclusions-none.json")
    const [season] = base.media
    const episodes = { ...base, collection: { ...base.collection, type: "episode" } }
    const episode = {
      ...season!,
      mediaData: { title: "Half Loop", index: 2, parentIndex: 1, grandparentTitle: "Severance" }
    }
    expect(plannedDeletions([{ ...episodes, media: [episode] }])[0]).toMatchObject({
      title: "Severance",
      shownAs: "Severance S01E02",
      media: "series",
      scope: "part"
    })
    expect(plannedDeletions([{ ...base, media: [{ ...season!, mediaData: null }] }])).toEqual([])
    expect(plannedDeletions([{ ...base, media: [{ ...season!, addDate: "soon" }] }])).toEqual([])
    expect(plannedDeletions([])).toEqual([])
  })

  it("an exclusion is made only when Maintainerr says so: it answers 201 to one it didn't make", () => {
    expect(excludedBy("{\"code\":1,\"result\":\"Success\",\"message\":\"Success\"}")).toBe(true)
    expect(excludedBy("{\"code\":0,\"result\":\"Failed - no metadata\",\"message\":\"Failed - no metadata\"}")).toBe(
      false
    )
    expect(excludedBy("")).toBe(false)
  })
})

const routes: Readonly<Record<string, Recording>> = {
  "maintainerr GET /api/collections": "maintainerr/collections.json",
  "maintainerr GET /api/collections/media/1/content/1": "maintainerr/content-movies.json",
  "maintainerr GET /api/collections/media/2/content/1": "maintainerr/content-seasons.json",
  "maintainerr GET /api/collections/exclusions/1/content/1": "maintainerr/exclusions-movies.json",
  "maintainerr GET /api/collections/exclusions/2/content/1": "maintainerr/exclusions-none.json",
  "maintainerr POST /api/rules/exclusion": { status: 201, json: { code: 1, result: "Success", message: "Success" } }
}

/** Connects a home that reaches Maintainerr and pairs an iPhone whose app says what it reads. */
const setUp = (
  answer: (overrides?: Readonly<Record<string, Recording>>) => ReturnType<typeof recordedHome>,
  reads?: string
) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const home = yield* makeFakeHome({ services: ["maintainerr"], answer: (call) => answer()(call) })
    yield* home.connect
    const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["fixes", "upcoming"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) => {
        const signed = HttpClientRequest.bearerToken(request, token)
        return next(reads === undefined ? signed : HttpClientRequest.setHeader(signed, appReadsHeader, reads))
      }))
    )
    return { home, api }
  })

const writes = (home: FakeHome) =>
  home.calls.filter((call) => call.method !== "GET").map((call) => ({ path: call.path, body: call.body }))

describe("GET /api/fixes with Maintainerr", () => {
  it.effect("its planned deletions are fixes and Upcoming rows, soonest first, but what it excludes", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp((overrides) => recordedHome(routes, overrides), appReads.maintainerr)
      const list = yield* api.fixes.list({ query: {} })
      expect(list.unavailable).toEqual([])
      expect(list.items.map((fix) => [fix.id, fix.service, fix.title, fix.reason])).toEqual([
        ["deletion-maintainerr-4", "maintainerr", "Severance S01", "Unwatched seasons"],
        ["deletion-maintainerr-3", "maintainerr", "Severance S02", "Unwatched seasons"],
        // Up is excluded: it stays in the collection, and stays in the library.
        ["deletion-maintainerr-2", "maintainerr", "Cars 2", "Unwatched movies"]
      ])
      expect(list.items[0]).toMatchObject({
        kind: "plannedDeletion",
        actions: ["keep", "letGo"],
        deletion: { deletesAt: at("2027-01-05T00:00:00Z"), exact: false, operation: "delete" }
      })
      const upcoming = yield* api.upcoming.list({ query: {} })
      expect(upcoming.items.map((item) => [item.id, item.service, item.kind, item.earliest])).toEqual([
        ["deletion-maintainerr-4", "maintainerr", "plannedDeletion", true],
        ["deletion-maintainerr-3", "maintainerr", "plannedDeletion", true],
        ["deletion-maintainerr-2", "maintainerr", "plannedDeletion", true]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Keep excludes the media from every rule, and the fix goes once Maintainerr lists the exclusion", () =>
    Effect.gen(function*() {
      let excluded = false
      const answer = () =>
        recordedHome(routes, {
          "maintainerr POST /api/rules/exclusion": () => {
            excluded = true
            return { status: 201, json: { code: 1, result: "Success", message: "Success" } }
          },
          "maintainerr GET /api/collections/exclusions/1/content/1": () => ({
            json: excluded
              ? {
                totalSize: 2,
                items: [{ mediaServerId: "da0fc1174d13ffeaa79c09237a233aca" }, {
                  mediaServerId: "c59920328aa8161ef5cd8a0cd7eeb2dc"
                }]
              }
              : fixture("maintainerr/exclusions-movies.json")
          })
        })
      const { api, home } = yield* setUp(answer, appReads.maintainerr)
      yield* api.fixes.list({ query: {} })
      yield* api.fixes.keep({ params: { id: "deletion-maintainerr-2" } })
      expect(writes(home)).toEqual([{
        path: "/api/rules/exclusion",
        body: { mediaId: "c59920328aa8161ef5cd8a0cd7eeb2dc" }
      }])
      const after = yield* api.fixes.list({ query: {} })
      expect(after.items.map((fix) => fix.id)).toEqual(["deletion-maintainerr-4", "deletion-maintainerr-3"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Keep fails in words when Maintainerr answers 201 without excluding", () =>
    Effect.gen(function*() {
      const answer = () =>
        recordedHome(routes, {
          "maintainerr POST /api/rules/exclusion": {
            status: 201,
            json: { code: 0, result: "Failed - no metadata", message: "Failed - no metadata" }
          }
        })
      const { api } = yield* setUp(answer, appReads.maintainerr)
      const failed = yield* Effect.flip(api.fixes.keep({ params: { id: "deletion-maintainerr-2" } }))
      expect(failed).toMatchObject({ _tag: "FixFailed", message: "Maintainerr didn't exclude it" })
      expect((yield* api.fixes.list({ query: {} })).items.map((fix) => fix.id)).toContain("deletion-maintainerr-2")
    }).pipe(Effect.provide(TestApp)))

  it.effect("a collection Maintainerr doesn't answer for: nothing is planned from half a reading, and it is said down", () =>
    Effect.gen(function*() {
      const answer = () =>
        recordedHome(routes, {
          "maintainerr GET /api/collections/exclusions/1/content/1": { failed: "unreachable" }
        })
      const { api } = yield* setUp(answer, appReads.maintainerr)
      const list = yield* api.fixes.list({ query: {} })
      expect(list.items).toEqual([])
      expect(list.unavailable).toEqual(["maintainerr"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Maintainerr silent: Upcoming keeps what it planned, and says since when it hasn't answered", () =>
    Effect.gen(function*() {
      let silent = false
      const answer = () =>
        silent
          ? recordedHome({}, { "maintainerr GET /api/collections": { failed: "unreachable" } })
          : recordedHome(routes)
      const { api } = yield* setUp(answer, appReads.maintainerr)
      const before = (yield* api.upcoming.list({ query: {} })).items.map((item) => item.id)
      expect(before).toHaveLength(3)

      silent = true
      yield* TestClock.adjust(workedOutEveryMs)
      const upcoming = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(upcoming.unavailable).toEqual(["maintainerr"])
      expect(upcoming.unavailableSince).toEqual([{ service: "maintainerr", since: (now + workedOutEveryMs) / 1000 }])
      expect(upcoming.items.map((item) => item.id)).toEqual(before)

      // Back: what it says now, and it is no longer said silent.
      silent = false
      yield* TestClock.adjust(workedOutEveryMs)
      const back = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(back).toMatchObject({ unavailable: [], unavailableSince: [] })
      expect(back.items.map((item) => item.id)).toEqual(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("no collection: nothing planned, and Maintainerr answered", () =>
    Effect.gen(function*() {
      const answer = () => recordedHome(routes, { "maintainerr GET /api/collections": { json: [] } })
      const { api, home } = yield* setUp(answer, appReads.maintainerr)
      const list = yield* api.fixes.list({ query: {} })
      expect(list).toMatchObject({ items: [], unavailable: [] })
      expect(home.calls.map((call) => call.path)).toEqual(["/api/collections"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before Maintainerr reads none of it: a service it doesn't know would fail its whole answer", () =>
    Effect.gen(function*() {
      const answer = () => recordedHome(routes, { "maintainerr GET /api/collections": { failed: "unreachable" } })
      const { api } = yield* setUp(answer)
      const list = yield* api.fixes.list({ query: { unavailable: "since" } })
      expect(list).toMatchObject({ items: [], unavailable: [], unavailableSince: [] })
      const upcoming = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(upcoming).toMatchObject({ items: [], unavailable: [], unavailableSince: [] })
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before sees no row of Maintainerr's in Upcoming either", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp((overrides) => recordedHome(routes, overrides))
      expect((yield* api.fixes.list({ query: {} })).items).toEqual([])
      expect((yield* api.upcoming.list({ query: {} })).items).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
