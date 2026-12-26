import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { downloadProgress } from "@quai/domain/integrations/downloadClients.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { type Integration, Integrations } from "@quai/domain/integrations/Integration.ts"
import { qbittorrentClient } from "@quai/domain/integrations/qbittorrent.ts"

const qbittorrent = downloadProgress(qbittorrentClient)
import { radarr } from "@quai/domain/integrations/radarr.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { AddedToPick } from "@quai/domain/library/AddedToPick.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { DiskReadings } from "@quai/domain/storage/DiskReadings.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloud, makeFakeHome, settle } from "../fakeHome.ts"
import { fixture } from "../fixtures.ts"

const hash = "8f1c0e3a9b7d6c5e4f3a2b1c0d9e8f7a6b5c4d3e"

/** Fails and ticks recorded, from a watch that is always on. */
const failures: Array<string> = []
const ticks: Array<number> = []
const probe: Integration = {
  service: "quai",
  watcher: {
    watches: () => [{ id: "probe", service: "radarr", path: "/api/v3/system/status", everySeconds: 60 }],
    read: () => Effect.succeed([]),
    failed: (watch, reason) => Effect.sync(() => (failures.push(`${watch.id}: ${reason}`), [])),
    tick: () => Effect.sync(() => (ticks.push(ticks.length), []))
  },
  actions: {}
}

const layer = (
  integrations: ReadonlyArray<
    Integration | Effect.Effect<Integration, never, HomeReads | DiskReadings | Journal | AddedToPick>
  >
) =>
  cloud(
    Layer.effect(
      Integrations,
      Effect.all(
        integrations.map((integration) => Effect.isEffect(integration) ? integration : Effect.succeed(integration))
      )
    )
  )
    .pipe(Layer.provide(Layer.effect(Apns, makeApns(null))))

const setWatches = (home: { readonly received: ReadonlyArray<{ readonly _tag: string }> }) =>
  home.received.filter((message) => message._tag === "SetWatches").length

