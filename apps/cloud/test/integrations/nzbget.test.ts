import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { torrentStateOf, unknownEta } from "@quai/domain/integrations/downloadClient.ts"
import { canRemove, makePresence, movedWithinMs, seeds } from "@quai/domain/integrations/downloadClients.ts"
import { readBody, type WatchContext } from "@quai/domain/integrations/Integration.ts"
import { nzbgetClient } from "@quai/domain/integrations/nzbget.ts"
import { sabnzbdClient } from "@quai/domain/integrations/sabnzbd.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixtureText } from "../fixtures.ts"
import { dune, followed } from "./clients.ts"

// The ids Radarr gave the jobs the fixtures were recorded with (`*drone`), which it keeps as their download ids.
const bunny = "5d2b1f0c9a3e4b7d8c6f1a2b3c4d5e6f"
const sintel = "0a1b2c3d4e5f60718293a4b5c6d7e8f9"
const body = (name: string) => fixtureText(`nzbget/${name}.json`)
const nothing = JSON.stringify({ version: "1.1", result: [] })
const historyOf = (status: string) =>
  JSON.stringify({ result: [{ Status: status, Parameters: [{ Name: "*drone", Value: bunny.toUpperCase() }] }] })

const home = (running: ReadonlyArray<string>, services?: WatchContext["services"]) =>
  followed(nzbgetClient, running, services)

