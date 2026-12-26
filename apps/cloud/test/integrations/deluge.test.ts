import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { delugeClient, noIncoming } from "@quai/domain/integrations/deluge.ts"
import { downloadClientConnection, downloadProgress } from "@quai/domain/integrations/downloadClients.ts"
import { readJson } from "@quai/domain/integrations/Integration.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { activity, andor, ctx, dune } from "./clients.ts"

const body = (name: string) => JSON.stringify(fixture(`deluge/${name}.json`))
/** A recorded answer, changed: what Deluge says of Dune. */
const withDune = (name: string, change: Record<string, unknown>) => {
  const recorded = fixture(`deluge/${name}.json`) as { result: Record<string, object> }
  return JSON.stringify({ ...recorded, result: { [dune]: { ...recorded.result[dune], ...change } } })
}
const answered = (result: unknown) => JSON.stringify({ result, error: null, id: 1 })
/** Deluge answers 200 to what it refuses: its `error` says so. */
const refused = JSON.stringify({ result: null, error: { message: "Unknown method", code: 2 }, id: 1 })
const on = (running: ReadonlyArray<string>, services: WatchContext["services"] = ["deluge"]) =>
  ctx(running.map(activity), services)

describe("Deluge's torrents", () => {
  const watcher = downloadProgress(delugeClient).watcher!

  it("one watch of the torrents followed, asked by POST: their hashes and the fields read", () => {
    expect(watcher.watches(on([]))).toEqual([])
    expect(watcher.watches(on([dune, andor]))).toEqual([{
      id: "deluge:torrents",
      service: "deluge",
      path: "/json",
      body: {
        method: "core.get_torrents_status",
        params: [{ id: [dune, andor] }, ["progress", "download_payload_rate", "eta"]],
        id: 1
      },
      everySeconds: 5
    }])
    expect(watcher.watches(on([dune], ["transmission", "deluge"]))).toHaveLength(1)
    expect(watcher.watches(on([dune], ["transmission"]))).toEqual([])
  })

  it.effect("reads progress (0 to 100 in Deluge) and speed; an ETA of 0 is one it can't tell", () =>
    Effect.gen(function*() {
      const [watch] = watcher.watches(on([dune]))
      const read = (answer: string) => watcher.read({ watch: watch!, status: 200, body: answer }, on([dune]))
      expect(yield* read(body("torrents-status-progress"))).toEqual([
        { type: "download.progress", downloadId: dune, values: { progress: 1, bytesPerSecond: 0 } }
      ])
      const going = withDune("torrents-status-progress", { progress: 42, download_payload_rate: 8_388_608, eta: 683 })
      expect((yield* read(going))[0]?.values).toEqual({
        progress: 0.42,
        bytesPerSecond: 8_388_608,
        remainingSeconds: 683
      })
    }))

  it.effect("a grab it no longer has is removed after a minute; an answer it refused removes nothing", () =>
    Effect.gen(function*() {
      const running = on([dune, "deadbeef".repeat(5)])
      const [watch] = watcher.watches(running)
      const read = (status: number, answer: string) => watcher.read({ watch: watch!, status, body: answer }, running)
      yield* read(200, body("torrents-status-progress"))
      yield* TestClock.adjust("1 minute")
      expect((yield* read(200, body("torrents-status-progress"))).map((event) => [event.type, event.downloadId]))
        .toEqual([
          ["download.progress", dune],
          ["download.removed", "deadbeef".repeat(5)]
        ])
      expect(yield* read(200, refused)).toEqual([])
      expect(yield* read(200, "<html>")).toEqual([])
      expect(yield* read(502, "")).toEqual([])
    }))
})

