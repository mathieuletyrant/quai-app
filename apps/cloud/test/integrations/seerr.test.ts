import { describe, expect, it } from "@effect/vitest"
import { builtInFlows, defaultAlertSettings, DeviceAuth, inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import type { DeviceId } from "@quai/api"
import { ActionRunner } from "@quai/domain/flows/ActionRunner.ts"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { TestRunner } from "@quai/domain/flows/TestRunner.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"
import {
  decodeSeerrWebhook,
  pendingWatchId,
  requestDetail,
  requesterOf,
  seerrEvents,
  SeerrRequestPage,
  seerrUsers,
  splitSubject,
  toMediaRequest,
  waiting
} from "@quai/domain/integrations/seerr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Requests, requestsKeptMs } from "@quai/domain/requests/Requests.ts"
import { Effect, Exit, Layer, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloudLive, type FakeHomeOptions, makeFakeHome, recordedHome, settle } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp, testAppDroppingOn } from "../testApp.ts"

/** An iPhone: the flows here are no iPhone's, which any iPhone may act on. */
const anyIphone = "iphone-1" as DeviceId

const now = Date.parse("2026-11-20T10:00:00Z")
const services = ["radarr", "sonarr", "qbittorrent", "jellyfin", "seerr"] as const

const webhookEvents = (name: string) => Effect.map(decodeSeerrWebhook(fixture(`seerr/${name}.json`)), seerrEvents)

/** Quai Home answering from the recordings: the pending list, the titles, and request 12 as `request12`. */
const seerrAnswers = (state: { request12: "pending" | "approved" | "gone"; pending: ReadonlyArray<number> }) => {
  const page = fixture("seerr/requests-pending.json") as { results: Array<{ id: number }> }
  return recordedHome({
    "seerr GET /api/v1/request": () => ({
      json: { ...page, results: page.results.filter((request) => state.pending.includes(request.id)) }
    }),
    "seerr GET /api/v1/request/12": () =>
      state.request12 === "gone"
        ? { status: 404, json: { message: "Request not found." } }
        : { json: state.request12 === "approved" ? fixture("seerr/request-approved.json") : page.results[0] },
    "seerr GET /api/v1/movie/516729": "seerr/movie.json",
    "seerr GET /api/v1/tv/95396": "seerr/tv.json",
    "seerr POST /api/v1/request/12/approve": "seerr/request-approved.json",
    "seerr POST /api/v1/request/12/decline": "seerr/request-approved.json"
  })
}

const engine = cloudLive.pipe(Layer.provide(Layer.effect(Apns, makeApns(null))))
const running = Effect.gen(function*() {
  return [...(yield* (yield* Activities).snapshot).activities.values()]
})

