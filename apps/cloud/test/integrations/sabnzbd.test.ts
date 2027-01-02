import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import type { Transfer } from "@quai/domain/integrations/downloadClient.ts"
import { torrentStateOf, unknownEta } from "@quai/domain/integrations/downloadClient.ts"
import { canRemove, downloadProgress, movedWithinMs, seeds } from "@quai/domain/integrations/downloadClients.ts"
import { readBody, type WatchContext } from "@quai/domain/integrations/Integration.ts"
import { qbittorrentClient } from "@quai/domain/integrations/qbittorrent.ts"
import { jobId, sabnzbdClient, secondsLeft } from "@quai/domain/integrations/sabnzbd.ts"
import { torrentFigures } from "@quai/domain/services/ServiceFigures.ts"
import { torrentOf } from "@quai/domain/services/Transfers.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixtureText } from "../fixtures.ts"
import { activity, alone, ctx, dune, followed } from "./clients.ts"

// The jobs the fixtures were recorded with, as Radarr and Sonarr give their ids to Quai: in lowercase.
const bunny = "sabnzbd_nzo_qxuqmlqz"
const sintel = "sabnzbd_nzo_upeyb_xo"
const body = (name: string) => fixtureText(`sabnzbd/${name}.json`)
const noJob = JSON.stringify({ queue: { version: "4.5.5", kbpersec: "0.00", slots: [] } })
const noHistory = JSON.stringify({ history: { slots: [] } })
const historyOf = (status: string, id = "SABnzbd_nzo_qxuqmlqz") =>
  JSON.stringify({ history: { slots: [{ nzo_id: id, status }] } })

const home = (running: ReadonlyArray<string>, services?: WatchContext["services"]) =>
  followed(sabnzbdClient, running, services)

