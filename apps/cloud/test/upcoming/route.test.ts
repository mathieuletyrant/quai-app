import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi, type UpcomingItem } from "@quai/api"
import { Fixes } from "@quai/domain/fixes/Fixes.ts"
import { workedOutEveryMs } from "@quai/domain/fixes/WorkedOut.ts"
import { ShownSpaceBack } from "@quai/domain/upcoming/ShownSpaceBack.ts"
import { Upcoming, upcomingWorkedOutEveryMs } from "@quai/domain/upcoming/Upcoming.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import {
  type Call,
  type FakeHomeOptions,
  historySince,
  makeFakeHome,
  recordedHome,
  type Recording
} from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"
import { TestApp, testAppDroppingOn } from "../testApp.ts"

const paris = "Europe/Paris"

const realHome: Readonly<Record<string, Recording>> = {
  "radarr GET /api/v3/calendar": "real/radarr/calendar.json",
  "sonarr GET /api/v3/calendar": "real/sonarr/calendar.json",
  "radarr GET /api/v3/movie": "real/radarr/movies.json",
  "sonarr GET /api/v3/series": "real/sonarr/series.json",
  "radarr GET /api/v3/history/since": "real/radarr/history-since.json",
  "sonarr GET /api/v3/history/since": "real/sonarr/history-since.json",
  "radarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
  "sonarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
  "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json",
  // Its deletion task at 02:00, as by default: next, the morning after `now`.
  "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates": {
    json: { enabled: true, schedule_type: "cron", schedule_value: "0 2 * * *", next_run_at: "2026-11-25T02:00:00Z" }
  },
  "cleanuparr GET /api/strikes": "real/cleanuparr/strikes.json",
  "cleanuparr GET /api/configuration/queue_cleaner": "real/cleanuparr/queue-cleaner.json",
  "cleanuparr GET /api/queue-rules/stall": "real/cleanuparr/stall-rules.json",
  "cleanuparr GET /api/queue-rules/slow": "real/cleanuparr/slow-rules.json",
  "cleanuparr GET /api/jobs/QueueCleaner": "real/cleanuparr/job-queue-cleaner.json",
  "cleanuparr GET /api/configuration/download_cleaner": "cleanuparr/download-cleaner.json",
  "cleanuparr GET /api/jobs/DownloadCleaner": "cleanuparr/job-download-cleaner.json",
  "qbittorrent GET /api/v2/torrents/info": "real/qbittorrent/torrents-info.json",
  "radarr GET /api/v3/queue": { json: { records: [] } },
  "sonarr GET /api/v3/queue": { json: { records: [] } }
}
const everything = ["radarr", "sonarr", "reclaimerr", "cleanuparr", "qbittorrent"] as const

/** An iPhone paired in Paris, and the Upcoming route as it calls it. */
const pairedApi = Effect.gen(function*() {
  const console = yield* HttpApiTest.groups(QuaiApi, ["console"])
  const qr = yield* console.console.createPairingCode({ payload: { serverUrls: [] } })
  const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
    payload: { name: "iPhone", apnsEnvironment: "development", code: qr.code, timeZone: paris }
  })
  return yield* HttpApiTest.groups(QuaiApi, ["upcoming"]).pipe(
    Effect.provide(
      HttpApiMiddleware.layerClient(
        DeviceAuth,
        ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
      )
    )
  )
})

const kinds = (items: ReadonlyArray<UpcomingItem>) =>
  items.map((item) => `${item.kind} ${item.title}${item.episode === undefined ? "" : ` ${item.episode}`}`)

