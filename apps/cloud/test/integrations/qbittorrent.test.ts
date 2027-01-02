import { describe, expect, it } from "@effect/vitest"
import { defaultAlertSettings, inLanguage } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import {
  downloadClientConnection,
  downloadProgress,
  makeConnectionState as connectionStateOf,
  removedDetail,
  removedDownloads,
  torrentsWatchId as watchIdOf
} from "@quai/domain/integrations/downloadClients.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { qbittorrentClient, Torrents } from "@quai/domain/integrations/qbittorrent.ts"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { download } from "../flows/helpers.ts"
import { alone } from "./clients.ts"

const qbittorrent = downloadProgress("qbittorrent")
const qbittorrentConnection = downloadClientConnection("qbittorrent")

const torrentsWatchId = watchIdOf("qbittorrent")

const activity = (stepIndex: number, downloadId: string | null): Activity => ({
  key: `download|${downloadId}`,
  flowId: "download",
  subjectKey: `movie:${downloadId}`,
  title: "Dune",
  stepIndex,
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

const ctx = (running: ReadonlyArray<Activity>): WatchContext => ({
  flows: [download],
  running,
  services: ["qbittorrent"],
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})

describe("qBittorrent", () => {
  const watcher = qbittorrent.watcher!

  it("watches the torrents of the activities whose step shows progress, in one stable watch", () => {
    expect(watcher.watches(ctx([activity(0, null), activity(2, "c".repeat(40))]))).toEqual([])
    expect(
      watcher.watches(ctx([activity(1, "b".repeat(40)), activity(1, "a".repeat(40)), activity(1, "a".repeat(40))]))
    ).toEqual([{
      id: torrentsWatchId,
      service: "qbittorrent",
      path: `/api/v2/torrents/info?hashes=${"a".repeat(40)}%7C${"b".repeat(40)}`,
      everySeconds: 5
    }])
  })

  it("asks nothing about a grab sent to a Usenet client: its job id is no torrent's", () => {
    expect(watcher.watches(ctx([activity(1, "SABnzbd_nzo_p86tgx"), activity(1, "3f2a9c5e7b1d4e6f8a0b2c4d6e8f0a1b")])))
      .toEqual([])
  })

  it.effect("reads progress, speed and ETA from the torrents; an unknown ETA is left out", () =>
    Effect.gen(function*() {
      const [watch] = watcher.watches(ctx([activity(1, "a".repeat(40))]))
      const events = yield* watcher.read({
        watch: watch!,
        status: 200,
        body: JSON.stringify(fixture("qbittorrent/torrents-info.json"))
      }, ctx([activity(1, "a".repeat(40))]))
      expect(events).toEqual([
        {
          type: "download.progress",
          downloadId: "8f1c0e3a9b7d6c5e4f3a2b1c0d9e8f7a6b5c4d3e",
          values: { progress: 0.4199, bytesPerSecond: 8388608, remainingSeconds: 683 }
        },
        {
          type: "download.progress",
          downloadId: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
          values: { progress: 0, bytesPerSecond: 0 }
        }
      ])
      expect(yield* watcher.read({ watch: watch!, status: 403, body: "Forbidden" }, ctx([]))).toEqual([])
      expect(yield* watcher.read({ watch: watch!, status: 200, body: "not json" }, ctx([]))).toEqual([])
    }))

  // Rings of Power S03E07: Sonarr grabbed one release, marked it failed and grabbed another. The
  // first one left qBittorrent; its activity must not wait at 0 % forever.
  it("a grab qBittorrent no longer has is removed, once the client had a minute to add it", () => {
    const torrents = Schema.decodeUnknownSync(Torrents)(fixture("real/qbittorrent/torrents-info.json"))
    const kept = torrents[0]!.hash.toLowerCase()
    const running = [{ ...activity(1, kept), enteredAt: 0 }, { ...activity(1, "gone"), enteredAt: 0 }, {
      ...activity(1, "gone"),
      key: "other|gone",
      enteredAt: 0
    }]
    expect(removedDownloads(running, (id) => id !== kept, 59_999)).toEqual([])
    expect(removedDownloads(running, (id) => id !== kept, 60_000)).toEqual([
      { type: "download.removed", downloadId: "gone", values: { detail: removedDetail } }
    ])
  })

  it.effect("the read reports the removed grabs with the progress of the others", () =>
    Effect.gen(function*() {
      const running = [activity(1, "8f1c0e3a9b7d6c5e4f3a2b1c0d9e8f7a6b5c4d3e"), activity(1, "deadbeef".repeat(5))]
      yield* TestClock.adjust("1 minute")
      const [watch] = watcher.watches(ctx(running))
      const events = yield* watcher.read({
        watch: watch!,
        status: 200,
        body: JSON.stringify(fixture("qbittorrent/torrents-info.json"))
      }, ctx(running))
      expect(events.map((event) => [event.type, event.downloadId])).toEqual([
        ["download.progress", "8f1c0e3a9b7d6c5e4f3a2b1c0d9e8f7a6b5c4d3e"],
        ["download.progress", "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"],
        ["download.removed", "deadbeef".repeat(5)]
      ])
      // An answer qBittorrent couldn't give removes nothing.
      expect(yield* watcher.read({ watch: watch!, status: 403, body: "Forbidden" }, ctx(running))).toEqual([])
    }))
})

/** Each state as `up`, or `since:<what it says>` while it isn't connectable. */
const said = (
  states: ReadonlyArray<
    { readonly raised: ReadonlyArray<{ readonly detail?: string | undefined; readonly measure?: unknown }> }
  >
) =>
  states.map((state) => {
    const raised = state.raised[0]
    if (raised === undefined) return "up"
    return `${(raised.measure as { readonly since: number }).since}:${raised.detail}`
  })

const firewalledDetail = "Firewalled: peers can't reach it, so it hardly seeds. Check the port forwarded to it."

describe("qBittorrent's connection (Not connectable)", () => {
  const alertCtx = (alerts = defaultAlertSettings, services: WatchContext["services"] = ["qbittorrent"]) => ({
    ...ctx([]),
    alerts,
    services
  })

  it.effect("one watch of its transfer info every minute, while the home watches Not connectable and reaches it", () =>
    Effect.gen(function*() {
      const watcher = (yield* qbittorrentConnection).alertWatcher!
      expect(watcher.watches(alertCtx())).toEqual([
        { id: "qbittorrent:connection", service: "qbittorrent", path: "/api/v2/transfer/info", everySeconds: 60 }
      ])
      expect(
        watcher.watches(alertCtx({ ...defaultAlertSettings, notConnectable: { enabled: false, afterMinutes: 15 } }))
      )
        .toEqual([])
      expect(watcher.watches(alertCtx(defaultAlertSettings, ["radarr"]))).toEqual([])
    }))

  it("connectable on the first answer (one left from before a restart ends); not connectable since the first answer that isn't", () => {
    const state = connectionStateOf(alone(qbittorrentClient))
    expect(said(state.observe("connected", 0))).toEqual(["up"])
    expect(said(state.observe("firewalled", 1000))).toEqual([`1000:${firewalledDetail}`])
    // The streak keeps its start; what it says follows qBittorrent.
    expect(said(state.observe("disconnected", 61_000))).toEqual([
      "1000:Disconnected: it reaches no peer, so it neither downloads nor seeds."
    ])
    expect(said(state.going())).toEqual(["1000:Disconnected: it reaches no peer, so it neither downloads nor seeds."])
    expect(inLanguage(qbittorrentClient.notConnectable.disconnected.detail, "fr")).toBe(
      "Déconnecté\u00a0: il ne joint aucun pair, donc il ne télécharge rien et ne fait pas de seed."
    )
    expect(inLanguage(qbittorrentClient.notConnectable.firewalled.detail, "fr")).toBe(
      "Derrière un pare-feu\u00a0: les pairs ne peuvent pas le joindre, donc il ne fait presque pas de seed. " +
        "Vérifiez le port redirigé vers lui."
    )
    expect(state.observe("firewalled", 62_000)[0]?.raised.map((alert) => [alert.title, alert.over])).toEqual([[
      "qBittorrent isn't connectable",
      "qBittorrent is connectable again"
    ]])
    expect(said(state.observe("connected", 120_000))).toEqual(["up"])
    expect(state.going()).toEqual([])
    // An answer without a status (it never left one out) says nothing.
    expect(state.observe(undefined, 130_000)).toEqual([])
  })

  it("qBittorrent no longer answering ends the streak silently: marked, then over at the next tick", () => {
    const state = connectionStateOf(alone(qbittorrentClient))
    expect(state.notAnswering()).toEqual([])
    state.observe("firewalled", 1000)
    const [silenced] = state.notAnswering()
    expect(silenced?.raised.map((alert) => [alert.silentOver, alert.over])).toEqual([[
      true,
      "qBittorrent no longer answers: its connection isn't read"
    ]])
    expect(said(state.going())).toEqual(["up"])
    expect(state.going()).toEqual([])
    // Back, still firewalled: a new streak from then.
    expect(said(state.observe("firewalled", 90_000))).toEqual([`90000:${firewalledDetail}`])
  })

  it.effect("a 5xx or a failed read is qBittorrent not answering", () =>
    Effect.gen(function*() {
      const watcher = (yield* qbittorrentConnection).alertWatcher!
      const [watch] = watcher.watches(alertCtx())
      const firewalled = JSON.stringify(fixture("qbittorrent/transfer-info-firewalled.json"))
      yield* watcher.read({ watch: watch!, status: 200, body: firewalled }, alertCtx())
      const [silenced] = yield* watcher.read({ watch: watch!, status: 502, body: "Bad Gateway" }, alertCtx())
      expect(silenced?.raised[0]?.silentOver).toBe(true)
      expect(said(yield* watcher.tick!(alertCtx()))).toEqual(["up"])
      yield* watcher.read({ watch: watch!, status: 200, body: firewalled }, alertCtx())
      const [failed] = yield* watcher.failed!(watch!, "unreachable", alertCtx())
      expect(failed?.raised[0]?.silentOver).toBe(true)
    }))

  it.effect("reads qBittorrent's answer; one it couldn't give, or can't be read, says nothing; the heartbeat says again what goes on", () =>
    Effect.gen(function*() {
      const watcher = (yield* qbittorrentConnection).alertWatcher!
      const [watch] = watcher.watches(alertCtx())
      yield* TestClock.adjust("1 minute")
      const read = (status: number, body: unknown) =>
        watcher.read({ watch: watch!, status, body: JSON.stringify(body) }, alertCtx())
      expect(yield* watcher.tick!(alertCtx())).toEqual([])
      expect(said(yield* read(200, fixture("qbittorrent/transfer-info-firewalled.json")))).toEqual([
        `60000:${firewalledDetail}`
      ])
      // A refusal while it logs in again, or an answer it can't read, says nothing.
      expect(yield* read(403, "Forbidden")).toEqual([])
      expect(yield* read(200, { unexpected: true })).toEqual([])
      yield* TestClock.adjust("15 minutes")
      expect(said(yield* watcher.tick!(alertCtx()))).toEqual([`60000:${firewalledDetail}`])
      expect(said(yield* read(200, fixture("qbittorrent/transfer-info.json")))).toEqual(["up"])
      expect(yield* watcher.tick!(alertCtx())).toEqual([])
    }))
})

describe("qBittorrent's finished torrents", () => {
  it("what each took and sent, as it answered them: its own words, read as they come", () => {
    // Recorded, its tracker left out of the recording.
    const [recorded] = fixture("real/qbittorrent/torrents-info.json") as Array<Record<string, unknown>>
    const [torrent] = Schema.decodeUnknownSync(qbittorrentClient.seeding.finishedRead.schema)([
      { ...recorded, tracker: "" }
    ])
    expect([torrent?.downloaded, torrent?.uploaded, torrent?.size]).toEqual([3_074_398_132, 944_656_277, 3_069_933_130])
    const { downloaded: _downloaded, uploaded: _uploaded, ...without } = recorded!
    const [silent] = Schema.decodeUnknownSync(qbittorrentClient.seeding.finishedRead.schema)([
      { ...without, tracker: "" }
    ])
    expect([silent?.downloaded, silent?.uploaded]).toEqual([undefined, undefined])
  })
})

describe("qBittorrent's torrents, for Transfers", () => {
  const read = qbittorrentClient.torrentsRead

  it("a torrent's numeric priority does not turn it into a Usenet job or lose the queue", () => {
    const torrents = Schema.decodeUnknownSync(read.schema)(fixture("qbittorrent/torrents-all.json"))
    const queued = torrents.map((torrent) => ({ ...torrent, priority: 1 }))
    expect(Schema.decodeUnknownSync(read.schema)(queued)).toEqual(torrents)
  })

  it("every torrent, in one call, read as qBittorrent says them", () => {
    expect(read.path).toBe("/api/v2/torrents/info")
    const torrents = Schema.decodeUnknownSync(read.schema)(fixture("qbittorrent/torrents-all.json"))
    expect(torrents.map((torrent) => [torrent.state, torrent.progress, torrent.eta])).toEqual([
      ["downloading", 0.4199, 683],
      ["uploading", 1, 8_640_000],
      ["stoppedUP", 1, 8_640_000],
      ["missingFiles", 0.5, 8_640_000]
    ])
    expect(torrents[0]).toMatchObject({
      hash: "8bb0fb90441a2c49557697a3f0b5ebf949cd540e",
      size: 9_876_543_210,
      ratio: 0.01,
      dlspeed: 8_388_608,
      upspeed: 102_400,
      added_on: 1_797_320_710,
      tracker: "https://tracker.aurora.example/announce/abc123"
    })
  })

  it("none: an empty list", () => {
    expect(Schema.decodeUnknownSync(read.schema)([])).toEqual([])
  })
})
