import { describe, expect, it } from "@effect/vitest"
import { inLanguage, inLanguageDeep } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import { pausedByHand } from "@quai/domain/integrations/downloadClient.ts"
import { downloadClientConnection, downloadProgress } from "@quai/domain/integrations/downloadClients.ts"
import { readJson } from "@quai/domain/integrations/Integration.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { categoryOf, transmissionClient } from "@quai/domain/integrations/transmission.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { activity, andor, ctx as clientCtx, dune } from "./clients.ts"

const ctx = (running: ReadonlyArray<Activity>, services: WatchContext["services"] = ["transmission"]) =>
  clientCtx(running, services)

const body = (name: string) => JSON.stringify(fixture(`transmission/${name}.json`))
/** A recorded answer, changed: what Transmission says of its first torrent. */
const withFirst = (name: string, change: Record<string, unknown>) => {
  const recorded = fixture(`transmission/${name}.json`) as { arguments: { torrents: Array<object> } }
  const [first, ...others] = recorded.arguments.torrents
  return JSON.stringify({ ...recorded, arguments: { torrents: [{ ...first, ...change }, ...others] } })
}
const refused = JSON.stringify({ arguments: {}, result: "method name not recognized" })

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

  it("watched all the same in a home that also reaches qBittorrent, not in one that doesn't reach it", () => {
    expect(watcher.watches(ctx([activity(dune)], ["qbittorrent", "transmission"]))).toHaveLength(1)
    expect(watcher.watches(ctx([activity(dune)], ["qbittorrent"]))).toEqual([])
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
      const running = [activity(dune), activity("deadbeef".repeat(5))]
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
        ["download.removed", "deadbeef".repeat(5)]
      ])
      // Transmission answers 200 to what it refuses: its `result` says so.
      expect(yield* read(200, refused)).toEqual([])
      expect(yield* read(401, "Unauthorized")).toEqual([])
      expect(yield* read(200, "not json")).toEqual([])
    }))
})