describe("Seerr requests", () => {
  it.effect("reads its notifications: pending starts, approved and declined follow; auto-approved, a test: nothing", () =>
    Effect.gen(function*() {
      const [pending] = yield* webhookEvents("webhook-pending")
      expect(pending).toEqual({
        type: "request.pending",
        subject: {
          kind: "request",
          key: "request:12",
          title: "Paddington in Peru",
          mediaType: "movie",
          requester: "Julie"
        },
        values: { detail: "Julie · Movie · 2024" }
      })
      expect((yield* webhookEvents("webhook-approved")).map((event) => event.type)).toEqual(["request.approved"])
      expect((yield* webhookEvents("webhook-declined")).map((event) => [event.type, event.values?.detail])).toEqual([[
        "request.declined",
        "Declined"
      ]])
      expect(yield* webhookEvents("webhook-auto-approved")).toEqual([])
      expect(yield* webhookEvents("webhook-test")).toEqual([])
    }))

  it("lists only what waits, with its title, requester, seasons and poster", () => {
    const page = Schema.decodeUnknownSync(SeerrRequestPage)(fixture("seerr/requests-pending.json"))
    const autoApproved = { ...page.results[0]!, id: 14, status: 2 }
    expect(waiting([...page.results, autoApproved]).map((request) => request.id)).toEqual([12, 13])
    expect(
      toMediaRequest(page.results[1]!, {
        title: "Severance",
        year: 2022,
        posterUrl: "https://image.tmdb.org/t/p/w342/p.jpg"
      })
    ).toEqual({
      id: 13,
      kind: "series",
      tmdbId: 95396,
      title: "Severance",
      year: 2022,
      posterUrl: "https://image.tmdb.org/t/p/w342/p.jpg",
      requester: "Julie",
      requestedAt: Date.parse("2026-11-20T08:05:00.000Z") / 1000,
      seasons: [1, 2],
      is4k: false
    })
    expect(requestDetail("Julie", "series", { seasons: [1, 2, 3], is4k: true })).toEqual("Julie · Series · S1–3 · 4K")
    expect(requestDetail("Julie", "series", { seasons: [1, 3] })).toEqual("Julie · Series · 2 seasons")
    expect(splitSubject("Paddington in Peru (2024)")).toEqual({ title: "Paddington in Peru", year: 2024 })
    expect(splitSubject("Severance")).toEqual({ title: "Severance" })
  })

  it("a request in French: a movie or a series, its seasons, and someone when Seerr names no one", () => {
    const french = (detail: string) => inLanguage(detail, "fr")
    expect(french(requestDetail("Julie", "movie", { year: 2024 }))).toBe("Julie · Film · 2024")
    expect(french(requestDetail("Julie", "series", { seasons: [1, 2, 3], is4k: true }))).toBe(
      "Julie · Série · S1–3 · 4K"
    )
    expect(french(requestDetail("Julie", "series", { seasons: [1, 3] }))).toBe("Julie · Série · 2 saisons")
    const unnamed = requesterOf({ id: 1, status: 1, media: { tmdbId: 1 } })
    expect(inLanguage(unnamed, "en")).toBe("Someone")
    expect(french(unnamed)).toBe("Quelqu'un")
    expect(inLanguageDeep(seerrUsers({ results: [{ id: 7 }, { id: 8, displayName: "Sam" }] }), "fr")).toEqual([
      { id: 7, name: "Utilisateur 7" },
      { id: 8, name: "Sam" }
    ])
  })

  it.effect("a request declined, in French", () =>
    Effect.gen(function*() {
      const [declined] = yield* webhookEvents("webhook-declined")
      expect(inLanguage(declined?.values?.detail ?? "", "fr")).toBe("Refusée")
    }))

  it.effect("a pending request starts one activity with Approve and Decline; an auto-approved one starts nothing", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [] }) })
      yield* home.connect
      expect(home.watch(pendingWatchId)).toMatchObject({ service: "seerr", everySeconds: 60 })

      yield* home.webhook("seerr", fixture("seerr/webhook-auto-approved.json"))
      expect(yield* running).toEqual([])

      yield* home.webhook("seerr", fixture("seerr/webhook-pending.json"))
      const [activity] = yield* running
      expect(activity).toMatchObject({
        key: "request|request:12",
        title: "Paddington in Peru",
        stepIndex: 0,
        values: { detail: "Julie · Movie · 2024" }
      })

      // Approved in Seerr: the last step ends it.
      yield* home.webhook("seerr", fixture("seerr/webhook-approved.json"))
      const [approved] = yield* running
      expect(approved).toMatchObject({ stepIndex: 1, tone: "done" })
      expect(approved!.endedAt).not.toBeNull()
    }).pipe(Effect.provide(engine)))

  it.effect("declined ends it where it is, saying so", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [] }) })
      yield* home.connect
      yield* home.webhook("seerr", fixture("seerr/webhook-pending.json"))
      yield* home.webhook("seerr", fixture("seerr/webhook-declined.json"))
      const [declined] = yield* running
      expect(declined).toMatchObject({ stepIndex: 0, tone: "done", values: { detail: "Declined" } })
      expect(declined!.endedAt).not.toBeNull()
    }).pipe(Effect.provide(engine)))

  it.effect("without the webhook, the poll finds what waits, and what was approved or deleted meanwhile", () =>
    Effect.gen(function*() {
      const state = {
        request12: "pending" as "pending" | "approved" | "gone",
        pending: [12, 13] as ReadonlyArray<number>
      }
      const home = yield* makeFakeHome({ services, answer: seerrAnswers(state) })
      yield* home.connect
      const page = fixture("seerr/requests-pending.json") as { results: Array<{ id: number }> }
      yield* home.snapshot(pendingWatchId, page)
      expect((yield* running).map((activity) => [activity.subjectKey, activity.title, activity.values.detail])).toEqual(
        [
          ["request:12", "Paddington in Peru", "Julie · Movie · 2024"],
          ["request:13", "Severance", "Julie · Series · 2022 · S1–2"]
        ]
      )
      // The same list again (a restarted Cloud's first read): nothing new, nothing written.
      const writes = home.received.filter((message) => message._tag === "StorePut").length
      yield* home.snapshot(pendingWatchId, { ...page, pageInfo: { page: 1 } })
      expect(home.received.filter((message) => message._tag === "StorePut").length).toBe(writes)

      // Request 12 approved in Seerr's own page, 13 deleted.
      state.request12 = "approved"
      yield* home.snapshot(pendingWatchId, { ...page, results: [] })
      const calls = home.calls.map((call) => `${call.method} ${call.path}`)
      expect(calls).toContain("GET /api/v1/request/12")
      expect(calls).toContain("GET /api/v1/request/13")
      expect(
        (yield* running).map((
          activity
        ) => [activity.subjectKey, activity.stepIndex, activity.endedAt !== null, activity.values.detail])
      ).toEqual([
        ["request:12", 1, true, "Julie"],
        ["request:13", 0, true, "Removed"]
      ])
      expect((yield* running).map((activity) => inLanguage(activity.values.detail ?? "", "fr"))).toEqual([
        "Julie",
        "Retirée"
      ])
    }).pipe(Effect.provide(engine)))

  it.effect("a request pending for days keeps its one activity: never forgotten, never started again", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [12, 13] }) })
      yield* home.connect
      const page = fixture("seerr/requests-pending.json") as { results: Array<{ id: number }> }
      yield* home.snapshot(pendingWatchId, page)
      const before = yield* running
      expect(before.map((activity) => activity.subjectKey)).toEqual(["request:12", "request:13"])
      const hub = yield* Hub
      for (let day = 0; day < 3; day++) {
        yield* TestClock.adjust("25 hours")
        yield* hub.beat
        yield* home.snapshot(pendingWatchId, { ...page, pageInfo: { page: day } })
      }
      const after = yield* running
      expect(after.map((activity) => [activity.subjectKey, activity.enteredAt, activity.endedAt])).toEqual(
        before.map((activity) => [activity.subjectKey, activity.enteredAt, null])
      )
    }).pipe(Effect.provide(engine)))

  it.effect("only the requests a flow's filter takes start it, and the others aren't sent again at each poll", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [12, 13] }) })
      yield* home.connect
      const request = builtInFlows.find((flow) => flow.id === "request")!
      const series = { ...request, filter: { mediaType: "series" as const } }
      const integration = (yield* Integrations).find((candidate) => candidate.service === "seerr")!
      const watch = { id: pendingWatchId, service: "seerr" as const, path: "/api/v1/request", everySeconds: 60 }
      const events = yield* integration.watcher!.read(
        { watch, status: 200, body: JSON.stringify(fixture("seerr/requests-pending.json")) },
        { flows: [series], running: [], services, now, timeZone: "UTC", alerts: defaultAlertSettings, gone: [] }
      )
      expect(events.map((event) => event.subject?.key)).toEqual(["request:13"])
    }).pipe(Effect.provide(engine)))

  it.effect("Approve on the Live Activity approves it in Seerr, and has Quai Home read the requests again", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [12] }) })
      yield* home.connect
      yield* home.webhook("seerr", fixture("seerr/webhook-pending.json"))
      const before = home.received.filter((message) => message._tag === "SetWatches").length
      yield* (yield* ActionRunner).run(anyIphone, "request|request:12", "request.approve")
      yield* settle
      expect(home.calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body])).toEqual([[
        "/api/v1/request/12/approve",
        undefined
      ]])
      expect(home.received.filter((message) => message._tag === "SetWatches").length).toBe(before + 1)
      // Nothing to approve on an approved request.
      yield* home.webhook("seerr", fixture("seerr/webhook-approved.json"))
      const refused = yield* Effect.exit((yield* ActionRunner).run(anyIphone, "request|request:12", "request.decline"))
      expect(Exit.isFailure(refused)).toBe(true)
    }).pipe(Effect.provide(ActionRunner.layer.pipe(Layer.provide(TestRunner.layer), Layer.provideMerge(engine)))))

  it.effect("Approve on the Live Activity refuses a request decided in Seerr meanwhile, and writes nothing", () =>
    Effect.gen(function*() {
      const state = { request12: "pending" as "pending" | "approved" | "gone", pending: [12] as ReadonlyArray<number> }
      const home = yield* makeFakeHome({ services, answer: seerrAnswers(state) })
      yield* home.connect
      yield* home.webhook("seerr", fixture("seerr/webhook-pending.json"))
      // Approved on Seerr's own page, its notification not here yet: the activity still offers Approve.
      state.request12 = "approved"
      const approved = yield* Effect.flip((yield* ActionRunner).run(anyIphone, "request|request:12", "request.approve"))
      expect(approved).toMatchObject({
        _tag: "InvalidAction",
        message: "This request was already approved, declined or removed."
      })
      expect(inLanguage(approved.message, "fr")).toBe("Cette demande a déjà été approuvée, refusée ou retirée.")
      state.request12 = "gone"
      const deleted = yield* Effect.flip((yield* ActionRunner).run(anyIphone, "request|request:12", "request.decline"))
      expect(deleted).toMatchObject({ _tag: "InvalidAction" })
      expect(home.calls.filter((call) => call.method === "POST")).toEqual([])
    }).pipe(Effect.provide(ActionRunner.layer.pipe(Layer.provide(TestRunner.layer), Layer.provideMerge(engine)))))
})

