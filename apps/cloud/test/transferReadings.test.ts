import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, type HomeProtocol, QuaiApi } from "@quai/api"
import { HomeDocuments, HomeError } from "@quai/domain/home/HomeLink.ts"
import {
  addedBy,
  addedSince,
  lastDayOf,
  shownHours,
  TransferReadings,
  withAdded
} from "@quai/domain/services/TransferReadings.ts"
import { hourMs } from "@quai/domain/storage/DiskReadings.ts"
import { Effect, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { makeFakeHome, recordedHome, type Recording, transmissionRoute, transmissionRpc } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const minutes = (count: number) => count * 60_000

describe("what a counter added", () => {
  it("the difference since the last read; one lower than before counts from zero again", () => {
    expect(addedSince(1000, 1500)).toBe(500)
    expect(addedSince(1000, 1000)).toBe(0)
    // Its client restarted: what it counts now is all since.
    expect(addedSince(1000, 300)).toBe(300)
  })

  it("nothing the first time, nor after more than an hour without a read", () => {
    const counted = { uploaded: 900, downloaded: 400 }
    expect(addedBy(undefined, hourMs, counted)).toEqual({ uploaded: 0, downloaded: 0 })
    expect(addedBy([0, 500, 100], hourMs, counted)).toEqual({ uploaded: 400, downloaded: 300 })
    expect(addedBy([0, 500, 100], hourMs + 1, counted)).toEqual({ uploaded: 0, downloaded: 0 })
  })
})

describe("a month of hours", () => {
  it("a first read of an hour keeps it, even at zero; what follows is added to it", () => {
    const first = withAdded({ hours: [] }, hourMs + minutes(5), 0, 0)
    expect(first).toEqual({ hours: [[hourMs, 0, 0]] })
    const second = withAdded(first!, hourMs + minutes(10), 300, 20)
    expect(second).toEqual({ hours: [[hourMs, 300, 20]] })
    expect(withAdded(second!, hourMs + minutes(15), 50, 0)).toEqual({ hours: [[hourMs, 350, 20]] })
    expect(withAdded(second!, 2 * hourMs, 7, 8)).toEqual({ hours: [[hourMs, 300, 20], [2 * hourMs, 7, 8]] })
  })

  it("a read of an hour before the last kept (the clock set back): added to that hour, not to the last", () => {
    const month = { hours: [[11 * hourMs, 5, 5], [13 * hourMs, 100, 0]] as const }
    // An hour already kept, before the last.
    expect(withAdded(month, 11 * hourMs + minutes(5), 7, 1)).toEqual({
      hours: [[11 * hourMs, 12, 6], [13 * hourMs, 100, 0]]
    })
    // An hour not kept yet, between two: in its place.
    expect(withAdded(month, 12 * hourMs, 7, 1)).toEqual({
      hours: [[11 * hourMs, 5, 5], [12 * hourMs, 7, 1], [13 * hourMs, 100, 0]]
    })
    expect(withAdded(month, 11 * hourMs, 0, 0)).toBeNull()
  })

  it("nothing added to an hour already kept: nothing to write", () => {
    expect(withAdded({ hours: [[hourMs, 300, 20]] }, hourMs + minutes(20), 0, 0)).toBeNull()
  })
})

describe("the last 24 hours", () => {
  it("oldest first, this hour last, an hour not kept at zero", () => {
    const now = 30 * hourMs + minutes(12)
    const hours = Option.getOrThrow(lastDayOf([{ hours: [[28 * hourMs, 5, 6], [30 * hourMs, 1, 2]] }], now))
    expect(hours).toHaveLength(shownHours)
    expect(hours[0]).toEqual({ at: 7 * hourMs, uploadedBytes: 0, downloadedBytes: 0 })
    expect(hours.slice(-3)).toEqual([
      { at: 28 * hourMs, uploadedBytes: 5, downloadedBytes: 6 },
      { at: 29 * hourMs, uploadedBytes: 0, downloadedBytes: 0 },
      { at: 30 * hourMs, uploadedBytes: 1, downloadedBytes: 2 }
    ])
  })

  it("over two months: the hours of both", () => {
    const hours = Option.getOrThrow(
      lastDayOf([{ hours: [[10 * hourMs, 1, 1]] }, { hours: [[30 * hourMs, 2, 2]] }], 30 * hourMs)
    )
    expect(hours.filter((hour) => hour.uploadedBytes > 0).map((hour) => hour.at)).toEqual([10 * hourMs, 30 * hourMs])
  })

  it("none while no hour of them was kept: never, or more than a day ago", () => {
    expect(Option.isNone(lastDayOf([{ hours: [] }], 30 * hourMs))).toBe(true)
    expect(Option.isNone(lastDayOf([{ hours: [[6 * hourMs, 9, 9]] }], 30 * hourMs))).toBe(true)
    // Kept at zero is kept: the tile draws its flat day.
    expect(Option.isSome(lastDayOf([{ hours: [[7 * hourMs, 0, 0]] }], 30 * hourMs))).toBe(true)
  })
})

describe("the transfer readings, on the tile", () => {
  /** A qBittorrent whose counters are what `counted` says when asked. */
  const qbittorrent = (counted: { up: number; down: number }): Readonly<Record<string, Recording>> => ({
    "qbittorrent GET /api/v2/transfer/info": () => ({
      json: { dl_info_speed: 0, up_info_speed: 228, dl_info_data: counted.down, up_info_data: counted.up }
    })
  })

  const phoneOn = (routes: Readonly<Record<string, Recording>>, services: ReadonlyArray<HomeProtocol.HomeService>) =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services, answer: recordedHome(routes) })
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["transfers"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      const readings = yield* TransferReadings
      /** The hours that moved, as `[hours ago, uploaded, downloaded]`. */
      const moved = Effect.map(api.transfers.transfers(), (read) =>
        read.hours === undefined
          ? undefined
          : read.hours.flatMap((hour, index) =>
            hour.uploadedBytes === 0 && hour.downloadedBytes === 0
              ? []
              : [[shownHours - 1 - index, hour.uploadedBytes, hour.downloadedBytes]]
          ))
      return { home, readings, moved, hours: Effect.map(api.transfers.transfers(), (read) => read.hours) }
    })

  it.effect("before a first read, no hours; after it, a day at zero; then what the counters added, in its hour", () =>
    Effect.gen(function*() {
      const counted = { up: 1000, down: 50 }
      const { hours, moved, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      expect(yield* hours).toBeUndefined()
      yield* readings.record
      expect((yield* hours)?.length).toBe(shownHours)
      expect(yield* moved).toEqual([])
      yield* TestClock.adjust(minutes(5))
      counted.up = 1700
      yield* readings.record
      yield* TestClock.adjust(minutes(5))
      counted.up = 1900
      counted.down = 80
      yield* readings.record
      expect(yield* moved).toEqual([[0, 900, 30]])
      // An hour later it is the hour before, and what comes next is this hour's.
      yield* TestClock.adjust(hourMs - minutes(10))
      counted.up = 2000
      yield* readings.record
      expect(yield* moved).toEqual([[1, 900, 30], [0, 100, 0]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the counters are kept with their hours, in one document: one can't be written without the other", () =>
    Effect.gen(function*() {
      const counted = { up: 1000, down: 0 }
      const { home, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      yield* readings.record
      yield* TestClock.adjust(minutes(5))
      counted.up = 1400
      yield* readings.record
      const kept = [...home.documents].filter(([key]) => key.startsWith("transfers/"))
      expect(kept).toEqual([
        ["transfers/readings/1970-01", { hours: [[0, 400, 0]], counters: { qbittorrent: [minutes(5), 1400, 0] } }]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the first read of a month goes on from the counters of the month before", () =>
    Effect.gen(function*() {
      const counted = { up: 1000, down: 0 }
      const { moved, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      // Five minutes before February.
      yield* TestClock.adjust(31 * 24 * hourMs - minutes(5))
      yield* readings.record
      yield* TestClock.adjust(minutes(10))
      counted.up = 1600
      yield* readings.record
      expect(yield* moved).toEqual([[0, 600, 0]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client that restarted counts from zero: what it counts now is what it added", () =>
    Effect.gen(function*() {
      const counted = { up: 5000, down: 5000 }
      const { moved, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      yield* readings.record
      yield* TestClock.adjust(minutes(5))
      counted.up = 120
      counted.down = 0
      yield* readings.record
      expect(yield* moved).toEqual([[0, 120, 0]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("more than an hour without a read: what moved meanwhile is no hour's", () =>
    Effect.gen(function*() {
      const counted = { up: 1000, down: 0 }
      const { moved, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      yield* readings.record
      yield* TestClock.adjust(3 * hourMs)
      counted.up = 9_000_000
      yield* readings.record
      expect(yield* moved).toEqual([])
      yield* TestClock.adjust(minutes(5))
      counted.up = 9_000_400
      yield* readings.record
      expect(yield* moved).toEqual([[0, 400, 0]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a day later, the hours kept before are gone from the tile", () =>
    Effect.gen(function*() {
      const counted = { up: 0, down: 0 }
      const { hours, readings } = yield* phoneOn(qbittorrent(counted), ["qbittorrent"])
      yield* readings.record
      yield* TestClock.adjust(shownHours * hourMs)
      expect(yield* hours).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("two download clients: what both added, together", () =>
    Effect.gen(function*() {
      const counted = { up: 0, down: 0 }
      let sent = 10
      const stats = () => ({
        json: {
          arguments: {
            downloadSpeed: 0,
            uploadSpeed: 0,
            "cumulative-stats": { downloadedBytes: 7, uploadedBytes: sent }
          },
          result: "success"
        }
      })
      const { moved, readings } = yield* phoneOn(
        { ...qbittorrent(counted), [transmissionRoute]: transmissionRpc({ "session-stats": stats }) },
        ["qbittorrent", "transmission"]
      )
      yield* readings.record
      yield* TestClock.adjust(minutes(5))
      counted.up = 100
      sent = 60
      yield* readings.record
      expect(yield* moved).toEqual([[0, 150, 0]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client that doesn't count, or didn't answer: no hour is kept", () =>
    Effect.gen(function*() {
      const stats = { json: { arguments: { downloadSpeed: 0, uploadSpeed: 0 }, result: "success" } }
      const { hours, readings } = yield* phoneOn(
        {
          "qbittorrent GET /api/v2/transfer/info": { status: 500 },
          [transmissionRoute]: transmissionRpc({ "session-stats": stats })
        },
        ["qbittorrent", "transmission"]
      )
      yield* readings.record
      expect(yield* hours).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("no download client, or Quai Home offline: nothing kept, and recording doesn't fail", () =>
    Effect.gen(function*() {
      const { home, hours, readings } = yield* phoneOn(qbittorrent({ up: 1, down: 1 }), ["radarr"])
      yield* readings.record
      expect(yield* hours).toBeUndefined()
      yield* home.disconnect
      yield* readings.record
    }).pipe(Effect.provide(TestApp)))

  it.effect("the hours' document can't be read: no hours, and the tile keeps its speeds", () =>
    Effect.gen(function*() {
      const { home } = yield* phoneOn(qbittorrent({ up: 1, down: 1 }), ["qbittorrent"])
      const store = yield* HomeDocuments
      const unreadable = {
        ...store,
        get: () => Effect.fail(new HomeError({ reason: "failed", message: "disk error" }))
      }
      const readings = yield* TransferReadings.make.pipe(Effect.provideService(HomeDocuments, unreadable))
      expect(Option.isNone(yield* readings.lastDay)).toBe(true)
      // And recording, which reads it first, doesn't fail either.
      yield* readings.record
      expect([...home.documents].filter(([key]) => key.startsWith("transfers/"))).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
