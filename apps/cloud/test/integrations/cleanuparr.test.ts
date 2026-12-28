import { describe, expect, it } from "@effect/vitest"
import { inLanguageDeep } from "@quai/api"
import { queuedMovie } from "@quai/domain/fixes/movies.ts"
import { queuedEpisodes } from "@quai/domain/fixes/series.ts"
import { QueuePage } from "@quai/domain/integrations/arr.ts"
import {
  cleanuparr,
  completion,
  excluding,
  isDownloadId,
  newRemovals,
  queuedByDownload,
  type QueueRules,
  removalNote,
  removalsRead,
  removalsWatchId,
  ruleLimit,
  settingsRead,
  slowRulesRead,
  stallRulesRead,
  strikesRead,
  type StruckDownload,
  stuckRemovals
} from "@quai/domain/integrations/cleanuparr.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Effect, Layer, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloud, makeFakeHome } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"

const now = Date.parse("2026-11-19T12:00:00Z")
const decode = <A>(read: { readonly schema: Schema.Codec<A, unknown> }, path: string) =>
  Schema.decodeUnknownSync(read.schema)(fixture(path))

const strikes = () => decode(strikesRead, "cleanuparr/strikes.json").items
const settings = () => decode(settingsRead, "cleanuparr/queue-cleaner.json")
const radarrQueue = () => Schema.decodeUnknownSync(QueuePage)(fixture("radarr/queue.json")).records

/** The rules' input, every download in Radarr's queue. */
const input = (
  downloads: ReadonlyArray<StruckDownload>,
  overrides: Partial<Parameters<typeof stuckRemovals>[0]> = {}
) => ({
  downloads,
  settings: settings(),
  stallRules: decode(stallRulesRead, "cleanuparr/stall-rules.json"),
  slowRules: decode(slowRulesRead, "cleanuparr/slow-rules.json"),
  nextRunAt: undefined,
  queued: (downloadId: string) => {
    const records = radarrQueue().filter((record) => record.downloadId?.toLowerCase() === downloadId.toLowerCase())
    return records.length === 0 ? undefined : { media: queuedMovie(records), records }
  },
  ...overrides
})

const struck = (types: ReadonlyArray<string>, fields: Partial<StruckDownload> = {}): StruckDownload => ({
  downloadItemId: "0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d09",
  downloadId: "C3D4E5F60718293A4B5C6D7E8F90123456789012",
  title: "Mouse.2025.MULTi.1080p.WEB.H264-SUPPLY",
  strikes: types.map((type, index) => ({ type, createdAt: `2026-11-19T11:${String(10 + index * 5)}:00+00:00` })),
  ...fields
})

