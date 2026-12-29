import { NodeFileSystem } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option } from "effect"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { machineCounters } from "../src/MachineReader.ts"
import { tempDir } from "./config.ts"

const stat = `cpu  1000 50 300 8000 200 0 40 10 500 0
cpu0 500 25 150 4000 100 0 20 5 250 0
intr 1234
`
const meminfo = `MemTotal:        8000000 kB
MemFree:          200000 kB
MemAvailable:    3000000 kB
Cached:          2500000 kB
`
const dev = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9999999   80614    0    0    0     0          0         0 9999999   80614    0    0    0     0       0          0
  eth0:5000000  197403    0    0    0     0          0         0  700000   16441    0    0    0     0       0          0
 wlan0: 42       1    0    0    0     0          0         0       43       1    0    0    0     0       0          0
docker0: 4000000       1    0    0    0     0          0         0  600000       1    0    0    0     0       0          0
`
const header = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
const lan = "eth0\t0002A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0\n"
const byWifi = "wlan0\t00000000\t0102A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n"
const byCable = "eth0\t00000000\t0102A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0\n"

/** The sensors by their path under `/sys/class`: each one's file. */
type Sensors = Readonly<Record<string, string>>

/** The counters read from these files; one not given is missing. */
const countersOf = (files: Partial<Record<"stat" | "meminfo" | "dev" | "route", string>>, sensors: Sensors = {}) =>
  Effect.gen(function*() {
    const dir = yield* tempDir
    mkdirSync(join(dir, "net"))
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(dir, name === "dev" || name === "route" ? "net" : "", name), text)
    }
    for (const [path, text] of Object.entries(sensors)) {
      mkdirSync(join(dir, "sys", dirname(path)), { recursive: true })
      writeFileSync(join(dir, "sys", path), text)
    }
    return yield* machineCounters(yield* FileSystem.FileSystem, join(dir, "net"), dir, join(dir, "sys"))
  }).pipe(Effect.provide(NodeFileSystem.layer))

const network = (files: { readonly dev?: string; readonly route?: string }) =>
  Effect.map(countersOf({ stat, meminfo, ...files }), (counters) => Option.getOrThrow(counters).network)

const temperature = (sensors: Sensors) =>
  Effect.map(countersOf({ stat, meminfo }, sensors), (counters) => Option.getOrThrow(counters).temperature)

describe("the counters of Quai Home's machine", () => {
  it.effect("the processor waiting for a disk isn't busy, and the disk's cache isn't used memory", () =>
    Effect.gen(function*() {
      expect(yield* countersOf({ stat, meminfo })).toEqual(Option.some({
        cpu: { busy: 1400, total: 9600 },
        memory: { usedBytes: 5_000_000 * 1024, totalBytes: 8_000_000 * 1024 }
      }))
    }))

  it.effect("the network is the default route's interface, the preferred one of two, never Docker's", () =>
    Effect.gen(function*() {
      const cable = { interface: "eth0", receivedBytes: 5_000_000, sentBytes: 700_000 }
      expect(yield* network({ dev, route: header + lan + byWifi + byCable })).toEqual(cable)
      expect(yield* network({ dev, route: header + byWifi })).toEqual({
        interface: "wlan0",
        receivedBytes: 42,
        sentBytes: 43
      })
    }))

  it.effect("no network: not mounted, no default route, or an interface that is gone", () =>
    Effect.gen(function*() {
      expect(yield* network({})).toBeUndefined()
      expect(yield* network({ dev })).toBeUndefined()
      expect(yield* network({ dev, route: header + lan })).toBeUndefined()
      expect(yield* network({ dev, route: header + byCable.replace("eth0", "eth1") })).toBeUndefined()
      expect(yield* network({ dev: "  eth0: none", route: header + byCable })).toBeUndefined()
    }))

  it.effect("the temperature is the processor's hottest sensor, never the case's or a disk's", () =>
    Effect.gen(function*() {
      const others = {
        "hwmon/hwmon0/name": "nvme\n",
        "hwmon/hwmon0/temp1_input": "71000\n",
        "thermal/thermal_zone0/type": "acpitz\n",
        "thermal/thermal_zone0/temp": "90000\n"
      }
      const intel = { "hwmon/hwmon1/name": "coretemp\n", "hwmon/hwmon1/temp1_input": "60000\n" }
      const zone = { "thermal/thermal_zone1/type": "x86_pkg_temp\n", "thermal/thermal_zone1/temp": "61500\n" }
      expect(yield* temperature({ ...others, ...intel })).toBe(60)
      expect(yield* temperature({ ...others, ...intel, ...zone })).toBe(61.5)
      expect(yield* temperature({ "hwmon/hwmon0/name": "k10temp\n", "hwmon/hwmon0/temp1_input": "48125\n" })).toBe(
        48.125
      )
      const board = { "thermal/thermal_zone0/type": "cpu-thermal\n", "thermal/thermal_zone0/temp": "52000\n" }
      expect(yield* temperature(board)).toBe(52)
      expect(yield* temperature(others)).toBeUndefined()
    }))

  it.effect("an Intel processor with no sensor of its whole package: its hottest core", () =>
    Effect.gen(function*() {
      const cores = {
        "hwmon/hwmon0/name": "coretemp\n",
        "hwmon/hwmon0/temp2_input": "55000\n",
        "hwmon/hwmon0/temp3_input": "57000\n",
        // Its limit, not a reading.
        "hwmon/hwmon0/temp3_max": "105000\n"
      }
      expect(yield* temperature(cores)).toBe(57)
      // AMD's others are no hotter spot of the processor's.
      const amd = {
        "hwmon/hwmon0/name": "k10temp\n",
        "hwmon/hwmon0/temp1_input": "48000\n",
        "hwmon/hwmon0/temp3_input": "61000\n"
      }
      expect(yield* temperature(amd)).toBe(48)
    }))

  it.effect("no temperature: no sensor, one that can't be read, or one that says what no processor is at", () =>
    Effect.gen(function*() {
      expect(yield* temperature({})).toBeUndefined()
      expect(yield* temperature({ "hwmon/hwmon0/name": "coretemp\n" })).toBeUndefined()
      for (const said of ["", "0\n", "-40000\n", "255000\n", "N/A\n"]) {
        expect(yield* temperature({ "hwmon/hwmon0/name": "coretemp\n", "hwmon/hwmon0/temp1_input": said }))
          .toBeUndefined()
      }
    }))

  it.effect("no counters where there is no Linux kernel to ask, or it says less than expected", () =>
    Effect.gen(function*() {
      expect(yield* countersOf({})).toEqual(Option.none())
      expect(yield* countersOf({ stat })).toEqual(Option.none())
      expect(yield* countersOf({ meminfo })).toEqual(Option.none())
      expect(yield* countersOf({ stat: "cpu  1 2 3\n", meminfo })).toEqual(Option.none())
      expect(yield* countersOf({ stat, meminfo: "MemTotal: 8000000 kB\n" })).toEqual(Option.none())
    }))
})
