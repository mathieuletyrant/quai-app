import { describe, expect, it } from "@effect/vitest"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import {
  historyEverySeconds,
  HistoryPage,
  historyRead,
  type HistoryRecord,
  historyWatchId,
  readsHistory,
  releaseOf,
  webhookEventOf
} from "@quai/domain/integrations/arrHistory.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"
import {
  radarr,
  radarrEvents,
  radarrHistoryEvents,
  radarrMoviesRead,
  RadarrWebhook
} from "@quai/domain/integrations/radarr.ts"
import {
  sonarr,
  sonarrEvents,
  sonarrHistoryEvents,
  sonarrSeriesRead,
  SonarrWebhook
} from "@quai/domain/integrations/sonarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Effect, Layer, Option, Schema } from "effect"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloud, makeFakeHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { ctx } from "./clients.ts"

const rowsOf = (path: string): ReadonlyArray<HistoryRecord> =>
  Schema.decodeUnknownSync(HistoryPage)(fixture(path)).records
const radarrRows = rowsOf("radarr/history.json")
const sonarrRows = rowsOf("sonarr/history.json")
const only = (rows: ReadonlyArray<HistoryRecord>, eventType: string) =>
  rows.filter((row) => row.eventType === eventType)

const layer = cloud(Layer.effect(Integrations, Effect.all([radarr, sonarr])))
  .pipe(Layer.provide(Layer.effect(Apns, makeApns(null))))

