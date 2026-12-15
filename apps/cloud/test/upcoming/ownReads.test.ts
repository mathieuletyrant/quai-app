import { describe, expect, it } from "@effect/vitest"
import {
  carryOverReads,
  type OwnReads,
  reachOf,
  silentOf,
  type StackReads,
  upcomingSinceOf
} from "@quai/domain/upcoming/Upcoming.ts"
import { Option } from "effect"

const everything = { services: ["radarr", "sonarr", "cleanuparr", "qbittorrent", "reclaimerr"] as const }

/** A reading: each service's part `Some` when it answered. */
const stackOf = (answered: { radarr: boolean; qbittorrent: boolean }, mark: string): StackReads => ({
  calendars: {
    values: {
      movies: answered.radarr ? Option.some([{ title: `movie ${mark}` }] as never) : Option.none(),
      episodes: Option.some([{ title: `episode ${mark}` }] as never)
    },
    unavailable: answered.radarr ? [] : ["radarr"]
  },
  cleaner: Option.some({ mark } as never),
  job: Option.some({ nextRunTime: null } as never),
  finished: answered.qbittorrent ? Option.some([{ hash: mark }] as never) : Option.none()
})

const read = (stack: StackReads) => ({ today: "2026-12-08", stack, library: undefined })

describe("Upcoming's own reads, worked out", () => {
  it("a silent service: what it read last, since the first working out it missed", () => {
    const reach = reachOf(everything)
    const first = carryOverReads(undefined, read(stackOf({ radarr: true, qbittorrent: true }, "a")), [], 0)
    const silentStack = stackOf({ radarr: false, qbittorrent: false }, "b")
    const silent = silentOf(reach, silentStack)
    expect(silent).toEqual(["radarr", "qbittorrent"])
    const second = carryOverReads(first, read(silentStack), silent, 300)
    expect(second.stack.calendars.values.movies).toEqual(first.stack.calendars.values.movies)
    expect(second.stack.finished).toEqual(first.stack.finished)
    // Sonarr answered: its part is this reading's.
    expect(second.stack.calendars.values.episodes).toEqual(silentStack.calendars.values.episodes)
    expect(second.since).toEqual([{ service: "radarr", at: 300 }, { service: "qbittorrent", at: 300 }])
    const third = carryOverReads(second, read(silentStack), silent, 600)
    expect(third.since.map((entry) => entry.at)).toEqual([300, 300])
    // Answering again: since is forgotten.
    expect(carryOverReads(third, read(stackOf({ radarr: true, qbittorrent: true }, "c")), [], 900).since).toEqual([])
  })

  it("a service no longer reached is neither read nor kept", () => {
    const first = carryOverReads(undefined, read(stackOf({ radarr: true, qbittorrent: true }, "a")), [], 0)
    const unreached = stackOf({ radarr: true, qbittorrent: false }, "b")
    const silent = silentOf(reachOf({ services: ["radarr", "sonarr"] }), unreached)
    expect(silent).toEqual([])
    expect(carryOverReads(first, read(unreached), silent, 300).stack.finished).toEqual(Option.none())
  })

  it("since: Upcoming's own for what it reads, the To fix list's too for Reclaimerr and Cleanuparr", () => {
    const own: OwnReads = {
      ...read(stackOf({ radarr: false, qbittorrent: true }, "a")),
      silent: ["radarr", "cleanuparr"],
      since: [{ service: "radarr", at: 600_000 }, { service: "cleanuparr", at: 600_000 }]
    }
    const toFix = {
      since: [
        { service: "radarr" as const, at: 60_000 },
        { service: "cleanuparr" as const, at: 120_000 },
        { service: "reclaimerr" as const, at: 180_000 }
      ]
    }
    expect(upcomingSinceOf(["radarr", "reclaimerr", "cleanuparr"], own, toFix)).toEqual([
      { service: "radarr", since: 600 },
      { service: "reclaimerr", since: 180 },
      { service: "cleanuparr", since: 120 }
    ])
  })

  it("the home's download client is the one read, and the one said silent", () => {
    const reach = reachOf({ services: ["radarr", "sonarr", "cleanuparr", "transmission"] })
    expect([reach.client?.service, reach.cleaning]).toEqual(["transmission", true])
    const first = carryOverReads(undefined, read(stackOf({ radarr: true, qbittorrent: true }, "a")), [], 0)
    const silentStack = stackOf({ radarr: true, qbittorrent: false }, "b")
    const silent = silentOf(reach, silentStack)
    expect(silent).toEqual(["transmission"])
    const second = carryOverReads(first, read(silentStack), silent, 300)
    expect(second.stack.finished).toEqual(first.stack.finished)
    expect(second.since).toEqual([{ service: "transmission", at: 300 }])
    // Without a download client, no seed cleanup can be planned.
    expect(reachOf({ services: ["radarr", "cleanuparr"] })).toMatchObject({ client: undefined, cleaning: false })
  })
})