describe("hub", () => {
  it.effect("sends the watches the running activities need when they change, and only then", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      expect(home.state.watches).toEqual([])
      expect(setWatches(home)).toBe(1)

      yield* home.webhook("radarr", fixture("radarr/grab.json"))
      expect(home.state.watches.map((watch) => [watch.id, watch.path])).toEqual([[
        "qbittorrent:torrents",
        `/api/v2/torrents/info?hashes=${hash}`
      ]])
      expect(setWatches(home)).toBe(2)

      yield* home.snapshot(
        "qbittorrent:torrents",
        (fixture("qbittorrent/torrents-info.json") as Array<object>).slice(0, 1)
      )
      const [activity] = (yield* (yield* Activities).snapshot).activities.values()
      expect(activity?.values.progress).toBe(0.4199)
      // Same watches after the snapshot and after a heartbeat: nothing sent again.
      yield* (yield* Hub).beat
      expect(setWatches(home)).toBe(2)

      // A refresh (after an action) sends them again, so Quai Home reads them now.
      yield* (yield* Hub).refresh("qbittorrent")
      yield* settle
      expect(setWatches(home)).toBe(3)
      expect(home.received.at(-1)).toMatchObject({ _tag: "SetWatches", again: ["qbittorrent"] })

      // A service set from the console, maybe the same at another address: every watch is read again.
      yield* home.servicesChanged(home.state.services)
      expect(home.received.filter((use) => use._tag === "SetWatches").at(-1)).toMatchObject({ again: "all" })
      expect(setWatches(home)).toBe(4)

      // Imported: nothing shows progress anymore.
      yield* home.webhook("radarr", fixture("radarr/download.json"))
      expect(home.state.watches).toEqual([])
      expect(setWatches(home)).toBe(5)
    }).pipe(Effect.provide(layer([radarr, qbittorrent]))))

  it.effect("a snapshot that moves several downloads writes the activities once", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const grab = fixture("radarr/grab.json") as { readonly movie: object }
      const hashes = ["a", "b", "c"].map((letter) => letter.repeat(40))
      for (const [index, downloadId] of hashes.entries()) {
        yield* home.webhook("radarr", {
          ...grab,
          downloadId,
          movie: { ...grab.movie, id: 900 + index, tmdbId: 900 + index }
        })
      }
      const [torrent] = fixture("qbittorrent/torrents-info.json") as ReadonlyArray<object>
      const moved = (progress: number) => hashes.map((of) => ({ ...torrent, hash: of, progress }))
      yield* home.snapshot("qbittorrent:torrents", moved(0.2))

      const before = home.received.length
      yield* home.snapshot("qbittorrent:torrents", moved(0.6))
      const { activities } = yield* (yield* Activities).snapshot
      expect([...activities.values()].map((activity) => activity.values.progress)).toEqual([0.6, 0.6, 0.6])
      const written = home.received.slice(before).filter((use) =>
        use._tag === "StorePut" && use.key === "state/activities"
      )
      expect(written).toHaveLength(1)
    }).pipe(Effect.provide(layer([radarr, qbittorrent]))))

  it.effect("the journal's lines of its own, in French: linked, its services changed, a webhook Quai can't read", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["radarr", "qbittorrent"] })
      yield* home.connect
      yield* home.webhook("radarr", "not a webhook")
      // The fake home says its services as they were before each change: the second one says none.
      yield* home.servicesChanged([])
      yield* home.servicesChanged([])
      const entries = (yield* (yield* Journal).since(undefined)).entries.filter((entry) =>
        ["home.linked", "home.services", "webhook.unreadable"].includes(entry.kind)
      )
      expect(entries.map((entry) => entry.text)).toEqual([
        "Quai Home linked (Radarr, qBittorrent)",
        "Radarr sent a webhook Quai can't read",
        "Quai Home's services changed: Radarr, qBittorrent",
        "Quai Home's services changed: no service"
      ])
      expect(entries.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Quai Home relié (Radarr, qBittorrent)",
        "Radarr a envoyé un webhook que Quai ne sait pas lire",
        "Les services de Quai Home ont changé\u00a0: Radarr, qBittorrent",
        "Les services de Quai Home ont changé\u00a0: aucun service"
      ])
    }).pipe(Effect.provide(layer([radarr]))))

  it.effect("a grab the client never had, or dropped in its first minute, is removed though its answer stays the same", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      yield* home.webhook("radarr", fixture("radarr/grab.json"))
      yield* home.snapshot("qbittorrent:torrents", [])
      const hub = yield* Hub
      const going = Effect.map(
        (yield* Activities).snapshot,
        ({ activities }) => [...activities.values()].filter((activity) => activity.endedAt === null).length
      )
      yield* TestClock.adjust("59 seconds")
      yield* hub.beat
      expect(yield* going).toBe(1)
      // Nothing new from qBittorrent, so no snapshot: time alone tells.
      yield* TestClock.adjust("1 second")
      yield* hub.beat
      expect(yield* going).toBe(0)
      expect(home.state.watches).toEqual([])
    }).pipe(Effect.provide(layer([radarr, qbittorrent]))))

  it.effect("a grab sent to a Usenet client is never said removed: no client Quai reads can have it", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      yield* home.webhook("radarr", { ...(fixture("radarr/grab.json") as object), downloadId: "SABnzbd_nzo_p86tgx" })
      expect(home.state.watches).toEqual([])
      yield* TestClock.adjust("5 minutes")
      yield* (yield* Hub).beat
      const [activity] = (yield* (yield* Activities).snapshot).activities.values()
      expect(activity?.endedAt).toBe(null)
    }).pipe(Effect.provide(layer([radarr, qbittorrent]))))

  it.effect("watches what any iPhone's flows need, once: the union of their activities' watches", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const devices = yield* Devices
      const pair = Effect.gen(function*() {
        const { code } = yield* devices.createPairingCode
        return Option.getOrThrow(yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development" })).deviceId
      })
      const mathieu = yield* pair
      const julie = yield* pair
      const store = yield* FlowStore
      // Julie's download flow shows no progress; Mathieu's does: the torrent is watched, once.
      const download = (yield* store.of(julie)).find((flow) => flow.id === "download")!
      yield* store.save(julie, { ...download, steps: download.steps.map((step) => ({ ...step, show: {} })) })
      yield* home.webhook("radarr", fixture("radarr/grab.json"))
      expect((yield* (yield* Activities).snapshot).activities.size).toBe(2)
      expect(home.state.watches.map((watch) => watch.id)).toEqual(["qbittorrent:torrents"])

      // Mathieu wants no download flow anymore: nothing needs the torrent.
      yield* store.remove(mathieu, "download")
      yield* (yield* Hub).beat
      expect(home.state.watches).toEqual([])
    }).pipe(Effect.provide(layer([radarr, qbittorrent]))))

  it.effect("follows flow edits, sends the watches again to a home that reconnects, and only those it reaches", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({ services: ["qbittorrent"] })
      yield* home.connect
      // An iPhone with its own flows: the one edited below.
      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      const paired = yield* devices.pair({ code, name: "iPhone", apnsEnvironment: "development" })
      const iphone = Option.getOrThrow(paired).deviceId
      yield* home.webhook("radarr", fixture("radarr/grab.json"))
      // The probe watches Radarr, which this Quai Home doesn't reach.
      expect(home.state.watches.map((watch) => watch.id)).toEqual(["qbittorrent:torrents"])

      // Reconnected, Quai Home starts with no watch: they're sent again.
      yield* home.disconnect
      expect(home.state.watches).toEqual([])
      yield* home.connect
      expect(home.state.watches.map((watch) => watch.id)).toEqual(["qbittorrent:torrents"])

      // A flow whose downloading step no longer shows progress: no torrent watch.
      const store = yield* FlowStore
      const download = (yield* store.of(iphone)).find((flow) => flow.id === "download")!
      yield* store.save(iphone, { ...download, steps: download.steps.map((step) => ({ ...step, show: {} })) })
      yield* (yield* Hub).sync
      expect(home.state.watches).toEqual([])
    }).pipe(Effect.provide(layer([radarr, qbittorrent, probe]))))

  it.effect("a failed watch goes to its integration; the heartbeat ticks only while a home is connected", () =>
    Effect.gen(function*() {
      const hub = yield* Hub
      yield* hub.beat
      expect(ticks).toEqual([])
      const home = yield* makeFakeHome()
      yield* home.connect
      yield* home.failWatch("probe", "unreachable")
      yield* home.failWatch("unknown", "not allowed")
      expect(failures).toEqual(["probe: unreachable"])
      yield* hub.beat
      expect(ticks).toEqual([0])
      yield* home.disconnect
      yield* hub.beat
      expect(ticks).toEqual([0])
    }).pipe(Effect.provide(layer([probe]))))
})