const pairIphone = Effect.gen(function*() {
  const devices = yield* Devices
  const { code } = yield* devices.createPairingCode
  return Option.getOrThrow(yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development" })).deviceId
})

const steps = Effect.gen(function*() {
  const flows = yield* (yield* FlowStore).all
  const { activities } = yield* (yield* Activities).snapshot
  return [...activities.values()].map((activity) => [
    activity.title,
    flows.find((flow) => flow.id === activity.flowId)?.steps[activity.stepIndex]?.id
  ])
})

const page = (records: ReadonlyArray<unknown>) => ({ page: 1, pageSize: 100, records })
const recordsOf = (path: string) =>
  (fixture(path) as { readonly records: ReadonlyArray<{ eventType: string }> }).records

describe("a history row, as the webhook it stands for", () => {
  it("a grab and an import are followed, nothing else is", () => {
    expect(radarrRows.map(webhookEventOf)).toEqual([undefined, "Download", "Grab", "Grab"])
    expect(sonarrRows.map(webhookEventOf)).toEqual(["Download", "Grab", "Grab", "Grab", undefined])
  })

  it("its release: the indexer, the name and the quality the row has, nothing made up", () => {
    expect(releaseOf(only(radarrRows, "grabbed")[0]!)).toEqual({
      indexer: "C411 (Prowlarr)",
      releaseTitle: "Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED",
      quality: "Bluray-1080p"
    })
    expect(releaseOf({ id: 1, date: "2026-12-21T15:00:00Z", eventType: "grabbed", data: null, sourceTitle: null }))
      .toEqual({})
  })

  it("the path asks each service for its titles, the newest rows first", () => {
    expect(historyRead("radarr").path).toBe(
      "/api/v3/history?page=1&pageSize=100&sortKey=date&sortDirection=descending&includeMovie=true"
    )
    expect(historyRead("sonarr").path).toBe(
      "/api/v3/history?page=1&pageSize=100&sortKey=date&sortDirection=descending&includeSeries=true&includeEpisode=true"
    )
  })
})

describe("Radarr's history, read in place of its webhook", () => {
  it.effect("a grab and an import are the events its webhook sends, word for word", () =>
    Effect.gen(function*() {
      const decode = Schema.decodeUnknownEffect(RadarrWebhook)
      const grab = radarrEvents(yield* decode(fixture("radarr/grab.json")))
      const imported = radarrEvents(yield* decode(fixture("radarr/download.json")))
      // Oldest first, as the feed hands them: the grab, then the import.
      const events = radarrHistoryEvents([...radarrRows].reverse())
      // A grab whose movie is gone from Radarr comes without it: nothing to follow.
      expect(events.map((event) => [event.type, event.subject?.title])).toEqual([
        ["media.grabbed", "Dune: Part Two"],
        ["media.imported", "Dune: Part Two"]
      ])
      expect(events[0]).toEqual(grab[0])
      expect(events[1]?.subject).toEqual(imported[0]?.subject)
    }))

  it("nothing from no row, from a row with no download, from a kind Quai doesn't follow", () => {
    expect(radarrHistoryEvents([])).toEqual([])
    expect(radarrHistoryEvents(only(radarrRows, "movieFileRenamed"))).toEqual([])
    const grab = only(radarrRows, "grabbed")[0]!
    expect(radarrHistoryEvents([{ ...grab, downloadId: null }, { ...grab, downloadId: "" }])).toEqual([])
  })
})

describe("Sonarr's history, read in place of its webhook", () => {
  it.effect("a row per episode: one download's rows are one grab, as its webhook names them at once", () =>
    Effect.gen(function*() {
      const webhook = sonarrEvents(yield* Schema.decodeUnknownEffect(SonarrWebhook)(fixture("sonarr/grab.json")))
      const events = sonarrHistoryEvents([...sonarrRows].reverse())
      expect(events.map((event) => [event.type, event.subject?.title, event.downloadId])).toEqual([
        // A season pack: its two episodes, one activity.
        ["media.grabbed", "Severance · S02", "b2c3d4e5f60718293a4b5c6d7e8f9012345678a1"],
        ["media.grabbed", "Severance · S02E03", "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"],
        ["media.imported", "Severance · S02E03", undefined]
      ])
      expect(events[1]).toEqual(webhook[0])
      // The import is the same download's: the same subject, so the same activity moves on.
      expect(events[2]?.subject?.key).toBe(events[1]?.subject?.key)
    }))

  it("nothing from no row, nor from a row with no download or of a kind Quai doesn't follow", () => {
    expect(sonarrHistoryEvents([])).toEqual([])
    expect(sonarrHistoryEvents(only(sonarrRows, "episodeFileDeleted"))).toEqual([])
    expect(sonarrHistoryEvents(only(sonarrRows, "grabbed").map(({ downloadId: _, ...row }) => row))).toEqual([])
  })
})

describe("when the history is read", () => {
  const media = ctx([], ["radarr", "sonarr"])

  it("only for a service with no webhook to Quai Home, while a flow follows downloads", () => {
    expect(media.flows.map((flow) => flow.subject)).toEqual(["media"])
    expect(readsHistory(media, "radarr")).toBe(false)
    expect(readsHistory({ ...media, noWebhook: [] }, "radarr")).toBe(false)
    expect(readsHistory({ ...media, noWebhook: ["sonarr"] }, "radarr")).toBe(false)
    expect(readsHistory({ ...media, noWebhook: ["sonarr"] }, "sonarr")).toBe(true)
    const missing = { ...media, noWebhook: ["radarr" as const] }
    // Its download flow off, or no flow at all: nothing would show what the history says.
    expect(readsHistory({ ...missing, flows: media.flows.map((flow) => ({ ...flow, enabled: false })) }, "radarr"))
      .toBe(false)
    expect(readsHistory({ ...missing, flows: [] }, "radarr")).toBe(false)
  })

  it.effect("no webhook: a history that changed forgets what was read of its service, as a webhook does", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: () => ({ json: [] })
      })
      yield* home.connect
      yield* pairIphone
      yield* (yield* Hub).sync
      yield* home.webhookSetup("radarr", "QUAI_INTERNAL_URL isn't set")
      const reads = yield* HomeReads
      yield* reads.all({ movies: radarrMoviesRead, series: sonarrSeriesRead })
      yield* home.snapshot(historyWatchId("radarr"), page(recordsOf("radarr/history.json")))
      const before = home.calls.length
      // The movies are read again, kept 10 minutes otherwise; Sonarr's series are still kept.
      yield* reads.all({ movies: radarrMoviesRead, series: sonarrSeriesRead })
      expect(home.calls.slice(before).map((call) => `${call.service} ${call.path}`)).toContain("radarr /api/v3/movie")
      expect(home.calls.slice(before).map((call) => call.service)).not.toContain("sonarr")
    }).pipe(Effect.provide(layer)))

  it.effect("no webhook: the history is watched every minute, and a grab found there starts the activity", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      yield* home.connect
      yield* pairIphone
      const hub = yield* Hub
      yield* hub.sync
      const watched = () => home.state.watches.filter((watch) => watch.id.startsWith("history:"))
      // Nothing said of the webhooks yet, then both set up: the webhook is the way in.
      expect(watched()).toEqual([])
      yield* home.webhookSetup("radarr")
      yield* home.webhookSetup("sonarr")
      expect(watched()).toEqual([])

      yield* home.webhookSetup("radarr", "QUAI_INTERNAL_URL isn't set")
      expect(watched()).toEqual([{
        id: "history:radarr",
        service: "radarr",
        path: historyRead("radarr").path,
        everySeconds: historyEverySeconds
      }])

      // The grab alone, as the first read finds it.
      const rows = recordsOf("radarr/history.json")
      yield* home.snapshot(historyWatchId("radarr"), page(rows.filter((row) => row.eventType === "grabbed")))
      expect(yield* steps).toEqual([["Dune: Part Two", "downloading"]])
      // Read again, the same rows: taken once.
      yield* home.snapshot(historyWatchId("radarr"), page([...rows.filter((row) => row.eventType === "grabbed")]))
      const grabbed = (yield* (yield* Journal).history({ limit: 50, kinds: ["media.grabbed"] })).entries
      expect(grabbed.map((entry) => [entry.source, entry.text])).toEqual([
        ["radarr", "Radarr grabbed a release of Dune: Part Two"]
      ])
      // Its import shows up at the top of the page: the activity moves on.
      yield* home.snapshot(historyWatchId("radarr"), page(rows))
      expect(yield* steps).toEqual([["Dune: Part Two", "importing"]])

      // An answer Quai can't read, or a failure: nothing happens, nothing breaks.
      yield* home.snapshot(historyWatchId("radarr"), "<html>", 502)
      yield* home.snapshot(historyWatchId("radarr"), { records: "none" })
      yield* home.snapshot(historyWatchId("radarr"), page([]))
      expect(yield* steps).toEqual([["Dune: Part Two", "importing"]])

      // The webhook is set up after all: the history is left alone.
      yield* home.webhookSetup("radarr")
      expect(watched()).toEqual([])
    }).pipe(Effect.provide(layer)))

  it.effect("Sonarr without its webhook: each download of its history is its own activity", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "sonarr"] })
      yield* home.connect
      yield* pairIphone
      yield* home.webhookSetup("sonarr", "QUAI_INTERNAL_URL isn't set")
      expect(home.state.watches.map((watch) => watch.id)).toContain("history:sonarr")
      expect(home.state.watches.map((watch) => watch.id)).not.toContain("history:radarr")
      yield* home.snapshot(historyWatchId("sonarr"), fixture("sonarr/history.json"))
      expect((yield* steps).sort()).toEqual([["Severance · S02", "downloading"], ["Severance · S02E03", "importing"]])
    }).pipe(Effect.provide(layer)))

  it.effect("no flow follows downloads: the history isn't read, webhook or not", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const iphone = yield* pairIphone
      yield* (yield* FlowStore).remove(iphone, "download")
      yield* home.webhookSetup("radarr", "QUAI_INTERNAL_URL isn't set")
      expect(home.state.watches.filter((watch) => watch.id.startsWith("history:"))).toEqual([])
    }).pipe(Effect.provide(layer)))
})