describe("upcoming route", () => {
  const now = Date.parse("2026-11-24T21:00:00Z")

  it.effect("lists what comes and what goes from a real home, by date, with the space that comes back", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(realHome) })
      yield* home.connect
      const api = yield* pairedApi
      const upcoming = yield* api.upcoming.list({ query: {} })
      expect(upcoming.timeZone).toBe(paris)
      expect(upcoming.unavailable).toEqual([])
      expect(upcoming.homeOutdated).toBe(false)
      expect(kinds(upcoming.items)).toEqual([
        "releaseDay Warrior Kid",
        "releaseDay The Lord of the Rings: The Rings of Power S03E07–E08",
        "plannedDeletion Vampire Diaries S06",
        "plannedDeletion Chainsaw Man – Le Film : L'arc de Reze",
        "plannedDeletion Runner",
        "seedCleanup 2 torrents"
      ])
      const seed = upcoming.items.find((item) => item.kind === "seedCleanup")!
      // Our House is still in the library; Phony's series isn't listed in Sonarr, which doesn't
      // mean its files are gone: neither seed is said to free anything.
      expect(seed.count).toBe(2)
      expect(seed.freesBytes).toBeUndefined()
      expect(seed.at).toBe(Math.floor((now + (2160 * 3600 - 41034) * 1000) / 1000))
      const deletion = upcoming.items.find((item) => item.kind === "plannedDeletion" && item.title === "Runner")!
      expect(deletion.fixId).toBe("deletion-9")
      // Its delay ends on the 30th at 10:00, after that day's run: the next one, at 02:00, takes it.
      expect(deletion).toMatchObject({ at: Date.parse("2026-12-01T02:00:00Z") / 1000, timed: true, earliest: false })
    }).pipe(Effect.provide(TestApp)))

  // The real home's two torrents, with their files: Our House imported (a copy more), Phony's the torrent's alone.
  const ourHouse = "a023231bf0630af6d783211374ac3d1ac6a8ef36"
  const phony = "1067651561d6178f478bbf8eaba7879964e393b2"
  const phonyFile = "Phony.S01E07.VOSTFR.1080p.DSNP.WEB-DL.DDP5.1.H.264-TVPASSION.mkv"
  const withFiles = (routes: Readonly<Record<string, Recording>>) => {
    const recorded = recordedHome(routes)
    return (call: Call) => {
      if (call.service !== "qbittorrent" || !call.path.startsWith("/api/v2/torrents/files")) return recorded(call)
      const hash = new URLSearchParams(call.path.split("?")[1]).get("hash")
      return {
        json: [{ name: hash === phony ? phonyFile : "Notre.maison.2022.S01.VF.1080p.WEB.H264/E01.mkv", size: 1 }]
      }
    }
  }
  const disk = {
    "/downloads/complete/sonarr/Notre.maison.2022.S01.VF.1080p.WEB.H264/E01.mkv": { id: "our-house", links: 2 },
    [`/downloads/complete/sonarr/${phonyFile}`]: { id: "phony", links: 1 }
  }

  it.effect("the disk shows whose the files are: a torrent holding the last copies frees its space, one imported doesn't", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: withFiles(realHome), disk })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      const seed = upcoming.items.find((item) => item.kind === "seedCleanup")!
      // Without the disk neither was sure (the test above): Phony's series isn't in Sonarr, its files may be.
      expect(seed.count).toBe(2)
      expect(seed.freesBytes).toBe(1_035_243_237)
      const seeds = yield* (yield* ShownSpaceBack).seeds
      expect(seeds.get(phony)).toEqual({
        size: 1_035_243_237,
        frees: 1_035_243_237,
        present: true,
        shares: [phony],
        alone: true
      })
      expect(seeds.get(ourHouse)).toMatchObject({ frees: undefined, shares: [ourHouse], alone: false })
    }).pipe(Effect.provide(TestApp)))

  it.effect("the downloads not mounted in Quai Home: the torrents are placed as without the disk", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: withFiles(realHome), disk: {} })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      expect(upcoming.items.find((item) => item.kind === "seedCleanup")!.freesBytes).toBeUndefined()
      expect((yield* (yield* ShownSpaceBack).seeds).get(phony)).toEqual({
        size: 1_035_243_237,
        frees: undefined,
        present: true
      })
    }).pipe(Effect.provide(TestApp)))

  // Vampire Diaries in Sonarr and no torrent left: its season surely gives its space back.
  const vampireHome = recordedHome({
    "sonarr GET /api/v3/series": {
      json: [{ id: 300, title: "The Vampire Diaries", year: 2009, tvdbId: 95491, tmdbId: 18165 }]
    },
    "sonarr GET /api/v3/history/since": { json: [] },
    "sonarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
    "sonarr GET /api/v3/calendar": { json: [] },
    "qbittorrent GET /api/v2/torrents/info": { json: [] },
    "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json",
    "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates": realHome[
      "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates"
    ]!
  })

  it.effect("the space back is remembered at each working out, no iPhone having opened Upcoming", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: ["sonarr", "qbittorrent", "reclaimerr"], answer: vampireHome })
      yield* home.connect
      const shown = yield* ShownSpaceBack
      expect(yield* shown.of("deletion-7")).toBeUndefined()
      yield* (yield* Upcoming).check
      expect(yield* shown.of("deletion-7")).toBe(24_491_050_987)
      // Runner, a movie Radarr isn't reached for: not sure, nothing is remembered.
      expect(yield* shown.of("deletion-9")).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("each working out remembers the finished torrents, with the space their seed cleanups give back", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(realHome) })
      yield* home.connect
      const shown = yield* ShownSpaceBack
      yield* (yield* Upcoming).check
      const torrents = fixture("real/qbittorrent/torrents-info.json") as Array<{ hash: string; size: number }>
      const seeds = yield* shown.seeds
      expect(seeds.size).toBe(torrents.length)
      expect(seeds.get(torrents[0]!.hash)).toEqual({ size: torrents[0]!.size, frees: undefined, present: true })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a download client that didn't answer: the torrents remembered before are kept as they were", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const { ["qbittorrent GET /api/v2/torrents/info"]: _, ...silent } = realHome
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(silent) })
      yield* home.connect
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([{ hash: "aaa", size: 5 }], new Map())
      yield* (yield* Upcoming).check
      expect([...(yield* shown.seeds)]).toEqual([["aaa", { size: 5, frees: undefined, present: true }]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a working out with Quai Home offline remembers nothing, and doesn't fail", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      yield* (yield* Upcoming).check
      expect(yield* (yield* ShownSpaceBack).of("deletion-7")).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("the space back it shows for each planned deletion is remembered, for when it is carried out", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: ["sonarr", "qbittorrent", "reclaimerr"], answer: vampireHome })
      yield* home.connect
      const api = yield* pairedApi
      const upcoming = yield* api.upcoming.list({ query: {} })
      const deletion = upcoming.items.find((item) => item.title === "Vampire Diaries S06")!
      expect(deletion.freesBytes).toBe(24_491_050_987)
      const shown = yield* ShownSpaceBack
      expect(yield* shown.of("deletion-7")).toBe(24_491_050_987)
      // Runner, a movie Radarr isn't reached for: Upcoming wasn't sure, nothing is remembered.
      expect(yield* shown.of("deletion-9")).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("a worked-out list: opened again, reads nothing of its own until its next working out", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(realHome) })
      yield* home.connect
      const api = yield* pairedApi
      const first = yield* api.upcoming.list({ query: {} })
      const asked = home.calls.length
      expect(asked).toBeGreaterThan(10)
      const ownCalls = (from: number) =>
        new Set(home.calls.slice(from).map((call) => call.service).filter((service) => service !== "reclaimerr"))

      // Past the To fix list's minute: it is worked out again, Upcoming's own reads aren't.
      yield* TestClock.adjust(workedOutEveryMs)
      expect(kinds((yield* api.upcoming.list({ query: {} })).items)).toEqual(kinds(first.items))
      const fixesOnly = home.calls.slice(asked).map((call) => `${call.service} ${call.path.split("?")[0]}`)
      expect(fixesOnly).not.toContain("radarr /api/v3/calendar")
      expect(fixesOnly).not.toContain("qbittorrent /api/v2/torrents/info")

      // Past its 5 minutes, everything is read again.
      yield* TestClock.adjust(upcomingWorkedOutEveryMs)
      const before = home.calls.length
      yield* api.upcoming.list({ query: {} })
      expect(ownCalls(before)).toEqual(new Set(everything.filter((service) => service !== "reclaimerr")))
    }).pipe(Effect.provide(TestApp)))

  it.effect("a new day within the working out: the calendars are read again from it", () =>
    Effect.gen(function*() {
      // 23:58 in Paris; the next read, at 00:01, is within the working out.
      yield* TestClock.setTime(Date.parse("2026-11-24T22:58:00Z"))
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(realHome) })
      yield* home.connect
      const api = yield* pairedApi
      yield* api.upcoming.list({ query: {} })
      const calendars = () => home.calls.filter((call) => call.path.startsWith("/api/v3/calendar")).length
      const before = calendars()
      yield* TestClock.adjust("3 minutes")
      yield* api.upcoming.list({ query: {} })
      expect(calendars()).toBeGreaterThan(before)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a silent service keeps what it planned, with since when; answering again, it is forgotten", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      let silent = false
      const home = yield* makeFakeHome({
        services: [...everything],
        answer: (call) =>
          silent && (call.service === "radarr" || call.service === "qbittorrent")
            ? { failed: "unreachable" }
            : recordedHome(realHome)(call)
      })
      yield* home.connect
      const api = yield* pairedApi
      const first = yield* api.upcoming.list({ query: {} })
      expect(first.unavailable).toEqual([])
      silent = true
      yield* TestClock.adjust(upcomingWorkedOutEveryMs)
      const kept = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(kept.unavailable).toEqual(["radarr", "qbittorrent"])
      expect(kinds(kept.items)).toEqual(kinds(first.items))
      const since = (now + upcomingWorkedOutEveryMs) / 1000
      expect(kept.unavailableSince).toEqual([{ service: "radarr", since }, { service: "qbittorrent", since }])
      silent = false
      const back = yield* api.upcoming.list({ query: { read: "now", unavailable: "since" } })
      expect([back.unavailable, back.unavailableSince]).toEqual([[], []])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service that didn't answer is unavailable, the rest still shows", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({
        services: [...everything],
        answer: recordedHome(realHome, {
          "qbittorrent GET /api/v2/torrents/info": { status: 500 },
          "reclaimerr GET /api/v1/candidates": { status: 500 }
        })
      })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      expect(upcoming.unavailable).toEqual(["reclaimerr", "qbittorrent"])
      expect(upcoming.items.some((item) => item.kind === "releaseDay")).toBe(true)
      expect(upcoming.items.filter((item) => item.kind === "seedCleanup" || item.kind === "plannedDeletion")).toEqual(
        []
      )
      expect(upcoming.items.filter((item) => item.freesBytes !== undefined)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("what goes is the To fix list's: let go there, still shown; Reclaimerr silent, kept with since when", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      let silent = false
      const home = yield* makeFakeHome({
        services: [...everything],
        answer: recordedHome(realHome, {
          "reclaimerr GET /api/v1/candidates": () =>
            silent ? { status: 500 } : { json: fixture("real/reclaimerr/candidates.json") },
          // Runner in Radarr, by its TMDB id: the title its row opens.
          "radarr GET /api/v3/movie": () => {
            const movies = fixture("real/radarr/movies.json") as ReadonlyArray<Record<string, unknown>>
            return { json: [...movies, { ...movies[0], id: 77, title: "Runner", year: 2026, tmdbId: 1377237 }] }
          }
        })
      })
      yield* home.connect
      const api = yield* pairedApi
      const going = (items: ReadonlyArray<UpcomingItem>) =>
        items.filter((item) => item.kind === "plannedDeletion").map((item) => item.title)
      const listed = (yield* api.upcoming.list({ query: {} })).items
      const before = going(listed)
      expect(before).toContain("Runner")
      expect(listed.find((item) => item.title === "Runner")).toMatchObject({
        libraryId: "movie:77",
        fixId: "deletion-9"
      })

      // Let go in To fix: Reclaimerr deletes it all the same. Its row still opens To fix, which
      // shows it let go, to keep it after all.
      const fixes = yield* Fixes
      yield* fixes.letGo("deletion-9")
      const runner = (items: ReadonlyArray<UpcomingItem>) => items.find((item) => item.title === "Runner")!
      const after = (yield* api.upcoming.list({ query: {} })).items
      expect(going(after)).toEqual(before)
      expect(runner(after)).toMatchObject({ libraryId: "movie:77", fixId: "deletion-9" })
      // Of a kind the home doesn't watch: To fix doesn't show it, the row opens its title alone.
      const { watched } = yield* fixes.settings
      yield* fixes.saveSettings({ watched: watched.filter((kind) => kind !== "plannedDeletion") })
      const unwatched = runner((yield* api.upcoming.list({ query: {} })).items)
      expect(unwatched.fixId).toBeUndefined()
      expect(unwatched.libraryId).toBe("movie:77")

      silent = true
      yield* TestClock.adjust(workedOutEveryMs)
      const upcoming = yield* api.upcoming.list({ query: { unavailable: "since" } })
      expect(upcoming.unavailable).toEqual(["reclaimerr"])
      expect(going(upcoming.items)).toEqual(before)
      expect(upcoming.unavailableSince).toEqual([{ service: "reclaimerr", since: (now + workedOutEveryMs) / 1000 }])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a pull reads every service again, the To fix list's with them", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...everything], answer: recordedHome(realHome) })
      yield* home.connect
      const api = yield* pairedApi
      yield* api.upcoming.list({ query: {} })
      const before = home.calls.length
      yield* api.upcoming.list({ query: { read: "now" } })
      const again = new Set(home.calls.slice(before).map((call) => `${call.service} ${call.path.split("?")[0]}`))
      expect(new Set([...again].map((call) => call.split(" ")[0]))).toEqual(new Set(everything))
      expect(again).toContain("reclaimerr /api/v1/candidates")
      expect(again).toContain("radarr /api/v3/calendar")
      // Each GET once: what To fix read again for this pull serves Upcoming too (the library is megabytes).
      const asked = home.calls.slice(before).map((call) => `${call.service} ${call.path}`)
      expect(asked.filter((call, index) => asked.indexOf(call) !== index)).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a service Quai Home doesn't reach is never mentioned", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: ["radarr"], answer: recordedHome(realHome) })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      expect(upcoming.unavailable).toEqual([])
      expect(upcoming.items.map((item) => item.kind)).toEqual(["releaseDay"])
    }).pipe(Effect.provide(TestApp)))

  it.effect("Quai Home dropping while reading is 503 HomeOffline", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "sonarr"], answer: recordedHome(realHome) })
      yield* home.connect
      expect((yield* Effect.flip((yield* pairedApi).upcoming.list({ query: {} })))._tag).toBe("HomeOffline")
    }).pipe(Effect.provide(testAppDroppingOn("radarr GET /api/v3/calendar"))))
})