describe("NZBGet's downloads", () => {
  it("two watches while a job is followed, of its whole queue and its history: it lists every job", () => {
    expect(home([]).watches).toEqual([])
    expect(home([bunny]).watches).toEqual([
      {
        id: "nzbget:torrents",
        service: "nzbget",
        path: "/jsonrpc",
        body: { method: "listgroups", params: [0], id: bunny },
        everySeconds: 5
      },
      {
        id: "nzbget:finished",
        service: "nzbget",
        path: "/jsonrpc",
        body: { method: "history", params: [false], id: bunny },
        everySeconds: 5
      }
    ])
  })

  it("a job's id is Radarr's own, 32 characters: no torrent's hash, no SABnzbd job", () => {
    expect([bunny, bunny.toUpperCase(), dune, "sabnzbd_nzo_qxuqmlqz", "12"].map(nzbgetClient.follows)).toEqual([
      true,
      true,
      false,
      false,
      false
    ])
    expect(sabnzbdClient.follows(bunny)).toBe(false)
    // A torrent followed in a home with NZBGet: NZBGet isn't asked.
    expect(home([dune], ["qbittorrent", "nzbget"]).watches).toEqual([])
  })

  it.effect("the jobs followed are picked in its queue by the id Radarr gave them; a job's speed is its own average", () =>
    Effect.gen(function*() {
      // Recorded: Big Buck Bunny downloading for 7 seconds, Sintel waiting, a third job paused that no one follows.
      const speed = Math.round(31_731_430 / 7)
      expect(yield* home([bunny, sintel]).queue(body("listgroups"))).toEqual([
        ["download.progress", bunny, {
          progress: (750_000_000 - 719_250_000) / 750_000_000,
          bytesPerSecond: speed,
          remainingSeconds: Math.round(719_250_000 / speed)
        }],
        ["download.progress", sintel, { progress: 0, bytesPerSecond: 0 }]
      ])
      expect(yield* home([sintel]).queue(body("listgroups"))).toHaveLength(1)
    }))

  it.effect("all taken and still in the queue while it unpacks: done", () =>
    Effect.gen(function*() {
      const unpacking = JSON.stringify({
        result: [{
          NZBID: 1,
          NZBName: "A",
          Status: "UNPACKING",
          PostStageProgress: 625,
          FileSizeLo: 705_032_704,
          FileSizeHi: 1,
          RemainingSizeLo: 0,
          RemainingSizeHi: 0,
          DownloadedSizeLo: 705_032_704,
          DownloadedSizeHi: 1,
          DownloadTimeSec: 100,
          Parameters: [{ Name: "*drone", Value: bunny }]
        }]
      })
      expect(yield* home([bunny]).queue(unpacking)).toEqual([
        ["download.progress", bunny, { progress: 1, bytesPerSecond: 0 }]
      ])
      // Listed in Transfers, it still isn't said seeding, and weighs its 5 GB.
      const [job] = Option.getOrThrow(readBody(nzbgetClient.torrentsRead, unpacking))
      expect(job).toMatchObject({ jobStage: "unpacking", stageProgress: 0.625 })
      expect([torrentStateOf(job!), job!.size]).toEqual(["downloading", 2 ** 32 + 705_032_704])
    }))

  it.effect("in its history once done; moved there between two reads, it isn't removed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* history(nothing)
      expect(yield* queue(body("listgroups"))).toHaveLength(1)
      // Recorded: Sintel alone left in the queue.
      expect(yield* queue(body("listgroups-next"))).toEqual([])
      yield* TestClock.adjust(movedWithinMs - 1)
      expect(yield* tick).toEqual([])
      // Recorded: `SUCCESS/HEALTH`.
      expect(yield* history(body("history"))).toEqual([
        ["download.progress", bunny, { progress: 1, bytesPerSecond: 0 }]
      ])
      yield* TestClock.adjust("1 minute")
      expect(yield* tick).toEqual([])
    }))

  it.effect("in neither after that moment, failed or deleted: removed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* history(nothing)
      yield* queue(nothing)
      expect(yield* tick).toEqual([])
      yield* TestClock.adjust(movedWithinMs)
      expect(yield* tick).toEqual([["download.removed", bunny]])
      for (const status of ["FAILURE/UNPACK", "DELETED/MANUAL"]) {
        const gone = home([bunny])
        yield* gone.queue(nothing)
        yield* TestClock.adjust(movedWithinMs)
        expect((yield* gone.after(historyOf(status))).map(([type]) => type)).toEqual(["download.removed"])
      }
      // A warning is still a job it has; its id is read whatever its case.
      const warned = home([bunny])
      yield* warned.queue(nothing)
      expect((yield* warned.after(historyOf("WARNING/SCRIPT"))).map(([type]) => type)).toEqual(["download.progress"])
    }))

  it.effect("another download followed changes its questions: Quai Home sends its answers again, though they list the same jobs", () =>
    Effect.gen(function*() {
      // Sintel alone is followed: both lists answer.
      const presence = makePresence()
      const first = followed(nzbgetClient, [sintel], ["nzbget"], presence)
      yield* TestClock.adjust("5 minutes")
      yield* first.queue(nothing)
      yield* first.after(nothing)
      // Big Buck Bunny is followed too, and is in neither: not said removed on answers from before it was followed.
      const both = followed(nzbgetClient, [sintel, bunny], ["nzbget"], presence)
      expect(both.watches.map((watch) => watch.body)).toEqual([
        { method: "listgroups", params: [0], id: `${sintel},${bunny}` },
        { method: "history", params: [false], id: `${sintel},${bunny}` }
      ])
      yield* TestClock.adjust(movedWithinMs)
      expect(yield* both.tick).toEqual([["download.removed", sintel]])
      // The answers its new questions get.
      yield* both.queue(nothing)
      yield* both.after(nothing)
      yield* TestClock.adjust(movedWithinMs)
      expect(yield* both.tick).toEqual([["download.removed", sintel], ["download.removed", bunny]])
    }))

  it.effect("NZBGet refusing its login says nothing: nothing is removed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* queue(nothing)
      expect(yield* history("", 401)).toEqual([])
      yield* TestClock.adjust("1 minute")
      expect(yield* tick).toEqual([])
    }))
})

