import { describe, expect, it } from "@effect/vitest"
import { downloadClientIntegrations, downloadProgress } from "@quai/domain/integrations/downloadClients.ts"
import { readBody } from "@quai/domain/integrations/Integration.ts"
import { rtorrentClient } from "@quai/domain/integrations/rtorrent.ts"
import { xmlRpcCall, xmlRpcMulticall } from "@quai/domain/integrations/xmlRpc.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixtureText } from "../fixtures.ts"
import { activity, ctx, dune } from "./clients.ts"

const body = (name: string) => fixtureText(`rtorrent/${name}.xml`)
const DUNE = dune.toUpperCase()
const on = (running: ReadonlyArray<string>) => ctx(running.map(activity), ["rtorrent"])

/** A `system.multicall` answer: each call's one number, or the fault rTorrent gives for a hash it doesn't have. */
const answers = (values: ReadonlyArray<number | "fault">) =>
  `<?xml version="1.0"?><methodResponse><params><param><value><array><data>${
    values.map((value) =>
      value === "fault"
        ? "<value><struct><member><name>faultCode</name><value><i4>-501</i4></value></member><member><name>faultString</name><value><string>Could not find info-hash.</string></value></member></struct></value>"
        : `<value><array><data><value><i8>${value}</i8></value></data></array></value>`
    ).join("")
  }</data></array></value></param></params></methodResponse>`

describe("rTorrent's torrents", () => {
  const watcher = downloadProgress(rtorrentClient).watcher!

  it("one watch of the torrents followed: three questions each in one XML-RPC call, their hashes in rTorrent's capitals", () => {
    expect(watcher.watches(on([]))).toEqual([])
    expect(watcher.watches(on([dune]))).toEqual([{
      id: "rtorrent:torrents",
      service: "rtorrent",
      path: "/RPC2",
      body: xmlRpcMulticall([
        { method: "d.completed_bytes", params: [DUNE] },
        { method: "d.size_bytes", params: [DUNE] },
        { method: "d.down.rate", params: [DUNE] }
      ]),
      everySeconds: 5
    }])
  })

  it.effect("reads progress and speed, and works the ETA out itself; a torrent it doesn't have (a fault) is left out", () =>
    Effect.gen(function*() {
      const running = on([dune, "deadbeef".repeat(5)])
      const [watch] = watcher.watches(running)
      const read = (status: number, answer: string) => watcher.read({ watch: watch!, status, body: answer }, running)
      // Recorded: Dune's three answers, then a fault and an answer for the hash rTorrent doesn't know.
      expect(yield* read(200, body("torrents-progress"))).toEqual([
        { type: "download.progress", downloadId: dune, values: { progress: 1, bytesPerSecond: 0 } }
      ])
      const going = answers([1_000_000, 4_000_000, 500_000, "fault", "fault", "fault"])
      expect((yield* read(200, going))[0]?.values).toEqual({
        progress: 0.25,
        bytesPerSecond: 500_000,
        remainingSeconds: 6
      })
      // No size yet (its metadata still fetched): no progress rather than a division by zero.
      expect((yield* read(200, answers([0, 0, 0])))[0]?.values).toEqual({ progress: 0, bytesPerSecond: 0 })
      yield* TestClock.adjust("1 minute")
      expect((yield* read(200, going)).map((event) => [event.type, event.downloadId])).toEqual([
        ["download.progress", dune],
        ["download.removed", "deadbeef".repeat(5)]
      ])
      // A fault for the whole call, a page of the web server in front, a 401: nothing read, nothing removed.
      expect(yield* read(200, body("fault"))).toEqual([])
      expect(yield* read(200, "<html><body>502 Bad Gateway</body></html>")).toEqual([])
      expect(yield* read(401, "")).toEqual([])
    }))
})