describe("Deluge's finished torrents", () => {
  const finished = (answer: string) => Option.getOrThrow(readJson(delugeClient.seeding.finishedRead.schema, answer))

  it("asks every torrent's fields, Deluge filtering nothing itself", () => {
    expect(delugeClient.seeding.finishedRead).toMatchObject({
      service: "deluge",
      path: "/json",
      body: { method: "core.get_torrents_status", params: [{}, expect.arrayContaining(["label", "is_finished"])] }
    })
  })

  it("the finished ones, in the words every client's are read with; no Label plugin, no category", () => {
    expect(finished(body("torrents-status"))).toEqual([{
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      category: "",
      progress: 1,
      ratio: 0,
      seeding_time: 5,
      private: true,
      state: "Seeding",
      size: 3_000_007,
      save_path: "/downloads/radarr",
      added_on: 1_797_320_657,
      completion_on: 1_797_320_657,
      tracker: "https://tracker.aurora.example/announce/abc123"
    }])
  })

  it("its label is its category; a ratio it can't tell (-1) is none; no tracker: empty; one still downloading is left out", () => {
    const [labelled] = finished(
      withDune("torrents-status", { label: "radarr", ratio: -1, trackers: [], state: "Paused" })
    )
    expect([labelled?.category, labelled?.ratio, labelled?.tracker, labelled?.state]).toEqual([
      "radarr",
      0,
      "",
      "Paused"
    ])
    expect(finished(withDune("torrents-status", { is_finished: false }))).toEqual([])
    expect(finished(answered({}))).toEqual([])
  })

  it("what it took and sent, every session counted, when it says them", () => {
    const [counted] = finished(withDune("torrents-status", { all_time_download: 3_000_007, total_uploaded: 1_500_000 }))
    expect([counted?.downloaded, counted?.uploaded]).toEqual([3_000_007, 1_500_000])
    const [silent] = finished(body("torrents-status"))
    expect([silent?.downloaded, silent?.uploaded]).toEqual([undefined, undefined])
    expect(delugeClient.seeding.finishedRead.body).toMatchObject({
      params: [{}, expect.arrayContaining(["all_time_download", "total_uploaded"])]
    })
  })

  it("a refused answer can't be read", () => {
    expect(Option.isNone(readJson(delugeClient.seeding.finishedRead.schema, refused))).toBe(true)
  })

  it("a torrent's files; a torrent it no longer has: none", () => {
    const read = delugeClient.seeding.filesRead(dune)
    expect(read.body).toEqual({ method: "core.get_torrent_status", params: [dune, ["files"]], id: 1 })
    expect(Option.getOrThrow(readJson(read.schema, body("torrent-status-files")))).toEqual([
      { name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX/Dune.nfo", size: 7 },
      { name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX/Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv", size: 3_000_000 }
    ])
    expect(Option.getOrThrow(readJson(read.schema, answered({})))).toEqual([])
  })
})

describe("Deluge's speeds and removal", () => {
  it("its session's speeds, for the Transfers tile, with what it says of incoming connections", () => {
    const transfer = Option.getOrThrow(readJson(delugeClient.transferRead.schema, body("session-status")))
    expect(transfer).toEqual({ dl_info_speed: 0, up_info_speed: 0, connection_status: "noIncoming" })
    const older = answered({ payload_download_rate: 12_400_000, payload_upload_rate: 3000 })
    expect(Option.getOrThrow(readJson(delugeClient.transferRead.schema, older))).toEqual({
      dl_info_speed: 12_400_000,
      up_info_speed: 3000
    })
    // What it took and sent since it started, when it counts them: the transfer readings' counters.
    const counting = answered({
      payload_download_rate: 0,
      payload_upload_rate: 0,
      total_payload_download: 48_000,
      total_payload_upload: 91_000
    })
    expect(Option.getOrThrow(readJson(delugeClient.transferRead.schema, counting))).toEqual({
      dl_info_speed: 0,
      up_info_speed: 0,
      dl_info_data: 48_000,
      up_info_data: 91_000
    })
  })

  it("takes torrents out with their files; one it couldn't is a refusal in its words", () => {
    expect(delugeClient.removal.call([dune, andor])).toEqual({
      service: "deluge",
      method: "POST",
      path: "/json",
      body: { method: "core.remove_torrents", params: [[dune, andor], true], id: 1 }
    })
    expect(delugeClient.removal.refusal(answered([]))).toBeUndefined()
    expect(delugeClient.removal.refusal(answered([[dune, "Torrent ID does not exist."]]))).toEqual(
      "Deluge: Torrent ID does not exist."
    )
    expect(delugeClient.removal.refusal(refused)).toEqual("Deluge's answer can't be read")
    expect(delugeClient.removal.refusal("<html>")).toEqual("Deluge's answer can't be read")
  })

  it("its refusals in French: its own words after its name, an answer that can't be read", () => {
    const french = (text: string | undefined) => inLanguage(text ?? "", "fr")
    expect(french(delugeClient.removal.refusal(answered([[dune, "Torrent ID does not exist."]])))).toBe(
      "Deluge\u00a0: Torrent ID does not exist."
    )
    expect(french(delugeClient.removal.refusal("<html>"))).toBe("La réponse de Deluge est illisible")
    const refusedPause = JSON.stringify({ result: null, error: {}, id: 1 })
    expect(delugeClient.pausing.refusal(refusedPause)).toEqual("Deluge: refused")
    expect(french(delugeClient.pausing.refusal(refusedPause))).toBe("Deluge\u00a0: refusé")
    expect(french(delugeClient.notConnectable[noIncoming]?.detail)).toBe(
      "Aucun pair ne l'atteint, il est donc à peine en seed. Vérifiez le port qui lui est redirigé."
    )
  })
})

describe("Deluge's connection (Not connectable)", () => {
  const incoming = (has: number) =>
    answered({ payload_download_rate: 0, payload_upload_rate: 0, has_incoming_connections: has })

  it.effect("its session asked every minute, while the home watches Not connectable and reaches it", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(delugeClient)).alertWatcher!
      expect(watcher.watches(on([]))).toEqual([{
        id: "deluge:connection",
        service: "deluge",
        path: "/json",
        body: {
          method: "core.get_session_status",
          params: [[
            "payload_download_rate",
            "payload_upload_rate",
            "has_incoming_connections",
            "total_payload_download",
            "total_payload_upload"
          ]],
          id: 1
        },
        everySeconds: 60
      }])
      expect(watcher.watches(on([], ["qbittorrent"]))).toEqual([])
    }))

  it.effect("no incoming connection is not connectable, one come in connectable again; a daemon that doesn't say says nothing", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection(delugeClient)).alertWatcher!
      const [watch] = watcher.watches(on([]))
      const read = (answer: string) => watcher.read({ watch: watch!, status: 200, body: answer }, on([]))
      const [closed] = yield* read(body("session-status"))
      expect(closed).toMatchObject({ kind: "notConnectable", scope: "deluge" })
      expect(closed?.raised.map((alert) => [alert.title, alert.detail, alert.over])).toEqual([[
        "Deluge isn't connectable",
        "No peer reaches it, so it hardly seeds. Check the port forwarded to it.",
        "Deluge is connectable again"
      ]])
      expect(closed?.raised.map((alert) => [inLanguage(alert.title, "fr"), inLanguage(alert.over, "fr")])).toEqual([[
        "Deluge n'est pas connectable",
        "Deluge est de nouveau connectable"
      ]])
      expect(yield* read(refused)).toEqual([])
      expect((yield* read(incoming(1)))[0]?.raised).toEqual([])
      expect(yield* read(answered({ payload_download_rate: 0, payload_upload_rate: 0 }))).toEqual([])
    }))
})