describe("NZBGet in Transfers", () => {
  it("the same 250 jobs stay in History when NZBGet changes the order of tied timestamps", () => {
    const jobs = Array.from({ length: 251 }, (_, NZBID) => ({
      NZBID,
      NZBName: "Job",
      Status: "SUCCESS/ALL",
      HistoryTime: 100
    }))
    const ids = (result: typeof jobs) =>
      Option.getOrThrow(readBody(nzbgetClient.historyRead, JSON.stringify({ result }))).map(({ id }) => id)
    const first = ids(jobs)
    expect(first).toHaveLength(250)
    expect(ids(jobs.reverse())).toEqual(first)
  })

  it("history names failed moves and scans, omitting warnings, deleted jobs and private URLs", () => {
    const result = [
      { NZBID: 1, NZBName: "One", Status: "FAILURE/MOVE" },
      { NZBID: 2, NZBName: "Two", Status: "FAILURE/SCAN" },
      { NZBID: 3, NZBName: "Three", Status: "WARNING/SPACE" },
      { NZBID: 4, NZBName: "Four", Status: "DELETED/MANUAL" },
      { NZBID: 5, NZBName: "Five", Status: "FAILURE/BAD", FileSizeLo: 4, FileSizeHi: 2 ** 31 },
      { NZBID: 6, NZBName: "Six", Status: "UNKNOWN" },
      { NZBID: 7, NZBName: "https://example.org/nzb?key=private", Status: "FAILURE/FETCH" },
      { NZBID: 8, NZBName: "Eight", Status: "FAILURE/UNPACK" },
      { NZBID: 9, NZBName: "Nine", Status: "FAILURE/FETCH" },
      { NZBID: 10, NZBName: "Ten", Status: "FAILURE/HEALTH" },
      { NZBID: 11, NZBName: "Eleven", Status: "FAILURE/NEW" }
    ]
    expect(Option.getOrThrow(readBody(nzbgetClient.historyRead, JSON.stringify({ result })))).toEqual([
      { id: "1", name: "One", failure: "move" },
      { id: "2", name: "Two", failure: "download" },
      { id: "5", name: "Five", failure: "unknown" },
      { id: "8", name: "Eight", failure: "unpack" },
      { id: "9", name: "Nine", failure: "download" },
      { id: "10", name: "Ten", failure: "download" },
      { id: "11", name: "Eleven", failure: "unknown" }
    ])
  })

  it("its speed and what it took since it started, for the Transfer readings; nothing sent", () => {
    expect(Option.getOrThrow(readBody(nzbgetClient.transferRead, body("status")))).toEqual({
      dl_info_speed: 4_532_729,
      up_info_speed: 0,
      dl_info_data: 31_729_109,
      up_info_data: 0
    })
    expect(Option.getOrThrow(readBody(nzbgetClient.versionRead, "{\"version\" : \"1.1\",\"result\" : \"26.0\"}"))).toBe(
      "26.0"
    )
  })

  it("its jobs by NZBGet's own number, downloading or paused, a time left only for the one that downloads", () => {
    const listed = Option.getOrThrow(readBody(nzbgetClient.torrentsRead, body("listgroups")))
    expect(listed.map((job) => [job.hash, job.name, torrentStateOf(job), job.eta === unknownEta])).toEqual([
      ["1", "Big.Buck.Bunny.2008.1080p.WEB.x264-GRP", "downloading", false],
      ["2", "Sintel.2010.1080p.BluRay.x264-GRP", "downloading", true],
      ["3", "Tears.of.Steel.2012.1080p.WEB.x264-GRP", "paused", true]
    ])
    expect([seeds(nzbgetClient), canRemove(nzbgetClient)]).toEqual([false, true])
  })

  it("only the current stage has progress, never a queued, finished or unmeasured job", () => {
    const group = (JSON.parse(body("listgroups")) as { result: Array<object> }).result[0]
    const result = [
      "QUEUED",
      "PP_QUEUED",
      "VERIFYING_SOURCES",
      "REPAIRING",
      "MOVING",
      "EXECUTING_SCRIPT",
      "POST_UNPACK_RENAMING",
      "POST_DOWNLOAD_RENAMING",
      "QS_QUEUED",
      "QS_EXECUTING",
      "PP_FINISHED"
    ]
      .map((Status, index) => ({ ...group, Status, PostStageProgress: [123, 200, 250, -1, 1001, "unknown"][index] }))
    const jobs = Option.getOrThrow(readBody(nzbgetClient.torrentsRead, JSON.stringify({ result })))
    expect(jobs.map((job) => [job.jobStage, job.stageProgress])).toEqual([
      ["queued", undefined],
      ["waiting", undefined],
      ["verifying", 0.25],
      ["repairing", undefined],
      ["moving", undefined],
      ["runningScript", undefined],
      ["processing", undefined],
      ["processing", undefined],
      ["waiting", undefined],
      ["runningScript", undefined]
    ])
  })

  it("what it didn't do, it answers 200 to: a result of false, or an error", () => {
    // Recorded: a job it has, one it doesn't, a method it doesn't know.
    expect(nzbgetClient.pausing.refusal("{\"version\" : \"1.1\",\"result\" : true}")).toBeUndefined()
    const refused = nzbgetClient.pausing.refusal("{\"version\" : \"1.1\",\"result\" : false}")
    expect(inLanguage(refused!, "fr")).toBe("NZBGet l'a refusé")
    const unknown =
      "{\"version\" : \"1.1\",\"error\" : {\"name\" : \"JSONRPCError\",\"code\" : 1,\"message\" : \"Invalid procedure\"}}"
    expect(inLanguage(nzbgetClient.removal.refusal(unknown)!, "en")).toBe("NZBGet refused it")
  })
})
