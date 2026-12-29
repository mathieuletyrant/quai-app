import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, QuaiApi } from "@quai/api"
import { HomeDocuments, HomeError, type MachineCounters } from "@quai/domain/home/HomeLink.ts"
import { Machine, machineBetween, withMeasured } from "@quai/domain/services/Machine.ts"
import { shownHours } from "@quai/domain/services/TransferReadings.ts"
import { hourMs } from "@quai/domain/storage/DiskReadings.ts"
import { Effect, Fiber, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { makeFakeHome } from "./fakeHome.ts"
import { TestApp } from "./testApp.ts"

const minutes = (count: number) => count * 60_000
const memory = { usedBytes: 4_000, totalBytes: 8_000 }
const eth0 = (receivedBytes: number, sentBytes: number) => ({ interface: "eth0", receivedBytes, sentBytes })
const counted = (at: number, busy: number, total: number, network?: MachineCounters["network"]) => ({
  at,
  counters: { cpu: { busy, total }, memory, ...(network === undefined ? {} : { network }) }
})

describe("the machine between two reads", () => {
  it("the share of the processor busy, the memory now, the bytes a second", () => {
    expect(machineBetween(counted(0, 100, 1000, eth0(1000, 500)), counted(5000, 150, 1200, eth0(11_000, 1500))))
      .toEqual(Option.some({ cpu: 0.25, memory, network: { down: 2000, up: 200 } }))
  })

  it("no network without its counters at both reads, or when the machine goes out by another interface", () => {
    const with0 = counted(0, 0, 100, eth0(10, 10))
    const between = (before: typeof with0, after: typeof with0) => Option.getOrThrow(machineBetween(before, after))
    expect(between(with0, counted(1000, 10, 200)).network).toBeUndefined()
    expect(between(counted(0, 0, 100), counted(1000, 10, 200, eth0(20, 20))).network).toBeUndefined()
    const wlan0 = { interface: "wlan0", receivedBytes: 900_000, sentBytes: 900_000 }
    expect(between(with0, counted(1000, 10, 200, wlan0)).network).toBeUndefined()
  })

  it("the temperature is the last read's, and absent once the machine says none", () => {
    const at = (time: number, temperature?: number) => {
      const { at, counters } = counted(time, time / 10, time)
      return { at, counters: { ...counters, ...(temperature === undefined ? {} : { temperature }) } }
    }
    expect(Option.getOrThrow(machineBetween(at(0, 50), at(1000, 60))).temperature).toBe(60)
    expect(Option.getOrThrow(machineBetween(at(0), at(1000, 60))).temperature).toBe(60)
    expect(Option.getOrThrow(machineBetween(at(0, 50), at(1000)))).not.toHaveProperty("temperature")
  })

  it("an interface that counts from zero again: what it counts now", () => {
    expect(Option.getOrThrow(machineBetween(counted(0, 0, 100, eth0(5000, 5000)), counted(1000, 0, 200, eth0(30, 0)))))
      .toMatchObject({ network: { down: 30, up: 0 } })
  })

  it("nothing when no time passed, the clock was set back, or the processor's counters started again", () => {
    expect(machineBetween(counted(1000, 0, 100), counted(1000, 10, 200))).toEqual(Option.none())
    expect(machineBetween(counted(1000, 0, 100), counted(500, 10, 200))).toEqual(Option.none())
    expect(machineBetween(counted(0, 50, 100), counted(1000, 50, 100))).toEqual(Option.none())
    expect(machineBetween(counted(0, 50, 100), counted(1000, 5, 10))).toEqual(Option.none())
    // The time spent waiting for a disk can go down a little: never below nothing.
    expect(Option.getOrThrow(machineBetween(counted(0, 50, 100), counted(1000, 49, 110))).cpu).toBe(0)
  })
})

describe("an hour's average", () => {
  const now = (cpu: number, network?: { down: number; up: number }) => ({
    cpu,
    memory,
    ...(network === undefined ? {} : { network })
  })

  it("each read counts for how long it covers", () => {
    const first = withMeasured([], hourMs + minutes(1), minutes(1), now(0.2, { down: 100, up: 10 }))
    expect(first).toEqual([{
      at: hourMs,
      measuredMs: minutes(1),
      cpu: 0.2,
      memory: 0.5,
      network: { down: 100, up: 10 }
    }])
    const [hour] = withMeasured(first, hourMs + minutes(4), minutes(3), now(0.6, { down: 500, up: 50 }))
    expect(hour?.measuredMs).toBe(minutes(4))
    expect(hour?.cpu).toBeCloseTo(0.5)
    expect(hour?.network?.down).toBeCloseTo(400)
  })

  it("the network's stays while its counters are missing, and starts when they come", () => {
    const without = withMeasured([], hourMs, minutes(5), now(0.2))
    expect(without[0]).not.toHaveProperty("network")
    const given = withMeasured(without, hourMs + minutes(5), minutes(5), now(0.2, { down: 100, up: 10 }))
    expect(given[0]?.network).toEqual({ down: 100, up: 10 })
    expect(withMeasured(given, hourMs + minutes(10), minutes(5), now(0.2))[0]?.network).toEqual({ down: 100, up: 10 })
  })

  it("the temperature's average, which stays while no sensor answers", () => {
    const first = withMeasured([], hourMs, minutes(1), { ...now(0.2), temperature: 40 })
    const next = withMeasured(first, hourMs + minutes(4), minutes(3), { ...now(0.2), temperature: 60 })
    expect(next[0]?.temperature).toBeCloseTo(55)
    expect(withMeasured(next, hourMs + minutes(9), minutes(5), now(0.2))[0]?.temperature).toBeCloseTo(55)
    expect(withMeasured([], hourMs, minutes(1), now(0.2))[0]).not.toHaveProperty("temperature")
  })

  it("24 hours are kept, in order", () => {
    let hours: ReturnType<typeof withMeasured> = []
    for (let hour = 0; hour < 30; hour++) hours = withMeasured(hours, hour * hourMs, minutes(5), now(0.1))
    expect(hours.map((hour) => hour.at / hourMs)).toEqual(Array.from({ length: shownHours }, (_, index) => index + 6))
  })
})

describe("the Machine tile", () => {
  /** An iPhone of a home whose machine counts what `machine` says when asked. */
  const phoneOn = (
    machine: (now: number) => MachineCounters | undefined,
    reads: string = appReads.machineTemperature
  ) =>
    Effect.gen(function*() {
      const asked = { times: 0 }
      const home = yield* makeFakeHome({
        machine: (now) => {
          asked.times++
          return machine(now)
        }
      })
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["machine"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) =>
              next(HttpClientRequest.setHeader(HttpClientRequest.bearerToken(request, token), appReadsHeader, reads))
          )
        )
      )
      const { record } = yield* Machine
      /** The tile's read, the clock moving on while it waits between two counts. */
      const read = Effect.gen(function*() {
        const reading = yield* Effect.forkChild(api.machine.machine())
        yield* TestClock.adjust(1000)
        return yield* Fiber.join(reading)
      })
      return { asked, home, read, readNow: api.machine.machine(), record }
    })

  /** A machine busy for `busy` of its time, whatever moment it is asked. */
  const busyFor = (busy: { share: number }, network = false) => {
    const sums = { at: 0, busy: 0, total: 0 }
    return (at: number): MachineCounters => {
      sums.total += at - sums.at
      sums.busy += (at - sums.at) * busy.share
      sums.at = at
      return { cpu: { ...sums }, memory, ...(network ? { network: eth0(at * 3, at) } : {}) }
    }
  }

  it.effect("the first read compares two counts a second apart; the next, with the last read", () =>
    Effect.gen(function*() {
      const busy = { share: 0.25 }
      const { asked, read, readNow } = yield* phoneOn(busyFor(busy, true))
      const first = yield* read
      expect(first).toEqual({ now: { cpu: 0.25, memory, network: { down: 3000, up: 1000 } }, hours: [] })
      expect(asked.times).toBe(2)
      // Another iPhone at the same moment: what was just read.
      expect(yield* readNow).toEqual(first)
      expect(asked.times).toBe(2)
      busy.share = 0.75
      yield* TestClock.adjust(5000)
      expect((yield* readNow).now?.cpu).toBeCloseTo(0.75)
      expect(asked.times).toBe(3)
    }).pipe(Effect.provide(TestApp)))

  it.effect("back after a while, what the machine did meanwhile isn't what it does now", () =>
    Effect.gen(function*() {
      const back = minutes(10) + 1000
      // Idle until the iPhone is back, then at full speed.
      const { read } = yield* phoneOn((at) => ({ cpu: { total: at, busy: Math.max(at - back, 0) }, memory }))
      expect((yield* read).now).toEqual({ cpu: 0, memory })
      yield* TestClock.adjust(minutes(10))
      expect((yield* read).now).toEqual({ cpu: 1, memory })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the hours come 5 minutes after Quai Home starts, each one its average", () =>
    Effect.gen(function*() {
      const busy = { share: 0.2 }
      const { read, record } = yield* phoneOn(busyFor(busy, true))
      yield* record
      expect((yield* read).hours).toEqual([])
      yield* TestClock.adjust(minutes(5) - 1000)
      yield* record
      busy.share = 0.6
      yield* TestClock.adjust(minutes(5))
      yield* record
      const { hours } = yield* read
      expect(hours).toHaveLength(1)
      expect(hours[0]).toMatchObject({ at: 0, memory: 0.5 })
      expect(hours[0]?.cpu).toBeCloseTo(0.4)
      expect(hours[0]?.network?.down).toBeCloseTo(3000)
      expect(hours[0]).not.toHaveProperty("measuredMs")
    }).pipe(Effect.provide(TestApp)))

  it.effect("the temperature, now and over its hours", () =>
    Effect.gen(function*() {
      const busy = busyFor({ share: 0.5 })
      const { read, record } = yield* phoneOn((at) => ({ ...busy(at), temperature: 60 }))
      yield* record
      yield* TestClock.adjust(minutes(5))
      yield* record
      const machine = yield* read
      expect(machine.now?.temperature).toBe(60)
      expect(machine.hours.map((hour) => hour.temperature)).toEqual([60])
    }).pipe(Effect.provide(TestApp)))

  it.effect("an app from before the temperature is answered without it: it would refuse the whole tile", () =>
    Effect.gen(function*() {
      const busy = busyFor({ share: 0.5 })
      const { read, record } = yield* phoneOn((at) => ({ ...busy(at), temperature: 60 }), "spotarr")
      yield* record
      yield* TestClock.adjust(minutes(5))
      yield* record
      const machine = yield* read
      expect(machine.now).toEqual({ cpu: 0.5, memory })
      expect(machine.hours).toHaveLength(1)
      expect(machine.hours[0]).not.toHaveProperty("temperature")
    }).pipe(Effect.provide(TestApp)))

  it.effect("more than an hour without a read is no hour's, and a day later the hours are gone", () =>
    Effect.gen(function*() {
      const { home, read, record } = yield* phoneOn(busyFor({ share: 0.5 }))
      yield* record
      yield* TestClock.adjust(3 * hourMs)
      yield* record
      expect((yield* read).hours).toEqual([])
      yield* TestClock.adjust(minutes(5))
      yield* record
      expect((yield* read).hours.map((hour) => hour.at)).toEqual([3 * hourMs])
      expect(home.documents.has("machine/readings")).toBe(true)
      yield* TestClock.adjust(shownHours * hourMs)
      expect((yield* read).hours).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a machine Quai Home can't read: nothing now, nothing kept", () =>
    Effect.gen(function*() {
      const { home, readNow, record } = yield* phoneOn(() => undefined)
      yield* record
      yield* TestClock.adjust(minutes(5))
      yield* record
      expect(yield* readNow).toEqual({ hours: [] })
      expect(home.documents.has("machine/readings")).toBe(false)
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home offline: the read says so, and recording doesn't fail", () =>
    Effect.gen(function*() {
      const { home, readNow, record } = yield* phoneOn(busyFor({ share: 0.5 }))
      yield* home.disconnect
      yield* record
      expect((yield* Effect.flip(readNow))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(TestApp)))

  it.effect("the hours' document can't be read: the tile keeps what the machine does now", () =>
    Effect.gen(function*() {
      yield* phoneOn(busyFor({ share: 0.5 }))
      const store = yield* HomeDocuments
      const failed = Effect.fail(new HomeError({ reason: "failed", message: "disk error" }))
      const machine = yield* Machine.make.pipe(
        Effect.provideService(HomeDocuments, { ...store, get: () => failed })
      )
      const reading = yield* Effect.forkChild(machine.read)
      yield* TestClock.adjust(1000)
      expect(yield* Fiber.join(reading)).toMatchObject({ now: { cpu: 0.5 }, hours: [] })
    }).pipe(Effect.provide(TestApp)))
})
