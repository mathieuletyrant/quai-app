import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import { speeds } from "@quai/domain/integrations/downloadClient.ts"
import {
  downloadClientConnection,
  downloadClientOf,
  downloadClients,
  downloadProgress
} from "@quai/domain/integrations/downloadClients.ts"
import { readJson } from "@quai/domain/integrations/Integration.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { categoryOf, pausedByHand, transmissionClient } from "@quai/domain/integrations/transmission.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { download } from "../flows/helpers.ts"

const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
const andor = "c126d57d4aa3ef5f6e38df0b83de4732aa6b6c11"

const activity = (downloadId: string): Activity => ({
  key: `download|${downloadId}`,
  flowId: "download",
  subjectKey: `movie:${downloadId}`,
  title: "Dune",
  stepIndex: 1,
  tone: "active",
  values: {},
  downloadId,
  lookup: null,
  enteredAt: 0,
  movedAt: 0,
  lastEventAt: 0,
  endedAt: null,
  pushedAt: 0,
  pushedFingerprint: null
})

const ctx = (
  running: ReadonlyArray<Activity>,
  services: WatchContext["services"] = ["transmission"]
): WatchContext => ({
  flows: [download],
  running,
  services,
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})

const body = (name: string) => JSON.stringify(fixture(`transmission/${name}.json`))
/** A recorded answer, changed: what Transmission says of its first torrent. */
const withFirst = (name: string, change: Record<string, unknown>) => {
  const recorded = fixture(`transmission/${name}.json`) as { arguments: { torrents: Array<object> } }
  const [first, ...others] = recorded.arguments.torrents
  return JSON.stringify({ ...recorded, arguments: { torrents: [{ ...first, ...change }, ...others] } })
}
const refused = JSON.stringify({ arguments: {}, result: "method name not recognized" })

describe("the home's download client", () => {
  it("is the one Quai Home reaches; qBittorrent when it reaches both; none without", () => {
    expect(downloadClientOf(["radarr", "transmission"])).toBe(downloadClients.transmission)
    expect(downloadClientOf(["transmission", "qbittorrent"])).toBe(downloadClients.qbittorrent)
    expect(downloadClientOf(["radarr", "sonarr"])).toBeUndefined()
    expect(downloadClientOf([])).toBeUndefined()
  })
})

describe("Transmission's torrents", () => {
  const watcher = downloadProgress(transmissionClient).watcher!

  it("one watch of the torrents followed, asked by POST: their hashes and the fields read", () => {
    expect(watcher.watches(ctx([]))).toEqual([])
    expect(watcher.watches(ctx([activity(dune), activity(andor), activity(dune)]))).toEqual([{
      id: "transmission:torrents",
      service: "transmission",
      path: "/transmission/rpc",
      body: {
        method: "torrent-get",
        arguments: { ids: [dune, andor], fields: ["hashString", "percentDone", "rateDownload", "eta"] }
      },
      everySeconds: 5
    }])
  })

  it("a home that also reaches qBittorrent follows qBittorrent's: nothing is watched here", () => {
    expect(watcher.watches(ctx([activity(dune)], ["qbittorrent", "transmission"]))).toEqual([])
  })

  it.effect("reads progress and speed; an ETA it can't tell (-1, -2) is left out", () =>
    Effect.gen(function*() {
      const [watch] = watcher.watches(ctx([activity(dune)]))
      const read = (answer: string) => watcher.read({ watch: watch!, status: 200, body: answer }, ctx([]))
      expect(yield* read(body("torrent-get-progress"))).toEqual([
        { type: "download.progress", downloadId: dune, values: { progress: 1, bytesPerSecond: 0 } },
        { type: "download.progress", downloadId: andor, values: { progress: 0, bytesPerSecond: 0 } }
      ])
      const going = withFirst("torrent-get-progress", { percentDone: 0.42, rateDownload: 8_388_608, eta: 683 })
      expect((yield* read(going))[0]).toEqual({
        type: "download.progress",
        downloadId: dune,
        values: { progress: 0.42, bytesPerSecond: 8_388_608, remainingSeconds: 683 }
      })
      expect((yield* read(withFirst("torrent-get-progress", { eta: -2 })))[0]?.values).toEqual({
        progress: 1,
        bytesPerSecond: 0
      })
    }))

  it.effect("a grab it no longer has is removed after a minute; an answer it refused, or a 401, removes nothing", () =>
    Effect.gen(function*() {
      const running = [activity(dune), activity("deadbeef")]
      const [watch] = watcher.watches(ctx(running))
      const read = (status: number, answer: string) =>
        watcher.read({ watch: watch!, status, body: answer }, ctx(running))
      expect((yield* read(200, body("torrent-get-progress"))).map((event) => event.type)).toEqual([
        "download.progress",
        "download.progress"
      ])
      yield* TestClock.adjust("1 minute")
      expect((yield* read(200, body("torrent-get-progress"))).map((event) => [event.type, event.downloadId])).toEqual([
        ["download.progress", dune],
        ["download.progress", andor],
        ["download.removed", "deadbeef"]
      ])
      // Transmission answers 200 to what it refuses: its `result` says so.
      expect(yield* read(200, refused)).toEqual([])
      expect(yield* read(401, "Unauthorized")).toEqual([])
      expect(yield* read(200, "not json")).toEqual([])
    }))
})