describe("Cleanuparr: what it removes next", () => {
  it("reads its strikes, settings and rules as Cleanuparr 2.11 answers them", () => {
    expect(strikes().map((download) => [download.title.split(".")[0], download.strikes.length])).toEqual([
      ["The", 2],
      ["Amazing", 2],
      ["Mouse", 1],
      ["Dune", 4],
      ["Night", 2],
      ["Old", 3]
    ])
    // Every setting is kept, the ones Quai doesn't read too: Keep sends them all back.
    expect(settings()).toEqual(fixture("cleanuparr/queue-cleaner.json"))
  })

  it("a stall or slow rule's limit: the enabled rules covering how far it got, the lowest", () => {
    const rule = (maxStrikes: number, min: number, max: number, enabled = true) => ({
      enabled,
      maxStrikes,
      minCompletionPercentage: min,
      maxCompletionPercentage: max
    })
    const rules: QueueRules = [rule(3, 0, 50), rule(5, 50, 100), rule(2, 0, 100, false)]
    expect(ruleLimit(rules, 0)).toBe(3)
    expect(ruleLimit(rules, 50)).toBe(3)
    expect(ruleLimit(rules, 66.7)).toBe(5)
    // How far it got unknown: the soonest any rule removes it.
    expect(ruleLimit(rules, undefined)).toBe(3)
    expect(ruleLimit([rule(4, 20, 100)], 10)).toBe(0)
    expect(ruleLimit([], 10)).toBe(0)
    expect(completion(radarrQueue().slice(0, 1))).toBeCloseTo(66.67, 1)
  })

  it("one strike short of a limit, or at it and marked for removal; dry runs and turned-off checks never count", () => {
    const ids = (downloads: ReadonlyArray<StruckDownload>, overrides = {}) =>
      stuckRemovals(input(downloads, overrides)).map((detected) =>
        `${detected.fix.removal?.reason} ${detected.fix.removal?.strikes}/${detected.fix.removal?.maxStrikes}`
      )
    expect(ids([struck(["Stalled", "Stalled"])])).toEqual(["stalled 2/3"])
    expect(ids([struck(["Stalled"])])).toEqual([])
    expect(ids([struck(["Stalled", "Stalled", "Stalled"])])).toEqual([])
    expect(ids([struck(["Stalled", "Stalled", "Stalled"], { isMarkedForRemoval: true })])).toEqual(["stalled 3/3"])
    expect(ids([struck(["SlowSpeed", "SlowSpeed", "SlowSpeed", "SlowSpeed"])])).toEqual(["slow 4/5"])
    // SlowSpeed and SlowTime are counted apart, as Cleanuparr does.
    expect(ids([struck(["SlowSpeed", "SlowSpeed", "SlowTime", "SlowTime"])])).toEqual([])
    expect(ids([struck(["DownloadingMetadata", "DownloadingMetadata"])])).toEqual(["downloadingMetadata 2/3"])
    // Errored is off in the recorded settings (0 strikes).
    expect(ids([struck(["Errored", "Errored"])])).toEqual([])
    expect(
      ids([
        struck(["Stalled", "Stalled"], {
          strikes: struck(["Stalled", "Stalled"]).strikes.map((strike) => ({ ...strike, isDryRun: true }))
        })
      ])
    ).toEqual([])
    expect(ids([struck(["Stalled", "Stalled"], { isRemoved: true })])).toEqual([])
    expect(ids([struck(["DeadTorrent", "DeadTorrent"])])).toEqual([])
    // The closest to its limit wins: one strike left for the import, two for stalling.
    expect(ids([struck(["Stalled", "FailedImport", "FailedImport"])], {})).toEqual(["failedImport 2/3"])
  })

  it("names the *arr's title, Cleanuparr the release; a download no queue has is gone", () => {
    const [mouse] = stuckRemovals(input([struck(["Stalled", "Stalled"])], { nextRunAt: 1_700_000_000 }))
    expect(mouse).toEqual({
      fix: {
        id: "removal-0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d09",
        kind: "stuckRemoval",
        service: "cleanuparr",
        title: "Mouse",
        year: 2025,
        posterUrl: "https://image.tmdb.org/t/p/original/6WYrOc6VZbmBbEhAMuB7vKWd8oY.jpg",
        reason: "Stalled, no progress",
        since: Date.parse("2026-11-19T11:10:00Z") / 1000,
        actions: ["keep", "letGo"],
        removal: {
          release: "Mouse.2025.MULTi.1080p.WEB.H264-SUPPLY",
          reason: "stalled",
          strikes: 2,
          maxStrikes: 3,
          removesAt: 1_700_000_000
        }
      },
      target: {
        kind: "removal",
        downloadItemId: "0195f0e2-7c1a-7d3e-9a10-2f5e8b3c4d09",
        downloadId: "C3D4E5F60718293A4B5C6D7E8F90123456789012",
        libraryId: "movie:55"
      }
    })
    expect(
      stuckRemovals(input([struck(["Stalled", "Stalled"], { downloadId: "E5F60718293A4B5C6D7E8F9012345678901234AB" })]))
    ).toEqual([])
  })

  it("why it removes a download, in French, for each kind of strike", () => {
    const reason = (types: ReadonlyArray<string>, fields: Partial<StruckDownload> = {}) =>
      inLanguageDeep(stuckRemovals(input([struck(types, fields)])).map((detected) => detected.fix.reason), "fr")
    expect(reason(["Stalled", "Stalled"])).toEqual(["À l'arrêt, aucune progression"])
    expect(reason(["SlowSpeed", "SlowSpeed", "SlowSpeed", "SlowSpeed"])).toEqual(["Téléchargement trop lent"])
    expect(reason(["SlowTime", "SlowTime", "SlowTime", "SlowTime"])).toEqual(["Mettrait trop longtemps à finir"])
    expect(reason(["DownloadingMetadata", "DownloadingMetadata"])).toEqual([
      "Bloqué au téléchargement de ses métadonnées"
    ])
  })

  it("the title it downloads, the one its Upcoming row opens, only when Radarr or Sonarr knows it", () => {
    const [record] = radarrQueue()
    expect(queuedMovie([record!]).libraryId).toBe(`movie:${record!.movieId}`)
    // A release Radarr couldn't place: no movie, nothing to open.
    const { movie: _movie, ...unplaced } = record!
    expect(queuedMovie([{ ...unplaced, movieId: null }]).libraryId).toBeUndefined()
    expect(queuedMovie([unplaced]).libraryId).toBeUndefined()
    const sonarr = Schema.decodeUnknownSync(QueuePage)(fixture("sonarr/queue.json")).records
    const episode = sonarr.find((row) => row.series !== undefined)!
    expect(queuedEpisodes([episode]).libraryId).toBe(`series:${episode.seriesId}`)
    expect(queuedEpisodes([]).libraryId).toBeUndefined()
  })

  it("finds a download in the queues by id, any case, named from all its rows (a season pack has one per episode)", () => {
    const [record] = radarrQueue()
    const queued = queuedByDownload([{
      queued: (rows) => ({ title: `${rows.length} rows`, messages: [] }),
      records: [record!, { ...record!, id: 99 }]
    }])
    expect(queued(record!.downloadId!.toLowerCase())?.media.title).toBe("2 rows")
    expect(queued("0000000000000000000000000000000000000000")).toBeUndefined()
  })

  it("what the queue cleaner leaves alone, or all of it when it's off, is never planned", () => {
    const mouse = [struck(["Stalled", "Stalled"])]
    expect(
      stuckRemovals(
        input(mouse, { settings: { ...settings(), ignoredDownloads: ["c3d4e5f60718293a4b5c6d7e8f90123456789012"] } })
      )
    ).toEqual([])
    expect(stuckRemovals(input(mouse, { settings: { ...settings(), enabled: false } }))).toEqual([])
  })

  it("keep sends back what Cleanuparr answered, the download added to its ignore list", () => {
    const hash = "A1B2C3D4E5F60718293A4B5C6D7E8F9012345678"
    const recorded = fixture("cleanuparr/queue-cleaner.json") as Record<string, unknown>
    // A field Quai doesn't model, nulls, numbers written as Cleanuparr writes them: all sent back as they came.
    for (
      const answered of [recorded, {
        ...recorded,
        errored: null,
        ignoredDownloads: null,
        aFutureSetting: { nested: [1, 2.5] }
      }]
    ) {
      const body = Option.getOrThrow(excluding(JSON.stringify(answered), hash))
      const before = answered.ignoredDownloads as Array<string> | null
      expect(body).toEqual({ ...answered, ignoredDownloads: [...before ?? [], hash] })
    }
    // The rules read the same answer, nulls included.
    expect(Schema.decodeUnknownSync(settingsRead.schema)({ ...recorded, errored: null, ignoredDownloads: null }))
      .toMatchObject({ ignoredDownloads: null })
    expect(excluding("<html></html>", hash)).toEqual(Option.none())
    expect(excluding(JSON.stringify({ ...recorded, ignoredDownloads: "x" }), hash)).toEqual(Option.none())
  })

  it("keep is offered only for a download id Quai Home lets into the ignore list; otherwise only let it go", () => {
    // NZBGet's own number for a job: not the id Radarr gave it.
    const nzbget = "4711"
    const queued = () => ({ media: { title: "Mouse", messages: [] }, records: radarrQueue().slice(2, 3) })
    const [mouse] = stuckRemovals(input([struck(["Stalled", "Stalled"], { downloadId: nzbget })], { queued }))
    expect(mouse?.fix.actions).toEqual(["letGo"])
    expect(stuckRemovals(input([struck(["Stalled", "Stalled"])]))[0]?.fix.actions).toEqual(["keep", "letGo"])
  })
})