describe("Transmission's finished torrents", () => {
  const finished = (answer: string) =>
    Option.getOrThrow(readJson(transmissionClient.seeding.finishedRead.schema, answer))

  it("asks every torrent's fields, Transmission filtering nothing itself", () => {
    expect(transmissionClient.seeding.finishedRead).toMatchObject({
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

  it("what it took and sent ever, when it says them", () => {
    const [counted] = finished(withFirst("torrent-get", { downloadedEver: 3_000_007, uploadedEver: 0 }))
    expect([counted?.downloaded, counted?.uploaded]).toEqual([3_000_007, 0])
    const [silent] = finished(body("torrent-get"))
    expect([silent?.downloaded, silent?.uploaded]).toEqual([undefined, undefined])
    expect(transmissionClient.seeding.finishedRead.body).toMatchObject({
      arguments: { fields: expect.arrayContaining(["downloadedEver", "uploadedEver"]) }
    })
  })

  it("the category is the last folder it downloads to", () => {
    expect([categoryOf("/downloads/radarr"), categoryOf("/downloads/tv-sonarr/"), categoryOf("")]).toEqual([
      "radarr",
      "tv-sonarr",
      ""
    ])
  })

  it("a refused answer can't be read", () => {
    expect(Option.isNone(readJson(transmissionClient.seeding.finishedRead.schema, refused))).toBe(true)
  })

  it("a torrent's files, under its folder; a torrent it no longer has: none", () => {
    const read = transmissionClient.seeding.filesRead(dune)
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
  it("its session's speeds, for the Transfers tile", () => {
    const transfer = Option.getOrThrow(readJson(transmissionClient.transferRead.schema, body("session-stats")))
    // With what it took and sent over every session: the transfer readings' counters.
    expect(transfer).toEqual({ dl_info_speed: 0, up_info_speed: 0, dl_info_data: 0, up_info_data: 0 })
    const counting = {
      arguments: {
        downloadSpeed: 5,
        uploadSpeed: 6,
        "cumulative-stats": { downloadedBytes: 48_000, uploadedBytes: 91_000 }
      },
      result: "success"
    }
    expect(Option.getOrThrow(readJson(transmissionClient.transferRead.schema, JSON.stringify(counting)))).toEqual({
      dl_info_speed: 5,
      up_info_speed: 6,
      dl_info_data: 48_000,
      up_info_data: 91_000
    })
    // One that doesn't say them: its speeds alone.
    const silent = { arguments: { downloadSpeed: 5, uploadSpeed: 6 }, result: "success" }
    expect(Option.getOrThrow(readJson(transmissionClient.transferRead.schema, JSON.stringify(silent)))).toEqual({
      dl_info_speed: 5,
      up_info_speed: 6
    })
  })

  it("takes torrents out with their files; a 200 that isn't a success is a refusal in its words", () => {
    expect(transmissionClient.removal.call([dune, andor])).toEqual({
      service: "transmission",
      method: "POST",
      path: "/transmission/rpc",
      body: { method: "torrent-remove", arguments: { ids: [dune, andor], "delete-local-data": true } }
    })
    expect(transmissionClient.removal.refusal(JSON.stringify({ arguments: {}, result: "success" }))).toBeUndefined()
    expect(transmissionClient.removal.refusal(refused)).toEqual("Transmission: method name not recognized")
    expect(transmissionClient.removal.refusal("<html>")).toEqual("Transmission's answer can't be read")
  })

  it("a refusal in French: Transmission's own word after its name, or that its answer can't be read", () => {
    expect(inLanguage(transmissionClient.removal.refusal(refused) ?? "", "fr"))
      .toBe("Transmission\u00a0: method name not recognized")
    expect(inLanguage(transmissionClient.removal.refusal("<html>") ?? "", "fr"))
      .toBe("La réponse de Transmission est illisible")
  })
})

describe("Transmission's connection (Not connectable)", () => {
  const alertCtx = (services: WatchContext["services"] = ["transmission"]) => ctx([], services)
  const open = JSON.stringify({ arguments: { "port-is-open": true }, result: "success" })

  it.effect("its port tested every 5 minutes, while the home watches Not connectable and reaches it", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(transmissionClient)).alertWatcher!
      expect(watcher.watches(alertCtx())).toEqual([{
        id: "transmission:connection",
        service: "transmission",
        path: "/transmission/rpc",
        body: { method: "port-test" },
        everySeconds: 300
      }])
      expect(watcher.watches(alertCtx(["qbittorrent", "transmission"]))).toHaveLength(1)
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
      expect(inLanguageDeep(closed, "fr")?.raised[0]?.detail).toBe(
        "Son port est fermé\u00a0: les pairs ne peuvent pas le joindre, donc il ne fait presque pas de seed. " +
          "Vérifiez le port redirigé vers lui."
      )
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

describe("Transmission's torrents, for Transfers", () => {
  const read = transmissionClient.torrentsRead

  it("every torrent asked in one call, with the fields read", () => {
    expect(read.path).toBe("/transmission/rpc")
    expect(read.body).toEqual({
      method: "torrent-get",
      arguments: {
        fields: [
          "hashString",
          "name",
          "percentDone",
          "status",
          "error",
          "sizeWhenDone",
          "uploadRatio",
          "rateDownload",
          "rateUpload",
          "eta",
          "addedDate",
          "trackers"
        ]
      }
    })
  })

  it("each as the others say it: stopped, unable to go on (a local error), an ETA it can't tell, a ratio it has none of", () => {
    const torrents = Option.getOrThrow(readJson(read.schema, body("torrent-get-all")))
    expect(torrents.map((torrent) => [torrent.state, torrent.progress, torrent.eta, torrent.ratio])).toEqual([
      ["started", 0.42, 683, 0],
      ["started", 1, 8_640_000, 2.41],
      ["stopped", 1, 8_640_000, 0.53],
      ["error", 0.5, 8_640_000, 0]
    ])
    expect(torrents[0]).toEqual({
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      progress: 0.42,
      state: "started",
      size: 3_000_007,
      ratio: 0,
      dlspeed: 8_388_608,
      upspeed: 102_400,
      eta: 683,
      added_on: 1_797_320_710,
      tracker: "https://tracker.aurora.example/announce/abc123"
    })
    expect(torrents[2]?.tracker).toBe("")
  })

  it("none: an empty list; an answer it refused isn't read", () => {
    const none = JSON.stringify({ arguments: { torrents: [] }, result: "success" })
    expect(Option.getOrThrow(readJson(read.schema, none))).toEqual([])
    expect(Option.isNone(readJson(read.schema, refused))).toBe(true)
  })
})