describe("requests routes", () => {
  const iphone = { name: "iPhone", apnsEnvironment: "development" as const }
  const setUp = (options: FakeHomeOptions) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome(options)
      yield* home.connect
      const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
      const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { ...iphone, code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      return { home, api: api.requests }
    })

  it.effect("lists the pending requests, oldest first, with posters", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: seerrAnswers({ request12: "pending", pending: [12, 13] }) })
      const list = yield* api.list({ query: {} })
      expect(list.status).toBe("ok")
      expect(list.items.map((request) => [request.id, request.title, request.year, request.kind, request.posterUrl]))
        .toEqual([
          [12, "Paddington in Peru", 2024, "movie", "https://image.tmdb.org/t/p/w342/1ffZAucqfvQu36x1C49XfOdjuOG.jpg"],
          [13, "Severance", 2022, "series", "https://image.tmdb.org/t/p/w342/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg"]
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("approves or declines one that still waits; one decided meanwhile is a 404", () =>
    Effect.gen(function*() {
      const state = { request12: "pending" as "pending" | "approved" | "gone", pending: [12] as ReadonlyArray<number> }
      const { home, api } = yield* setUp({ services, answer: seerrAnswers(state) })
      yield* api.approve({ params: { id: "12" } })
      yield* api.decline({ params: { id: "12" } })
      expect(home.calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
        "/api/v1/request/12/approve",
        "/api/v1/request/12/decline"
      ])
      state.request12 = "approved"
      expect((yield* Effect.flip(api.decline({ params: { id: "12" } })))._tag).toBe("NotFound")
      expect((yield* Effect.flip(api.approve({ params: { id: "x" } })))._tag).toBe("NotFound")
      expect(home.calls.filter((call) => call.method === "POST")).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the journal names a request decided by what the list said of it, by its number without it", () =>
    Effect.gen(function*() {
      const state = { request12: "pending" as "pending" | "approved" | "gone", pending: [12] as ReadonlyArray<number> }
      const { api } = yield* setUp({ services, answer: seerrAnswers(state) })
      yield* api.approve({ params: { id: "12" } })
      yield* api.decline({ params: { id: "12" } })
      const [listed] = (yield* api.list({ query: { read: "now" } })).items
      const { requester, title } = listed!
      yield* api.approve({ params: { id: "12" } })
      yield* api.decline({ params: { id: "12" } })
      const decided = (yield* (yield* Journal).since(undefined)).entries
        .filter((entry) => entry.kind === "request.approve" || entry.kind === "request.decline")
        .map((entry) => entry.text)
      expect(decided).toEqual([
        "Approved Seerr request #12",
        "Declined Seerr request #12",
        `Approved ${requester}'s request for ${title}`,
        `Declined ${requester}'s request for ${title}`
      ])
      expect(decided.map((text) => inLanguage(text, "fr"))).toEqual([
        "Demande Seerr #12 approuvée",
        "Demande Seerr #12 refusée",
        `Demande approuvée\u00a0: ${title}, demandé par ${requester}`,
        `Demande refusée\u00a0: ${title}, demandé par ${requester}`
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("says when Quai Home has no Seerr, or Seerr doesn't answer", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services: ["radarr"] })
      expect(yield* api.list({ query: {} })).toEqual({ items: [], status: "notConfigured" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr not answering: unavailable", () =>
    Effect.gen(function*() {
      const { api } = yield* setUp({ services, answer: () => ({ failed: "unreachable" }) })
      expect(yield* api.list({ query: {} })).toEqual({ items: [], status: "unavailable" })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a worked-out list: the same until its next working out, worked out again on a pull and after a decision", () =>
    Effect.gen(function*() {
      const state = { request12: "pending" as "pending" | "approved" | "gone", pending: [12] as ReadonlyArray<number> }
      const { api } = yield* setUp({ services, answer: seerrAnswers(state) })
      const ids = Effect.map(api.list({ query: {} }), (list) => list.items.map((request) => request.id))
      expect(yield* ids).toEqual([12])
      state.pending = [12, 13]
      expect(yield* ids).toEqual([12])
      expect((yield* api.list({ query: { read: "now" } })).items.map((request) => request.id)).toEqual([12, 13])
      // Approved here, it leaves the list at once.
      state.pending = [13]
      yield* api.approve({ params: { id: "12" } })
      expect(yield* ids).toEqual([13])
      // Approved in Seerr's own page: the next working out.
      state.pending = []
      expect(yield* ids).toEqual([13])
      yield* TestClock.adjust(requestsKeptMs)
      expect(yield* ids).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Approve on one decided in Seerr meanwhile is refused, and the list is worked out again all the same", () =>
    Effect.gen(function*() {
      const state = {
        request12: "pending" as "pending" | "approved" | "gone",
        pending: [12, 13] as ReadonlyArray<number>
      }
      const { api } = yield* setUp({ services, answer: seerrAnswers(state) })
      const ids = Effect.map(api.list({ query: {} }), (list) => list.items.map((request) => request.id))
      expect(yield* ids).toEqual([12, 13])
      // Approved in Seerr's own page: nothing is written by Quai, the action alone says the list is outdated.
      state.request12 = "approved"
      state.pending = [13]
      // Seerr's answers are kept a minute, the list two.
      yield* TestClock.adjust(60_000)
      expect(yield* ids).toEqual([12, 13])
      yield* Effect.flip(api.approve({ params: { id: "12" } }))
      expect(yield* ids).toEqual([13])
    }).pipe(Effect.provide(TestApp)))

  it.effect("one approved or declined on its Live Activity leaves the list at once too", () =>
    Effect.gen(function*() {
      const state = {
        request12: "pending" as "pending" | "approved" | "gone",
        pending: [12, 13] as ReadonlyArray<number>
      }
      const { api, home } = yield* setUp({ services, answer: seerrAnswers(state) })
      yield* home.webhook("seerr", fixture("seerr/webhook-pending.json"))
      const ids = Effect.map(api.list({ query: {} }), (list) => list.items.map((request) => request.id))
      expect(yield* ids).toEqual([12, 13])
      const seerr = (yield* Integrations).find((integration) => integration.service === "seerr")!
      const activity = (yield* running).find((one) => one.subjectKey === "request:12")!
      state.pending = [13]
      yield* seerr.actions["request.approve"]!(activity)
      expect(yield* ids).toEqual([13])
      // A button pressed on what isn't a request is refused in words, in each language.
      const refused = yield* Effect.flip(seerr.actions["request.approve"]!({ ...activity, subjectKey: "movie:tmdb:1" }))
      expect(refused.message).toEqual("Not a request.")
      expect(inLanguage(refused.message, "fr")).toBe("Ce n'est pas une demande.")
    }).pipe(Effect.provide(TestApp)))

  it.effect("Seerr silent keeps the requests it listed, with since when; without Seerr, nothing waits", () =>
    Effect.gen(function*() {
      const answers = seerrAnswers({ request12: "pending", pending: [12, 13] })
      const silent = { on: false }
      const { api } = yield* setUp({
        services,
        answer: (call) => silent.on ? { failed: "unreachable" } : answers(call)
      })
      expect((yield* api.list({ query: {} })).status).toBe("ok")
      silent.on = true
      yield* TestClock.adjust(requestsKeptMs)
      const kept = yield* api.list({ query: { unavailable: "since" } })
      expect([kept.status, kept.items.map((request) => request.id), kept.unavailableSince])
        .toEqual(["unavailable", [12, 13], Math.floor((now + requestsKeptMs) / 1000)])
      yield* TestClock.adjust(requestsKeptMs)
      // Still silent: since when it first was. An app that didn't ask gets no since.
      expect((yield* api.list({ query: { unavailable: "since" } })).unavailableSince).toBe(
        Math.floor((now + requestsKeptMs) / 1000)
      )
      expect((yield* api.list({ query: {} })).unavailableSince).toBeUndefined()
      silent.on = false
      const back = yield* api.list({ query: { read: "now", unavailable: "since" } })
      expect([back.status, back.unavailableSince]).toEqual(["ok", undefined])
    }).pipe(Effect.provide(TestApp)))
})

describe("requests when Quai Home goes offline mid-read", () => {
  it.effect("is HomeOffline (503), not Seerr unavailable or a Seerr failure", () =>
    Effect.gen(function*() {
      const requests = yield* Requests
      const home = yield* makeFakeHome({ services, answer: seerrAnswers({ request12: "pending", pending: [12] }) })
      yield* home.connect
      expect((yield* Effect.flip(requests.list()))._tag).toBe("HomeOffline")
      expect((yield* Effect.flip(requests.decide("12", "approve")))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(testAppDroppingOn("seerr GET /api/v1/request", "seerr GET /api/v1/request/12"))))
})