describe("SABnzbd's downloads", () => {
  it("two watches of the jobs followed, their ids in SABnzbd's own case: its queue, and its history", () => {
    expect(home([]).watches).toEqual([])
    expect(home([sintel, bunny]).watches).toEqual([
      {
        id: "sabnzbd:torrents",
        service: "sabnzbd",
        path: "/api?mode=queue&nzo_ids=SABnzbd_nzo_qxuqmlqz%2CSABnzbd_nzo_upeyb_xo&output=json",
        everySeconds: 5
      },
      {
        id: "sabnzbd:finished",
        service: "sabnzbd",
        path: "/api?mode=history&nzo_ids=SABnzbd_nzo_qxuqmlqz%2CSABnzbd_nzo_upeyb_xo&output=json",
        everySeconds: 5
      }
    ])
    expect(jobId("SABNZBD_NZO_abc")).toBe("SABnzbd_nzo_abc")
  })

  it("each client is asked about the downloads that can be its own: a job isn't a torrent's hash", () => {
    const both = ctx([activity(dune), activity(bunny)], ["qbittorrent", "sabnzbd"])
    const paths = (client: typeof sabnzbdClient | typeof qbittorrentClient) =>
      downloadProgress(client.service).watcher!.watches(both).map((watch) => watch.path)
    expect(paths(qbittorrentClient)).toEqual([`/api/v2/torrents/info?hashes=${dune}`])
    expect(paths(sabnzbdClient)).toEqual([
      "/api?mode=queue&nzo_ids=SABnzbd_nzo_qxuqmlqz&output=json",
      "/api?mode=history&nzo_ids=SABnzbd_nzo_qxuqmlqz&output=json"
    ])
    // No job followed: SABnzbd isn't asked for a torrent.
    expect(downloadProgress("sabnzbd").watcher!.watches(ctx([activity(dune)], ["qbittorrent", "sabnzbd"])))
      .toEqual([])
  })

  it.effect("the job it takes has the queue's speed and its time left; the one waiting, its turn's", () =>
    Effect.gen(function*() {
      // Recorded: Big Buck Bunny at 45 %, Sintel waiting behind it.
      expect(yield* home([bunny, sintel]).queue(body("queue-ids"))).toEqual([
        ["download.progress", bunny, {
          progress: (715.26 - 392.68) / 715.26,
          bytesPerSecond: Math.round(14534.67 * 1024),
          remainingSeconds: 27
        }],
        ["download.progress", sintel, { progress: 0, bytesPerSecond: 0, remainingSeconds: 57 }]
      ])
    }))

  it.effect("a paused job, and one of a queue paused whole, tell no time left", () =>
    Effect.gen(function*() {
      expect(yield* home(["sabnzbd_nzo_md8nbcvw"]).queue(body("queue-paused"))).toEqual([
        ["download.progress", "sabnzbd_nzo_md8nbcvw", { progress: 0, bytesPerSecond: 0 }]
      ])
    }))

  it.effect("once it has all of it, the job is in its history: done, while it unpacks and after", () =>
    Effect.gen(function*() {
      const { after: history } = home([bunny])
      const done = [["download.progress", bunny, { progress: 1, bytesPerSecond: 0 }]]
      // Recorded: waiting to be unpacked (`Queued`), then `Completed`.
      expect(yield* history(body("history-unpacking"))).toEqual(done)
      expect(yield* history(body("history"))).toEqual(done)
    }))

  it.effect("moved from the queue to the history between two reads, it isn't removed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* history(noHistory)
      expect(yield* queue(body("queue-ids"))).toHaveLength(2)
      // Gone from the queue, the history's last answer from before it got there: in neither, for a moment.
      expect(yield* queue(noJob)).toEqual([])
      yield* TestClock.adjust(movedWithinMs - 1)
      expect(yield* tick).toEqual([])
      expect(yield* history(body("history"))).toHaveLength(1)
      yield* TestClock.adjust("1 minute")
      expect(yield* tick).toEqual([])
    }))

  it.effect("in neither after that moment, it is removed: deleted in SABnzbd, or failed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* history(noHistory)
      expect(yield* queue(noJob)).toEqual([])
      yield* TestClock.adjust(movedWithinMs)
      expect(yield* tick).toEqual([["download.removed", bunny]])
      // A failed job is one SABnzbd doesn't have: Radarr and Sonarr grab another release.
      const failed = home([bunny])
      yield* failed.queue(noJob)
      yield* TestClock.adjust(movedWithinMs)
      expect((yield* failed.after(historyOf("Failed"))).map(([type]) => type)).toEqual(["download.removed"])
    }))

  it.effect("its history not read yet, or not answering, nothing is removed", () =>
    Effect.gen(function*() {
      const { after: history, queue, tick } = home([bunny])
      yield* TestClock.adjust("5 minutes")
      yield* queue(noJob)
      yield* TestClock.adjust("1 minute")
      expect(yield* tick).toEqual([])
      expect(yield* history("API Key Incorrect", 403)).toEqual([])
      expect(yield* tick).toEqual([])
    }))

  it.effect("in a home without SABnzbd, a job is no client's: never asked for, never removed", () =>
    Effect.gen(function*() {
      const context = ctx([activity(bunny)], ["qbittorrent"])
      const watcher = downloadProgress("qbittorrent").watcher!
      expect(watcher.watches(context)).toEqual([])
      yield* TestClock.adjust("1 hour")
      expect(yield* watcher.tick!(context)).toEqual([])
    }))
})