/**
 * A movie watched, as a home lives it: Reclaimerr plans to delete it from the library, the download
 * cleaner takes its torrent a year after it finished. Both hold the same file, hardlinked: its
 * room comes back on the row of the copy that goes last.
 */
describe("upcoming: a watched movie, from the library to its last copy", () => {
  const now = Date.parse("2026-11-24T21:00:00Z")
  const runner = "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00"
  const release = "Runner.2026.MULTi.1080p.WEB.H264-QUAI"
  const size = 7_268_360_548
  const seeding = {
    hash: runner,
    name: release,
    category: "radarr",
    private: true,
    progress: 1,
    ratio: 0.6,
    // Finished 30 days ago, seeding since.
    added_on: now / 1000 - 30 * 86400,
    completion_on: now / 1000 - 30 * 86400,
    seeding_time: 30 * 86400,
    state: "stalledUP",
    size,
    save_path: "/downloads/complete/radarr"
  }
  /** The home's download cleaner, its private torrents kept a year instead of 90 days. */
  const aYearOfSeeding = (() => {
    const settings = fixture("cleanuparr/download-cleaner.json") as {
      clients: Array<{ seedingRules: Array<{ maxSeedTime: number }> }>
    }
    return {
      ...settings,
      clients: settings.clients.map((client) => ({
        ...client,
        seedingRules: client.seedingRules.map((rule) =>
          rule.maxSeedTime === 2160 ? { ...rule, maxSeedTime: 8760 } : rule
        )
      }))
    }
  })()
  /** Radarr's history of a file imported from the torrent, or by hand (no torrent). */
  const importOf = (
    { date, fileId, from = runner, movieId = 55 }: {
      readonly date: string
      readonly fileId: number
      readonly from?: string | null
      readonly movieId?: number
    }
  ) => ({
    movieId,
    sourceTitle: release,
    downloadId: from?.toUpperCase() ?? null,
    eventType: "downloadFolderImported",
    date,
    data: { fileId: String(fileId), droppedPath: `/downloads/complete/radarr/${release}.mkv` }
  })
  const importedOnce = [importOf({ date: "2026-10-25T21:00:00Z", fileId: 900 })]
  const watchedHome = (torrents: ReadonlyArray<typeof seeding>, imports = importedOnce) => {
    const recorded = recordedHome({
      "radarr GET /api/v3/calendar": { json: [] },
      "radarr GET /api/v3/movie": {
        json: [
          { id: 55, title: "Runner", year: 2026, tmdbId: 1377237, hasFile: true, sizeOnDisk: size },
          { id: 56, title: "Walker", year: 2026, tmdbId: 56, hasFile: true, sizeOnDisk: size }
        ]
      },
      "radarr GET /api/v3/history/since": historySince([{
        movieId: 55,
        sourceTitle: release,
        downloadId: runner.toUpperCase(),
        eventType: "grabbed",
        date: "2026-10-25T20:00:00Z"
      }, ...imports]),
      "radarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
      "radarr GET /api/v3/queue": { json: { records: [] } },
      "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json",
      "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates": realHome[
        "reclaimerr GET /api/v1/tasks/delete_cleanup_candidates"
      ]!,
      "cleanuparr GET /api/strikes": "real/cleanuparr/strikes.json",
      "cleanuparr GET /api/configuration/queue_cleaner": "real/cleanuparr/queue-cleaner.json",
      "cleanuparr GET /api/queue-rules/stall": "real/cleanuparr/stall-rules.json",
      "cleanuparr GET /api/queue-rules/slow": "real/cleanuparr/slow-rules.json",
      "cleanuparr GET /api/jobs/QueueCleaner": "real/cleanuparr/job-queue-cleaner.json",
      "cleanuparr GET /api/configuration/download_cleaner": { json: aYearOfSeeding },
      "cleanuparr GET /api/jobs/DownloadCleaner": "cleanuparr/job-download-cleaner.json",
      "qbittorrent GET /api/v2/torrents/info": { json: torrents }
    })
    return (call: Call) =>
      call.service === "qbittorrent" && call.path.startsWith("/api/v2/torrents/files")
        ? { json: [{ name: `${release}.mkv`, size }] }
        : recorded(call)
  }
  /** The disk: the torrent's file, and the library's import of it, one more copy of the same file. */
  const imported = { [`/downloads/complete/radarr/${release}.mkv`]: { id: "runner", links: 2 } }
  const services = ["radarr", "reclaimerr", "cleanuparr", "qbittorrent"] as const
  const rowsOf = (items: ReadonlyArray<UpcomingItem>) =>
    items.filter((item) => item.kind === "plannedDeletion" || item.kind === "seedCleanup")
      .filter((item) => item.kind === "seedCleanup" || item.title === "Runner")
      .map((item) => [item.kind, new Date((item.at ?? 0) * 1000).toISOString().slice(0, 10), item.freesBytes])

  it.effect("Reclaimerr deletes it first, its torrent seeds a year: the space is on the seed cleanup's row", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([seeding]), disk: imported })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      // The deletion alone gives nothing back: the torrent still holds the file, eleven months more.
      expect(rowsOf(upcoming.items)).toEqual([
        ["plannedDeletion", "2026-12-01", undefined],
        ["seedCleanup", "2027-10-25", size]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("its torrent removed by hand: no seed cleanup is planned, the space is on the deletion's row", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      // The file is the library's alone now: Quai Home's disk has nothing left to show of the torrent.
      const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([]), disk: {} })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      expect(rowsOf(upcoming.items)).toEqual([["plannedDeletion", "2026-12-01", size]])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the torrent removed between two looks: the space moves from the seed cleanup's row to the deletion's", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      let torrents: ReadonlyArray<typeof seeding> = [seeding]
      const home = yield* makeFakeHome({
        services: [...services],
        answer: (call) => watchedHome(torrents)(call),
        disk: imported
      })
      yield* home.connect
      const api = yield* pairedApi
      expect(rowsOf((yield* api.upcoming.list({ query: {} })).items).map((row) => row[2])).toEqual([undefined, size])
      torrents = []
      expect(rowsOf((yield* api.upcoming.list({ query: { read: "now" } })).items)).toEqual([
        ["plannedDeletion", "2026-12-01", size]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the downloads not mounted in Quai Home: the same rows, the torrent placed by what Radarr imported", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([seeding]) })
      yield* home.connect
      const upcoming = yield* (yield* pairedApi).upcoming.list({ query: {} })
      expect(rowsOf(upcoming.items).map((row) => [row[0], row[2]])).toEqual([
        ["plannedDeletion", undefined],
        ["seedCleanup", size]
      ])
    }).pipe(Effect.provide(TestApp)))

  /** The space on the deletion's row and on the seed cleanup's. */
  const spaceWith = (imports: typeof importedOnce, disk?: FakeHomeOptions["disk"]) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({
        services: [...services],
        answer: watchedHome([seeding], imports),
        ...(disk === undefined ? {} : { disk })
      })
      yield* home.connect
      const { items } = yield* (yield* pairedApi).upcoming.list({ query: {} })
      return { space: rowsOf(items).map((row) => row[2]), calls: home.calls }
    })

  it.effect("its file replaced since by another: the torrent isn't the title's any more, its space isn't said", () =>
    Effect.gen(function*() {
      const replaced = [...importedOnce, importOf({ date: "2026-11-02T21:00:00Z", fileId: 901, from: null })]
      expect((yield* spaceWith(replaced)).space).toEqual([undefined, undefined])
    }).pipe(Effect.provide(TestApp)))

  it.effect("grabbed for it, imported by hand as another movie: it holds that movie's file, not this one's", () =>
    Effect.gen(function*() {
      const asWalker = [importOf({ date: "2026-10-25T21:00:00Z", fileId: 900, movieId: 56 })]
      expect((yield* spaceWith(asWalker)).space).toEqual([size, undefined])
      expect((yield* spaceWith(asWalker, imported)).space).toEqual([size, undefined])
    }).pipe(Effect.provide(TestApp)))

  /** What is kept of the torrent's space, once sure of it, after a working out with these imports. */
  const keptWith = (imports: typeof importedOnce) =>
    Effect.gen(function*() {
      const shown = yield* ShownSpaceBack
      yield* shown.rememberSeeds([seeding], new Map([[runner, size]]))
      yield* spaceWith(imports)
      return (yield* shown.seeds).get(runner)?.frees
    })

  it.effect("the space kept for a torrent tied to another movie since is forgotten: Gone won't say it", () =>
    Effect.gen(function*() {
      const asWalker = [importOf({ date: "2026-10-25T21:00:00Z", fileId: 900, movieId: 56 })]
      expect(yield* keptWith(asWalker)).toBeUndefined()
    }).pipe(Effect.provide(TestApp)))

  it.effect("the space kept for a torrent Quai is merely unsure of now (its file replaced) stays", () =>
    Effect.gen(function*() {
      const replaced = [...importedOnce, importOf({ date: "2026-11-02T21:00:00Z", fileId: 901, from: null })]
      expect(yield* keptWith(replaced)).toBe(size)
    }).pipe(Effect.provide(TestApp)))

  it.effect("grabbed, never imported (blocked): its space isn't said to be the title's", () =>
    Effect.gen(function*() {
      expect((yield* spaceWith([])).space).toEqual([undefined, undefined])
    }).pipe(Effect.provide(TestApp)))

  it.effect("the imports are read for the whole library in one call, none per title", () =>
    Effect.gen(function*() {
      const { calls } = yield* spaceWith(importedOnce)
      const history = calls.filter((call) => call.path.startsWith("/api/v3/history"))
      expect(history.filter((call) => !call.path.startsWith("/api/v3/history/since"))).toEqual([])
      expect(history.filter((call) => call.path.includes("eventType=downloadFolderImported"))).toHaveLength(1)
    }).pipe(Effect.provide(TestApp)))
})