describe("rTorrent's finished torrents", () => {
  const read = rtorrentClient.seeding.finishedRead
  it("asks every torrent of its main view the fields read, its trackers joined", () => {
    expect([read.service, read.path]).toEqual(["rtorrent", "/RPC2"])
    expect(read.body).toContain("<methodName>d.multicall2</methodName>")
    expect(read.body).toContain("<string>d.custom1=</string>")
    expect(read.body).toContain("cat=\"$t.multicall=d.hash=,t.url=,cat=#\"")
    expect(read.body).toContain("<string>system.time=</string>")
  })

  it("the complete ones, in the words every client's are read with: lowercase hash, its label as category", () => {
    expect(Option.getOrThrow(readBody(read, body("torrents")))).toEqual([{
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      category: "radarr",
      progress: 1,
      ratio: 0,
      // rTorrent counts none: the time since it finished, by its own clock.
      seeding_time: 1174,
      private: true,
      state: "seeding",
      size: 3_000_007,
      save_path: "/downloads/radarr/Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      added_on: 1_797_321_157,
      completion_on: 1_797_320_710,
      tracker: "https://tracker.aurora.example/announce/abc123"
    }])
  })

  it("a ratio in thousandths; a stopped one; no tracker: empty; a finish after its clock: no negative seed time", () => {
    // Dune's row, in the order asked: its ratio the fifth value, whether it is active the ninth.
    const rows = body("torrents").split("<value><i8>")
    rows[2] = rows[2]!.replace(/^0</, "1500<")
    rows[5] = rows[5]!.replace(/^1</, "0<")
    const changed = rows.join("<value><i8>").replace(
      "<value><string>https://tracker.aurora.example/announce/abc123#</string></value>",
      "<value><string></string></value>"
    ).replace("<value><i8>1797321884</i8></value>", "<value><i8>1797320000</i8></value>")
    const [torrent] = Option.getOrThrow(readBody(read, changed))
    expect([torrent?.ratio, torrent?.state, torrent?.tracker, torrent?.seeding_time]).toEqual([1.5, "stopped", "", 0])
  })

  it("what it took and sent, asked last: an answer without them reads as before", () => {
    const asked = String(read.body)
    expect(asked.indexOf("d.up.total=")).toBeGreaterThan(asked.indexOf("system.time="))
    // Dune's row with its two totals after rTorrent's clock, its last value.
    const counted = body("torrents").replace(
      "<value><i8>1797321884</i8></value>",
      "<value><i8>1797321884</i8></value><value><i8>3000007</i8></value><value><i8>1500000</i8></value>"
    )
    const [torrent] = Option.getOrThrow(readBody(read, counted))
    expect([torrent?.downloaded, torrent?.uploaded]).toEqual([3_000_007, 1_500_000])
    const [before] = Option.getOrThrow(readBody(read, body("torrents")))
    expect([before?.downloaded, before?.uploaded]).toEqual([undefined, undefined])
  })

  it("no torrent: none; a fault can't be read", () => {
    const none =
      "<?xml version=\"1.0\"?><methodResponse><params><param><value><array><data></data></array></value></param></params></methodResponse>"
    expect(Option.getOrThrow(readBody(read, none))).toEqual([])
    expect(Option.isNone(readBody(read, body("fault")))).toBe(true)
  })

  it("a torrent's files, under the folder it says is its own", () => {
    const files = rtorrentClient.seeding.filesRead(dune)
    expect(files.body).toBe(xmlRpcCall("f.multicall", [DUNE, "", "f.path=", "f.size_bytes="]))
    expect(Option.getOrThrow(readBody(files, body("torrent-files")))).toEqual([
      { name: "Dune.nfo", size: 7 },
      { name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv", size: 3_000_000 }
    ])
  })
})

describe("rTorrent's speeds, and what it doesn't do", () => {
  it("its two speeds, for the Transfers tile; one it didn't answer counts for none", () => {
    const transfer = Option.getOrThrow(readBody(rtorrentClient.transferRead, body("speeds")))
    expect(transfer).toEqual({ dl_info_speed: 0, up_info_speed: 0 })
    const going = Option.getOrThrow(readBody(rtorrentClient.transferRead, answers([12_400_000, "fault"])))
    expect(going).toEqual({ dl_info_speed: 12_400_000, up_info_speed: 0 })
    // What it took and sent since it started, after the speeds: the transfer readings' counters.
    const counting = Option.getOrThrow(readBody(rtorrentClient.transferRead, answers([0, 228, 48_000, 91_000])))
    expect(counting).toEqual({ dl_info_speed: 0, up_info_speed: 228, dl_info_data: 48_000, up_info_data: 91_000 })
  })

  it.effect("it deletes no file and doesn't tell whether peers reach it: no removal, no connection watched", () =>
    Effect.gen(function*() {
      expect("removal" in rtorrentClient).toBe(false)
      const integrations = yield* downloadClientIntegrations()
      const watching = integrations.filter((integration) => integration.alertWatcher !== undefined)
      expect(watching.map((integration) => integration.service)).toEqual(["qbittorrent", "transmission", "deluge"])
    }))
})

describe("rTorrent's torrents, for Transfers", () => {
  const read = rtorrentClient.torrentsRead

  it("every torrent asked in one multicall", () => {
    expect(read.path).toBe("/RPC2")
    expect(read.body).toBe(xmlRpcCall("d.multicall2", [
      "",
      "main",
      "d.hash=",
      "d.name=",
      "d.size_bytes=",
      "d.completed_bytes=",
      "d.ratio=",
      "d.is_active=",
      "d.down.rate=",
      "d.up.rate=",
      "d.load_date=",
      "cat=\"$t.multicall=d.hash=,t.url=,cat=#\""
    ]))
  })

  it("each as the others say it: its hash in small letters, its ratio out of 1, its ETA worked out, stopped when not active", () => {
    const torrents = Option.getOrThrow(readBody(read, body("torrents-all")))
    expect(torrents.map((torrent) => [torrent.state, torrent.progress, torrent.eta, torrent.ratio])).toEqual([
      ["started", 0.25, 6, 0],
      ["started", 1, 8_640_000, 2.41],
      ["stopped", 1, 8_640_000, 0.53]
    ])
    expect(torrents[0]).toEqual({
      hash: dune,
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      progress: 0.25,
      state: "started",
      size: 4_000_000,
      ratio: 0,
      dlspeed: 500_000,
      upspeed: 102_400,
      eta: 6,
      added_on: 1_797_320_710,
      tracker: "https://tracker.aurora.example/announce/abc123"
    })
    expect(torrents[2]?.tracker).toBe("")
  })

  it("none: an empty list; a fault isn't read", () => {
    const none =
      `<?xml version="1.0"?><methodResponse><params><param><value><array><data></data></array></value></param></params></methodResponse>`
    expect(Option.getOrThrow(readBody(read, none))).toEqual([])
    expect(Option.isNone(readBody(read, body("fault")))).toBe(true)
  })
})