describe("Cleanuparr: the downloads Keep may add to its ignore list", () => {
  it("a download id is a torrent hash or a Usenet job's id, never a category, tag or tracker", () => {
    const hash = "A1B2C3D4E5F60718293A4B5C6D7E8F9012345678"
    expect(isDownloadId(hash)).toBe(true)
    expect(isDownloadId("SABnzbd_nzo_kyt1f0")).toBe(true)
    // The id Radarr gives a job it sends to NZBGet: 32 characters.
    expect(isDownloadId("5f0c2a8e9b7d4c1a8e3f6b2d9a4c7e10")).toBe(true)
    expect(isDownloadId(`SABnzbd_nzo_${"a".repeat(100)}`)).toBe(false)
    for (const id of ["12345", "radarr", hash.slice(1), `${hash}0`, "SABnzbd_nzo_", 42]) {
      expect(isDownloadId(id)).toBe(false)
    }
  })
})

describe("Cleanuparr: the journal of its removals", () => {
  const events = () => decode(removalsRead, "cleanuparr/events-removed.json").items

  it("says what it removed and why, never a dry run, oldest first", () => {
    const fresh = newRemovals(events(), Date.parse("2026-11-19T11:00:00Z"), new Set())
    expect(fresh.map(removalNote)).toEqual([
      {
        level: "info",
        source: "cleanuparr",
        kind: "cleanuparr.removed",
        text:
          "Cleanuparr removed Old.Movie.1999.720p.BluRay.x264-GROUP from the queue (stalled), and from the download client",
        headline: "Old Movie (1999)",
        subline: "Removed from the queue",
        metadata: [
          { label: "Reason", value: "Stalled" },
          { label: "Also", value: "From the download client" },
          { label: "Release", value: "Old.Movie.1999.720p.BluRay.x264-GROUP" }
        ],
        title: "Old.Movie.1999.720p.BluRay.x264-GROUP"
      },
      {
        level: "info",
        source: "cleanuparr",
        kind: "cleanuparr.removed",
        text: "Cleanuparr removed Some.Show.S03E04.1080p.WEB.h264-ETHEL from the queue (its import kept failing)",
        headline: "Some Show · S03E04",
        subline: "Removed from the queue",
        metadata: [
          { label: "Reason", value: "Its import kept failing" },
          { label: "Release", value: "Some.Show.S03E04.1080p.WEB.h264-ETHEL" }
        ],
        title: "Some.Show.S03E04.1080p.WEB.h264-ETHEL"
      }
    ])
    expect(newRemovals(events(), 0, new Set(events().map((event) => event.id)))).toEqual([])
  })

  it("says it in French: the reason with its capital, the release as it is", () => {
    const [first] = newRemovals(events(), Date.parse("2026-11-19T11:00:00Z"), new Set())
    expect(inLanguageDeep(removalNote(first!), "fr")).toEqual({
      level: "info",
      source: "cleanuparr",
      kind: "cleanuparr.removed",
      text:
        "Cleanuparr a retiré Old.Movie.1999.720p.BluRay.x264-GROUP de la file (à l'arrêt), ainsi que du client de téléchargement",
      headline: "Old Movie (1999)",
      subline: "Retiré de la file",
      metadata: [
        { label: "Raison", value: "À l'arrêt" },
        { label: "Aussi", value: "Du client de téléchargement" },
        { label: "Release", value: "Old.Movie.1999.720p.BluRay.x264-GROUP" }
      ],
      title: "Old.Movie.1999.720p.BluRay.x264-GROUP"
    })
    const unnamed = inLanguageDeep(removalNote({ ...first!, itemTitle: null, deleteReason: null }), "fr")
    expect([unnamed.text, unnamed.headline]).toEqual([
      "Cleanuparr a retiré un téléchargement de la file, ainsi que du client de téléchargement",
      "Un téléchargement"
    ])
  })

  const layer = cloud(
    Layer.effect(Integrations, Effect.map(cleanuparr, (integration) => [integration]))
  )
    .pipe(Layer.provide(Layer.effect(Apns, makeApns(null))))
  const removedLines = Effect.map(
    Effect.flatMap(Effect.service(Journal), (journal) => journal.since(undefined)),
    (tail) => tail.entries.filter((entry) => entry.kind === "cleanuparr.removed").map((entry) => entry.title)
  )

  it.effect("watched every 5 minutes while Quai Home reaches it; each removal logged once, the last hour's on a first read", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: ["radarr", "cleanuparr"] })
      yield* home.connect
      expect(home.watch(removalsWatchId)).toEqual({
        id: removalsWatchId,
        service: "cleanuparr",
        path: removalsRead.path,
        everySeconds: 300
      })

      yield* home.snapshot(removalsWatchId, fixture("cleanuparr/events-removed.json"))
      expect(yield* removedLines).toEqual([
        "Old.Movie.1999.720p.BluRay.x264-GROUP",
        "Some.Show.S03E04.1080p.WEB.h264-ETHEL"
      ])

      // A later read with one more removal logs only that one.
      const page = fixture("cleanuparr/events-removed.json") as { items: Array<Record<string, unknown>> }
      const later = {
        ...page.items[0],
        id: "0195f100-0004-7000-8000-000000000004",
        timestamp: "2026-11-19T11:59:00+00:00",
        itemTitle: "Late.Show.S01E01-GRP",
        deleteReason: "SlowTime"
      }
      yield* home.snapshot(removalsWatchId, { ...page, items: [later, ...page.items] })
      expect(yield* removedLines).toEqual([
        "Old.Movie.1999.720p.BluRay.x264-GROUP",
        "Some.Show.S03E04.1080p.WEB.h264-ETHEL",
        "Late.Show.S01E01-GRP"
      ])
    }).pipe(Effect.provide(layer)))

  it.effect("a Cloud that starts again goes on from its last removal line in the journal", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(now)
      const home = yield* makeFakeHome({ services: ["cleanuparr"] })
      // Logged by the Cloud before it restarted, when it read Old Movie's removal.
      home.journal.push({
        id: "0001763550000000-c000000",
        at: Date.parse("2026-11-19T11:25:00Z"),
        level: "info",
        source: "cleanuparr",
        kind: "cleanuparr.removed",
        text: "…"
      })
      yield* home.connect
      yield* home.snapshot(removalsWatchId, fixture("cleanuparr/events-removed.json"))
      expect(yield* removedLines).toEqual(["Some.Show.S03E04.1080p.WEB.h264-ETHEL"])
    }).pipe(Effect.provide(layer)))

  it.effect("not reached: not watched", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      expect(home.watch(removalsWatchId)).toBeUndefined()
    }).pipe(Effect.provide(layer)))
})