describe("Deluge's torrents, for Transfers", () => {
  const read = delugeClient.torrentsRead

  it("every torrent asked in one call, with the fields read", () => {
    expect(read.path).toBe("/json")
    expect(read.body).toEqual({
      method: "core.get_torrents_status",
      params: [{}, [
        "name",
        "progress",
        "state",
        "total_wanted",
        "ratio",
        "download_payload_rate",
        "upload_payload_rate",
        "eta",
        "time_added",
        "trackers"
      ]],
      id: 1
    })
  })

  it("each as the others say it: its progress out of 1, its state in small letters, an ETA of 0 one it can't tell", () => {
    const torrents = Option.getOrThrow(readJson(read.schema, body("torrents-status-all")))
    expect(torrents.map((torrent) => [torrent.state, torrent.progress, torrent.eta, torrent.ratio])).toEqual([
      ["downloading", 0.42, 683, 0],
      ["seeding", 1, 8_640_000, 2.41],
      ["paused", 1, 8_640_000, 0.53],
      ["error", 0.5, 8_640_000, 0]
    ])
    expect(torrents[0]).toEqual({
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      progress: 0.42,
      state: "downloading",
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
    expect(Option.getOrThrow(readJson(read.schema, answered({})))).toEqual([])
    expect(Option.isNone(readJson(read.schema, refused))).toBe(true)
  })
})
