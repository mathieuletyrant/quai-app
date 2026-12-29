import type { MachineCounters } from "@quai/domain/home/HomeLink.ts"
import { Effect, type FileSystem, Option } from "effect"

/** Where the kernel says what its machine does: a container's own `/proc` has the whole machine's processor and memory. */
const procDir = "/proc"
/** Where it says what its sensors read: a container sees the machine's own, read-only, with nothing to mount. */
const sysDir = "/sys/class"

/** `/proc/stat`'s first line: user, nice, system, idle, iowait, irq, softirq, steal (then guest, already in user). */
const cpuOf = (stat: string): MachineCounters["cpu"] | undefined => {
  const ticks = /^cpu +(.+)$/m.exec(stat)?.[1]?.split(" ").slice(0, 8).map(Number)
  if (ticks === undefined || ticks.length < 8 || !ticks.every(Number.isFinite)) return undefined
  const total = ticks.reduce((sum, value) => sum + value, 0)
  return { total, busy: total - ticks[3]! - ticks[4]! }
}

/** What isn't available is in use: the disk's cache, given back when asked, isn't. */
const memoryOf = (meminfo: string): MachineCounters["memory"] | undefined => {
  const bytes = (name: string) => Number(new RegExp(`^${name}: +(\\d+) kB$`, "m").exec(meminfo)?.[1]) * 1024
  const totalBytes = bytes("MemTotal")
  const usedBytes = totalBytes - bytes("MemAvailable")
  return totalBytes > 0 && Number.isFinite(usedBytes) ? { usedBytes, totalBytes } : undefined
}

/**
 * The interface the machine goes out by: its default route's, the one with the lowest metric. The
 * others would count the same bytes again (Docker's bridges and its containers' pairs).
 */
const interfaceOf = (route: string): string | undefined =>
  route.split("\n").slice(1).map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[1] === "00000000" && fields[7] === "00000000")
    .sort((left, right) => Number(left[6]) - Number(right[6]))[0]?.[0]

/** The bytes that interface took and sent, from its line in `net/dev`. */
const networkOf = (dev: string, route: string): MachineCounters["network"] => {
  const name = interfaceOf(route)
  const line = dev.split("\n").map((line) => line.trim()).find((line) =>
    name !== undefined && line.startsWith(`${name}:`)
  )
  if (name === undefined || line === undefined) return undefined
  const counts = line.slice(name.length + 1).trim().split(/\s+/).map(Number)
  const [receivedBytes, sentBytes] = [counts[0], counts[8]]
  return Number.isFinite(receivedBytes) && Number.isFinite(sentBytes)
    ? { interface: name, receivedBytes: receivedBytes!, sentBytes: sentBytes! }
    : undefined
}

/** The processor's sensors among `hwmon`'s, by their driver. */
const isIntelDriver = (name: string) => name.trim() === "coretemp"
const isAmdDriver = (name: string) => ["k10temp", "zenpower"].includes(name.trim())
/** Among the thermal zones, by their type: Intel's, then the small boards' ("cpu-thermal", "soc_thermal"). Not the case's ("acpitz"). */
const isProcessorZone = (type: string) => /^(x86_pkg_temp|cpu.*|soc[-_]?thermal)$/.test(type.trim())

/** Thousandths of a degree Celsius, as the kernel writes them; none for a sensor that is off or broken. */
const degreesOf = (text: string): number | undefined => {
  const degrees = /^\d+$/.test(text.trim()) ? Number(text) / 1000 : 0
  return degrees > 0 && degrees < 150 ? degrees : undefined
}

/**
 * The hottest of the processor's sensors, in degrees Celsius. Two places say it, and a machine may have
 * either one: `hwmon`, and the thermal zones.
 */
const temperatureOf = (fs: FileSystem.FileSystem, sys: string) => {
  const text = (path: string) => Effect.orElseSucceed(fs.readFileString(path), () => "")
  const list = (dir: string) => Effect.orElseSucceed(fs.readDirectory(dir), () => [])
  const sensors = (kind: string, says: string, isProcessor: (said: string) => boolean, reads: RegExp) =>
    Effect.gen(function*() {
      const found = yield* Effect.forEach(yield* list(`${sys}/${kind}`), (name) =>
        Effect.gen(function*() {
          const dir = `${sys}/${kind}/${name}`
          if (!isProcessor(yield* text(`${dir}/${says}`))) return []
          return yield* Effect.forEach((yield* list(dir)).filter((file) => reads.test(file)), (file) =>
            text(`${dir}/${file}`))
        }), { concurrency: "unbounded" })
      return found.flat()
    })
  return Effect.map(
    Effect.all([
      // Intel's: the package first, or on a processor without that sensor its cores alone, from the second.
      sensors("hwmon", "name", isIntelDriver, /^temp\d+_input$/),
      sensors("hwmon", "name", isAmdDriver, /^temp1_input$/),
      sensors("thermal", "type", isProcessorZone, /^temp$/)
    ]),
    (read) => {
      const degrees = read.flat().map(degreesOf).filter((value) => value !== undefined)
      return degrees.length === 0 ? undefined : Math.max(...degrees)
    }
  )
}

/**
 * The counters of the machine Quai Home runs on (`HomeLink.machine`); none where there is no Linux
 * kernel to ask. A container sees its own network alone, so the machine's is read from `netDir`,
 * where the machine's `/proc/1/net` is mounted; not mounted, no network.
 */
export const machineCounters = (fs: FileSystem.FileSystem, netDir: string, proc = procDir, sys = sysDir) => {
  const text = (path: string) => Effect.orElseSucceed(fs.readFileString(path), () => "")
  return Effect.gen(function*() {
    const [stat, meminfo, dev, route, temperature] = yield* Effect.all([
      text(`${proc}/stat`),
      text(`${proc}/meminfo`),
      text(`${netDir}/dev`),
      text(`${netDir}/route`),
      temperatureOf(fs, sys)
    ])
    const cpu = cpuOf(stat)
    const memory = memoryOf(meminfo)
    if (cpu === undefined || memory === undefined) return Option.none<MachineCounters>()
    const network = networkOf(dev, route)
    return Option.some<MachineCounters>({
      cpu,
      memory,
      ...(temperature === undefined ? {} : { temperature }),
      ...(network === undefined ? {} : { network })
    })
  })
}
