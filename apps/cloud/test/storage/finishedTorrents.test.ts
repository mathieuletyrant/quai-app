import { describe, expect, it } from "@effect/vitest"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { seedingClientsOf } from "@quai/domain/integrations/downloadClients.ts"
import { onlyTorrents } from "@quai/domain/storage/Copies.ts"
import { TorrentReader } from "@quai/domain/storage/TorrentReader.ts"
import { Effect, Option } from "effect"
import { type FakeHomeOptions, makeFakeHome, recordedHome, type Recording } from "../fakeHome.ts"
import { TestApp } from "../testApp.ts"

const torrent = (hash: string) => ({
  hash,
  name: hash,
  category: "radarr",
  progress: 1,
  ratio: 1,
  seeding_time: 3600,
  state: "stalledUP",
  size: 100,
  save_path: "/downloads/"
})

/** qBittorrent seeding film A (imported) and film B (no longer in the library), one file each. */
const routes: Readonly<Record<string, Recording>> = {
  "qbittorrent GET /api/v2/torrents/info": { json: [torrent("AA"), torrent("BB")] },
  "qbittorrent GET /api/v2/torrents/files": (call) => ({
    json: [{ name: `${new URLSearchParams(call.path.split("?")[1]).get("hash")}.mkv`, size: 100 }]
  })
}
const disk: FakeHomeOptions["disk"] = {
  "/downloads/aa.mkv": { id: "a", links: 2 },
  "/downloads/bb.mkv": { id: "b", links: 1 }
}

const homeWith = (options: FakeHomeOptions, overrides: Readonly<Record<string, Recording>> = {}) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome({ services: ["qbittorrent"], answer: recordedHome(routes, overrides), ...options })
    yield* home.connect
    const torrentReader = yield* TorrentReader
    const finishedTorrents = yield* torrentReader.finishedTorrents(seedingClientsOf(yield* (yield* HomeReads).home))
    return { home, torrentReader, finishedTorrents }
  })

describe("the home's finished torrents", () => {
  it.effect("their files on the disk, and who else holds them", () =>
    Effect.gen(function*() {
      const { finishedTorrents, torrentReader } = yield* homeWith({ disk })
      expect(finishedTorrents.silent).toEqual([])
      const onDisk = yield* torrentReader.filesOnDisk(finishedTorrents)
      expect(onDisk.copies().map((set) => [set.torrents.map((one) => one.hash), onlyTorrents(set)])).toEqual([
        [["AA"], false],
        [["BB"], true]
      ])
      expect(onDisk.copiesOf(onDisk.files.get("aa")![0]!)).toEqual({ id: "a", seeded: 1, elsewhere: 1 })
    }).pipe(Effect.provide(TestApp)))

  it.effect("a client that doesn't answer is named; the others' torrents are there, but not for sure all", () =>
    Effect.gen(function*() {
      const { finishedTorrents, torrentReader } = yield* homeWith({
        services: ["qbittorrent", "transmission"],
        disk
      })
      expect(finishedTorrents.silent.map((client) => client.id)).toEqual(["transmission"])
      expect(finishedTorrents.torrents.map((one) => one.hash)).toEqual(["AA", "BB"])
      expect(Option.isNone(finishedTorrents.all)).toBe(true)
      expect((yield* torrentReader.filesOnDisk(finishedTorrents)).copies()).toHaveLength(2)
    }).pipe(Effect.provide(TestApp)))

  it.effect("the downloads not mounted: each file unseen, no copies", () =>
    Effect.gen(function*() {
      const { finishedTorrents, torrentReader } = yield* homeWith({})
      const onDisk = yield* torrentReader.filesOnDisk(finishedTorrents)
      expect(onDisk.files.get("aa")).toEqual([undefined])
      expect(onDisk.copies()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a torrent whose file names don't come back isn't there", () =>
    Effect.gen(function*() {
      const { finishedTorrents, torrentReader } = yield* homeWith({ disk }, {
        "qbittorrent GET /api/v2/torrents/files": { status: 500 }
      })
      const onDisk = yield* torrentReader.filesOnDisk(finishedTorrents)
      expect(onDisk.files.size).toBe(0)
      expect(onDisk.copies()).toEqual([])
    }).pipe(Effect.provide(TestApp)))

  it.effect("no download client: nothing, and nobody silent", () =>
    Effect.gen(function*() {
      const { finishedTorrents, torrentReader } = yield* homeWith({ services: ["radarr"] })
      expect(finishedTorrents.all).toEqual(Option.some([]))
      expect((yield* torrentReader.filesOnDisk(finishedTorrents)).copies()).toEqual([])
    }).pipe(Effect.provide(TestApp)))
})