describe("SABnzbd in Transfers and its service tile", () => {
  it("only ordinary priorities on active or queued jobs can be changed without resuming a job", () => {
    const slots = ["High", "Normal", "Low", "Force", "Repair", "Unknown", null, undefined].map((priority, index) => ({
      nzo_id: `SABnzbd_nzo_${index}`,
      filename: "One",
      mb: "1",
      mbleft: "1",
      priority,
      status: index === 0 ? "Downloading" : "Queued"
    }))
    const first = slots[0]!
    slots.push(
      { ...first, status: "Paused" },
      { ...first, status: "Fetching" },
      { ...first, status: "Unknown" },
      { ...first, nzo_id: "SABnzbd_nzo_1,SABnzbd_nzo_2" }
    )
    const priorities = (paused: boolean) => {
      const queue = { slots, version: "4.5.5", paused, kbpersec: "0" }
      return Option.getOrThrow(readBody(sabnzbdClient.torrentsRead, JSON.stringify({ queue })))
        .map((job) => job.jobPriority)
    }
    expect(priorities(false)).toEqual(["high", "normal", "low", ...Array(9).fill(undefined)])
    expect(priorities(true)).toEqual(Array(slots.length).fill(undefined))
  })

  it("sets one SABnzbd priority and requires a nonnegative queue position", () => {
    const { accepted, call, levels } = sabnzbdClient.priority
    expect(levels.map(({ value }) => call(bunny, value).path)).toEqual(
      [1, 0, -1].map((value) => `/api?mode=queue&name=priority&value=SABnzbd_nzo_qxuqmlqz&value2=${value}&output=json`)
    )
    expect(accepted("{\"position\":0}")).toBe(true)
    expect(accepted("{\"position\":4}")).toBe(true)
    for (const response of ["{\"position\":-1}", "{\"status\":false}", "{\"position\":null}", "bad"]) {
      expect(accepted(response)).toBe(false)
    }
  })

  const read = <A>(from: { readonly schema: unknown; readonly path: string }, name: string) =>
    Option.getOrThrow(readBody(from as never, body(name))) as A
  const listed = read<ReadonlyArray<Parameters<typeof torrentOf>[1]>>(sabnzbdClient.torrentsRead, "queue")

  it("one read of its whole queue says its jobs, its speed and its version", () => {
    const paths = [sabnzbdClient.torrentsRead, sabnzbdClient.transferRead, sabnzbdClient.versionRead].map((asked) =>
      asked.path
    )
    expect(paths).toEqual(Array(3).fill("/api?mode=queue&output=json"))
    expect(read(sabnzbdClient.versionRead, "queue")).toBe("4.5.5")
    const transfer = read<Transfer>(
      sabnzbdClient.transferRead,
      "queue"
    )
    // Usenet sends nothing, and SABnzbd counts no bytes Quai reads: no Transfer readings of it.
    expect(transfer).toEqual({ dl_info_speed: Math.round(14534.44 * 1024), up_info_speed: 0 })
  })

  it("its jobs as Transfers lists them: downloading or paused, never seeding, no ratio, no tracker", () => {
    expect(listed.map((job) => [job.name, torrentStateOf(job), job.dlspeed, job.eta])).toEqual([
      ["Big.Buck.Bunny.2008.1080p.WEB.x264-GRP", "downloading", Math.round(14534.44 * 1024), 27],
      ["Sintel.2010.1080p.BluRay.x264-GRP", "downloading", 0, 57],
      ["Tears.of.Steel.2012.1080p.WEB.x264-GRP", "paused", 0, unknownEta]
    ])
    expect(torrentOf(alone(sabnzbdClient), listed[0]!)).toEqual({
      hash: bunny,
      name: "Big.Buck.Bunny.2008.1080p.WEB.x264-GRP",
      client: "sabnzbd",
      instance: { id: "sabnzbd", name: "SABnzbd" },
      state: "downloading",
      progress: (715.26 - 393.39) / 715.26,
      sizeBytes: Math.round(715.26 * 1024 * 1024),
      down: Math.round(14534.44 * 1024),
      up: 0,
      remainingSeconds: 27,
      ratio: 0,
      addedAt: 1798439615,
      priority: { current: "normal", choices: ["high", "normal", "low"] },
      removable: true
    })
  })

  it("only the jobs still being processed, with no percentage inferred from their downloaded bytes", () => {
    const statuses = [
      "Queued",
      "QuickCheck",
      "Verifying",
      "Repairing",
      "Fetching",
      "Extracting",
      "Moving",
      "Running",
      "Completed",
      "Failed",
      "Unknown"
    ]
    const slots = statuses.map((status) => ({ status, name: status, nzo_id: status, bytes: 100 }))
    const jobs = Option.getOrThrow(readBody(sabnzbdClient.processingRead, JSON.stringify({ history: { slots } })))
    expect(jobs.map((job) => job.jobStage)).toEqual([
      "waiting",
      "verifying",
      "verifying",
      "repairing",
      "repairing",
      "unpacking",
      "moving",
      "runningScript"
    ])
    expect(jobs.every((job) => job.stageProgress === undefined)).toBe(true)
    expect(Option.getOrThrow(readBody(sabnzbdClient.processingRead, noHistory))).toEqual([])
  })

  it("queued at the head while idle is still waiting to download", () => {
    const slot = { nzo_id: "SABnzbd_nzo_a", filename: "A", status: "Queued", index: 0, mb: "1", mbleft: "1" }
    const queue = { version: "4.5.5", kbpersec: "0.00", slots: [slot] }
    const [job] = Option.getOrThrow(readBody(sabnzbdClient.torrentsRead, JSON.stringify({ queue })))
    expect(job).toMatchObject({ jobStage: "queued", dlspeed: 0 })
  })

  it("a queue paused whole: its jobs are paused, whatever each says of itself", () => {
    // Recorded on a queue paused whole: the job itself still says `Queued`.
    const whole = JSON.stringify({
      queue: {
        version: "4.5.5",
        paused: true,
        kbpersec: "0.00",
        slots: [{ nzo_id: "SABnzbd_nzo_a77rjumv", filename: "A", status: "Queued", mb: "214.58", mbleft: "214.58" }]
      }
    })
    const [job] = Option.getOrThrow(readBody(sabnzbdClient.torrentsRead, whole))
    expect([torrentStateOf(job!), job!.eta]).toEqual(["paused", unknownEta])
  })

  it("a job all taken but still in the queue isn't said seeding", () => {
    const full = JSON.stringify({
      queue: {
        version: "4.5.5",
        kbpersec: "0.00",
        slots: [{ nzo_id: "SABnzbd_nzo_a", filename: "A", status: "Downloading", mb: "10.00", mbleft: "0.00" }]
      }
    })
    const [job] = Option.getOrThrow(readBody(sabnzbdClient.torrentsRead, full))
    expect(torrentStateOf(job!)).toBe("downloading")
  })

  it("its tile counts its jobs and what they weigh, no seeding: it seeds nothing", () => {
    expect(seeds(sabnzbdClient)).toBe(false)
    expect(torrentFigures(listed, seeds(sabnzbdClient)).map((figure) => figure.what)).toEqual(["torrents", "size"])
    expect(torrentFigures(listed).map((figure) => figure.what)).toEqual(["torrents", "seeding", "size"])
  })

  it("a time left in hours, or in days past one; none it can tell while nothing comes down", () => {
    expect(secondsLeft("0:00:27")).toBe(27)
    expect(secondsLeft("2:03:04")).toBe(2 * 3600 + 3 * 60 + 4)
    expect(secondsLeft("1:02:03:04")).toBe(86_400 + 2 * 3600 + 3 * 60 + 4)
    expect([secondsLeft("0:00:00"), secondsLeft(undefined), secondsLeft("soon")]).toEqual(Array(3).fill(unknownEta))
  })

  it("pauses, resumes and removes its jobs with their files, by the ids it listed them with", () => {
    const ids = ["SABnzbd_nzo_qxuqmlqz", "SABnzbd_nzo_upeyb_xo"]
    const value = "SABnzbd_nzo_qxuqmlqz%2CSABnzbd_nzo_upeyb_xo"
    expect(sabnzbdClient.pausing.pause(ids)).toEqual([
      { service: "sabnzbd", method: "POST", path: `/api?mode=queue&name=pause&value=${value}&output=json` }
    ])
    expect(sabnzbdClient.pausing.resume(ids)[0]?.path).toBe(`/api?mode=queue&name=resume&value=${value}&output=json`)
    expect(canRemove(sabnzbdClient)).toBe(true)
    expect(sabnzbdClient.removal.call(ids).path).toBe(
      `/api?mode=queue&name=delete&value=${value}&del_files=1&output=json`
    )
  })

  it("what it didn't do, it answers 200 to: read as a refusal", () => {
    // Recorded: a job it has, then one it doesn't.
    expect(sabnzbdClient.removal.refusal("{\"status\":true,\"nzo_ids\":[\"SABnzbd_nzo_md8nbcvw\"]}")).toBeUndefined()
    const refused = sabnzbdClient.removal.refusal("{\"status\":false,\"nzo_ids\":[]}")
    expect(inLanguage(refused!, "en")).toBe("SABnzbd refused it")
    expect(inLanguage(sabnzbdClient.pausing.refusal("{\"status\": false}")!, "fr")).toBe("SABnzbd l'a refusé")
  })
})
