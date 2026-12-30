import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, FixFailed, PlannedDeletionServiceName, QuaiApi } from "@quai/api"
import type { Planned } from "@quai/domain/fixes/PlannedDeletion.ts"
import { plannedDeletionServices } from "@quai/domain/fixes/plannedDeletionServices.ts"
import { workedOutEveryMs } from "@quai/domain/fixes/WorkedOut.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { readServiceTile } from "@quai/domain/services/ServiceFigures.ts"
import { Effect, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { afterEach, vi } from "vitest"
import { makeFakeHome, recordedHome } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

const now = Date.parse("2026-12-23T12:00:00Z")
const inDays = (days: number) => now / 1000 + days * 86_400

const plannedMovie = (id: number, title: string, deletesAt: number): Planned => ({
  service: "maintainerr",
  id,
  title,
  media: "movie",
  scope: "whole",
  sizeBytes: 1_000,
  reason: "Unwatched",
  deletesAt,
  exact: true,
  operation: "delete"
})

/**
 * A service that plans deletions in an API of its own, neither Reclaimerr's nor Maintainerr's, in
 * Maintainerr's place: the names a home can reach are the contract's.
 */
const makeFakeService = () => {
  const fakeService = {
    answers: true,
    planned: [plannedMovie(7, "Up", inDays(2)), plannedMovie(8, "Cars 2", inDays(30))],
    kept: [] as Array<number>
  }
  vi.spyOn(plannedDeletionServices.maintainerr, "planned").mockImplementation(() =>
    Effect.sync(() => fakeService.answers ? Option.some(fakeService.planned) : Option.none())
  )
  vi.spyOn(plannedDeletionServices.maintainerr, "keep").mockImplementation((_reads, { deletionId }) =>
    deletionId === 8
      ? Effect.fail(new FixFailed({ message: "It won't" }))
      : Effect.sync(() => {
        fakeService.kept.push(deletionId)
        fakeService.planned = fakeService.planned.filter((planned) => planned.id !== deletionId)
      })
  )
  return fakeService
}

afterEach(() => {
  vi.restoreAllMocks()
})

const setUp = (services: ReadonlyArray<PlannedDeletionServiceName> = ["maintainerr"]) =>
  Effect.gen(function*() {
    yield* TestClock.setTime(now)
    const fakeService = makeFakeService()
    const home = yield* makeFakeHome({
      services,
      answer: recordedHome({
        "reclaimerr GET /api/v1/candidates": "reclaimerr/candidates.json",
        "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates": "reclaimerr/deletion-task.json"
      })
    })
    yield* home.connect
    const { console } = yield* HttpApiTest.groups(QuaiApi, ["console"])
    const qr = yield* console.createPairingCode({ payload: { serverUrls: [] } })
    const { devices } = yield* HttpApiTest.groups(QuaiApi, ["devices"])
    const { token } = yield* devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["fixes", "upcoming"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.setHeader(
          HttpClientRequest.bearerToken(request, token),
          appReadsHeader,
          appReads.maintainerr
        ))))
    )
    return { home, api, fakeService }
  })

describe("the services that plan deletions", () => {
  it("each is listed under its own name, in the contract's order", () => {
    expect(Object.entries(plannedDeletionServices).map(([name, { service }]) => [name, service]))
      .toEqual(PlannedDeletionServiceName.literals.map((name) => [name, name]))
  })

  it.effect("To fix, Upcoming and the service tile show what the service says through the interface", () =>
    Effect.gen(function*() {
      const { api, home } = yield* setUp()
      const ids = ["deletion-maintainerr-7", "deletion-maintainerr-8"]
      expect((yield* api.fixes.list({ query: {} })).items.map((fix) => fix.id)).toEqual(ids)
      expect((yield* api.upcoming.list({ query: {} })).items.map((item) => item.id)).toEqual(ids)
      expect(home.calls).toEqual([])
      expect(yield* readServiceTile("maintainerr", yield* HomeReads)).toEqual({
        figures: [{ what: "going", count: 2 }, { what: "next", at: inDays(2) * 1000 }, {
          what: "toWinBack",
          bytes: 2_000
        }]
      })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Keep asks the service the deletion is of, and its refusal is the fix's", () =>
    Effect.gen(function*() {
      const { api, fakeService, home } = yield* setUp()
      yield* api.fixes.keep({ params: { id: "deletion-maintainerr-7" } })
      expect(fakeService.kept).toEqual([7])
      expect(yield* Effect.flip(api.fixes.keep({ params: { id: "deletion-maintainerr-8" } })))
        .toMatchObject({ _tag: "FixFailed", message: "It won't" })
      expect((yield* api.fixes.list({ query: {} })).items.map((fix) => fix.id)).toEqual(["deletion-maintainerr-8"])
      expect(home.calls).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("two services: what goes first comes first, and the silent one alone is said so, its plans kept", () =>
    Effect.gen(function*() {
      const { api, fakeService } = yield* setUp(["maintainerr", "reclaimerr"])
      const before = (yield* api.fixes.list({ query: {} })).items
      expect(new Set(before.map((fix) => fix.service))).toEqual(new Set(["reclaimerr", "maintainerr"]))
      const goesAt = before.map((fix) => fix.deletion?.deletesAt ?? 0)
      expect(goesAt).toEqual([...goesAt].sort((left, right) => left - right))

      fakeService.answers = false
      yield* TestClock.adjust(workedOutEveryMs)
      const fixes = yield* api.fixes.list({ query: {} })
      expect(fixes.unavailable).toEqual(["maintainerr"])
      expect(fixes.items.map((fix) => fix.id)).toEqual(before.map((fix) => fix.id))
      const upcoming = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(upcoming.unavailable).toEqual(["maintainerr"])
      expect(upcoming.unavailableSince).toEqual([{ service: "maintainerr", since: (now + workedOutEveryMs) / 1000 }])
    }).pipe(Effect.provide(TestApp)))
})