describe("Transmission's finished torrents", () => {
  const finished = (answer: string) => Option.getOrThrow(readJson(transmissionClient.finishedRead.schema, answer))

  it("asks every torrent's fields, Transmission filtering nothing itself", () => {
    expect(transmissionClient.finishedRead).toMatchObject({
      service: "transmission",
      path: "/transmission/rpc",
      body: { method: "torrent-get" }
    })
  })

  it("only the finished ones, in the words every client's are read with", () => {
    expect(finished(body("torrent-get"))).toEqual([{
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      // No category in Transmission: the folder Radarr has it download to.
      category: "radarr",
      tags: "radarr,keep",
      progress: 1,
      ratio: 0,
      seeding_time: 5,
      private: true,
      state: "seeding",
      size: 3_000_007,
      save_path: "/downloads/radarr",
      added_on: 1_797_318_445,
      completion_on: 1_797_318_445,
      tracker: "https://tracker.aurora.example/announce/abc123"
    }])
  })

  it("a ratio it can't tell yet (-1) is none; no tracker, no label: empty; stopped by its limits, or paused by hand", () => {
    const [bare] = finished(withFirst("torrent-get", { uploadRatio: -1, trackers: [], labels: undefined, status: 0 }))
    expect([bare?.ratio, bare?.tracker, bare?.tags, bare?.state]).toEqual([0, "", "", pausedByHand])
    const [stopped] = finished(withFirst("torrent-get", { status: 0, isFinished: true }))
    expect(stopped?.state).toBe("stoppedFinished")
  })

  it("the category is the last folder it downloads to", () => {
    expect([categoryOf("/downloads/radarr"), categoryOf("/downloads/tv-sonarr/"), categoryOf("")]).toEqual([
      "radarr",
      "tv-sonarr",
      ""
    ])
  })

  it("a refused answer can't be read", () => {
    expect(Option.isNone(readJson(transmissionClient.finishedRead.schema, refused))).toBe(true)
  })

  it("a torrent's files, under its folder; a torrent it no longer has: none", () => {
    const read = transmissionClient.filesRead(dune)
    expect(read.body).toEqual({ method: "torrent-get", arguments: { ids: [dune], fields: ["files"] } })
    expect(Option.getOrThrow(readJson(read.schema, body("torrent-get-files")))).toEqual([
      { name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX/Dune.nfo", size: 7 },
      { name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX/Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv", size: 3_000_000 }
    ])
    const gone = JSON.stringify({ arguments: { torrents: [] }, result: "success" })
    expect(Option.getOrThrow(readJson(read.schema, gone))).toEqual([])
  })
})

describe("Transmission's speeds and removal", () => {
  it("its session's speeds, for the Services tile", () => {
    const transfer = Option.getOrThrow(readJson(transmissionClient.transferRead.schema, body("session-stats")))
    expect(transfer).toEqual({ dl_info_speed: 0, up_info_speed: 0 })
    expect(speeds(transmissionClient, { dl_info_speed: 12_400_000, up_info_speed: 3_000 })).toBe(
      "↓ 12.4 MB/s · ↑ 3 KB/s"
    )
  })

  it("takes torrents out with their files; a 200 that isn't a success is a refusal in its words", () => {
    expect(transmissionClient.removeCall([dune, andor])).toEqual({
      service: "transmission",
      method: "POST",
      path: "/transmission/rpc",
      body: { method: "torrent-remove", arguments: { ids: [dune, andor], "delete-local-data": true } }
    })
    expect(transmissionClient.refusal(JSON.stringify({ arguments: {}, result: "success" }))).toBeUndefined()
    expect(transmissionClient.refusal(refused)).toBe("Transmission: method name not recognized")
    expect(transmissionClient.refusal("<html>")).toBe("Transmission's answer can't be read")
  })
})

describe("Transmission's connection (Not connectable)", () => {
  const alertCtx = (services: WatchContext["services"] = ["transmission"]) => ctx([], services)
  const open = JSON.stringify({ arguments: { "port-is-open": true }, result: "success" })

  it.effect("its port tested every 5 minutes, while the home watches Not connectable and it is the home's client", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(transmissionClient)).alertWatcher!
      expect(watcher.watches(alertCtx())).toEqual([{
        id: "transmission:connection",
        service: "transmission",
        path: "/transmission/rpc",
        body: { method: "port-test" },
        everySeconds: 300
      }])
      expect(watcher.watches(alertCtx(["qbittorrent", "transmission"]))).toEqual([])
      expect(watcher.watches(alertCtx(["radarr"]))).toEqual([])
    }))

  it.effect("a closed port is not connectable, an open one connectable again; a test that didn't conclude says nothing", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(transmissionClient)).alertWatcher!
      const [watch] = watcher.watches(alertCtx())
      const read = (status: number, answer: string) => watcher.read({ watch: watch!, status, body: answer }, alertCtx())
      const [closed] = yield* read(200, body("port-test-closed"))
      expect(closed).toMatchObject({ kind: "notConnectable", scope: "transmission" })
      expect(closed?.raised.map((alert) => [alert.title, alert.detail, alert.over])).toEqual([[
        "Transmission isn't connectable",
        "Its port is closed: peers can't reach it, so it hardly seeds. Check the port forwarded to it.",
        "Transmission is connectable again"
      ]])
      // Its checker didn't answer it: no `port-is-open`, or a result that isn't a success.
      expect(yield* read(200, JSON.stringify({ arguments: {}, result: "success" }))).toEqual([])
      expect(yield* read(200, JSON.stringify({ arguments: {}, result: "portTested: http error 0" }))).toEqual([])
      expect(yield* read(401, "Unauthorized")).toEqual([])
      expect((yield* watcher.tick!(alertCtx()))[0]?.raised).toHaveLength(1)
      expect((yield* read(200, open))[0]?.raised).toEqual([])
    }))

  it.effect("Transmission no longer answering ends it silently: Service down tells it", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(transmissionClient)).alertWatcher!
      const [watch] = watcher.watches(alertCtx())
      yield* watcher.read({ watch: watch!, status: 200, body: body("port-test-closed") }, alertCtx())
      const [silenced] = yield* watcher.failed!(watch!, "unreachable", alertCtx())
      expect(silenced?.raised[0]).toMatchObject({
        silentOver: true,
        over: "Transmission no longer answers: its connection isn't read"
      })
      expect((yield* watcher.tick!(alertCtx()))[0]?.raised).toEqual([])
    }))
})
