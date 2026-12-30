import { describe, expect, it } from "@effect/vitest"
import type { SeedingClientService } from "@quai/api"
import {
  CleanuparrDownloadCleaner,
  DownloadCleanerSettings
} from "@quai/domain/integrations/cleanuparrDownloadCleaner.ts"
import type { DownloadCleaner, DownloadCleanerReader } from "@quai/domain/integrations/DownloadCleaner.ts"
import type { FinishedTorrent } from "@quai/domain/integrations/downloadClient.ts"
import { seedingClientsOf } from "@quai/domain/integrations/downloadClients.ts"
import { nothingOnDisk, onDiskOf } from "@quai/domain/storage/Copies.ts"
import { FinishedTorrents } from "@quai/domain/storage/FinishedTorrents.ts"
import { seedItems } from "@quai/domain/upcoming/Rows.ts"
import {
  carryOverReads,
  type OwnReads,
  plansOf,
  reachOf,
  readCopies,
  silentOf,
  type StackReads,
  upcomingSinceOf
} from "@quai/domain/upcoming/Upcoming.ts"
import { Effect, Option, Schema } from "effect"
import { fixture } from "../fixtures.ts"

const everything = { services: ["radarr", "sonarr", "cleanuparr", "qbittorrent", "reclaimerr"] as const }

/** The home's only client of its service. */
const only = (service: SeedingClientService) => seedingClientsOf({ services: [service] })[0]!

/** A reading: each service's part `Some` when it answered. */
const stackOf = (
  answered: { radarr: boolean; qbittorrent: boolean },
  mark: string,
  client: SeedingClientService = "qbittorrent"
): StackReads => ({
  calendars: {
    values: {
      movies: answered.radarr ? Option.some([{ title: `movie ${mark}` }] as never) : Option.none(),
      episodes: Option.some([{ title: `episode ${mark}` }] as never)
    },
    unavailable: answered.radarr ? [] : ["radarr"]
  },
  downloadCleaner: Option.some({ mark } as never),
  downloadCleanerNextRunAt: Option.some(undefined),
  finishedTorrents: new FinishedTorrents([{
    client: only(client),
    answer: answered.qbittorrent ? Option.some([{ hash: mark }] as never) : Option.none()
  }])
})

const read = (stack: StackReads) => ({ today: "2026-12-08", stack, library: undefined })

describe("Upcoming's own reads, worked out", () => {
  it("a silent service: what it read last, since the first working out it missed", () => {
    const reach = reachOf(everything)
    const first = carryOverReads(undefined, read(stackOf({ radarr: true, qbittorrent: true }, "a")), [], 0)
    const silentStack = stackOf({ radarr: false, qbittorrent: false }, "b")
    const silent = silentOf(reach, silentStack)
    expect(silent).toEqual(["radarr", "qbittorrent"])
    const second = carryOverReads(first, read(silentStack), silent, 300)
    expect(second.stack.calendars.values.movies).toEqual(first.stack.calendars.values.movies)
    expect(second.stack.finishedTorrents).toEqual(first.stack.finishedTorrents)
    // Sonarr answered: its part is this reading's.
    expect(second.stack.calendars.values.episodes).toEqual(silentStack.calendars.values.episodes)
    expect(second.since).toEqual([{ service: "radarr", at: 300 }, { service: "qbittorrent", at: 300 }])
    const third = carryOverReads(second, read(silentStack), silent, 600)
    expect(third.since.map((entry) => entry.at)).toEqual([300, 300])
    // Answering again: since is forgotten.
    expect(carryOverReads(third, read(stackOf({ radarr: true, qbittorrent: true }, "c")), [], 900).since).toEqual([])
  })

  it("a service no longer reached is neither read nor kept", () => {
    const first = carryOverReads(undefined, read(stackOf({ radarr: true, qbittorrent: true }, "a")), [], 0)
    const unreached = {
      ...stackOf({ radarr: true, qbittorrent: false }, "b"),
      finishedTorrents: new FinishedTorrents([])
    }
    const silent = silentOf(reachOf({ services: ["radarr", "sonarr"] }), unreached)
    expect(silent).toEqual([])
    expect(carryOverReads(first, read(unreached), silent, 300).stack.finishedTorrents.answers).toEqual([])
  })

  it("since: Upcoming's own for what it reads, the To fix list's too for Reclaimerr and Cleanuparr", () => {
    const own: OwnReads = {
      ...read(stackOf({ radarr: false, qbittorrent: true }, "a")),
      silent: ["radarr", "cleanuparr"],
      since: [{ service: "radarr", at: 600_000 }, { service: "cleanuparr", at: 600_000 }]
    }
    const toFix = {
      since: [
        { service: "radarr" as const, at: 60_000 },
        { service: "cleanuparr" as const, at: 120_000 },
        { service: "reclaimerr" as const, at: 180_000 }
      ]
    }
    expect(upcomingSinceOf(["radarr", "reclaimerr", "cleanuparr"], own, toFix)).toEqual([
      { service: "radarr", since: 600 },
      { service: "reclaimerr", since: 180 },
      { service: "cleanuparr", since: 120 }
    ])
  })

  it("since: an instance with its own name says it, each its own time", () => {
    const [local, seedbox] = seedingClientsOf({
      services: ["qbittorrent", "qbittorrent-2"],
      instances: { "qbittorrent-2": { name: "Seedbox" } }
    })
    const own = (silent: OwnReads["since"]): OwnReads => ({
      ...read({
        ...stackOf({ radarr: true, qbittorrent: true }, "a"),
        finishedTorrents: new FinishedTorrents([{ client: local!, answer: Option.none() }, {
          client: seedbox!,
          answer: Option.none()
        }])
      }),
      silent: silent.map((entry) => entry.service),
      since: silent
    })
    const first = { service: "qbittorrent", at: 60_000 } as const
    const second = { service: "qbittorrent-2", at: 600_000 } as const
    expect(upcomingSinceOf(["qbittorrent"], own([first, second]), { since: [] })).toEqual([
      { service: "qbittorrent", name: "qBittorrent", since: 60 },
      { service: "qbittorrent", name: "Seedbox", since: 600 }
    ])
    // The first alone, unnamed: as it always was.
    expect(upcomingSinceOf(["qbittorrent"], own([first]), { since: [] })).toEqual([
      { service: "qbittorrent", since: 60 }
    ])
  })

  it("each download client reached is read, and the one that didn't answer said silent: its part alone is kept", () => {
    const reach = reachOf({ services: ["radarr", "sonarr", "cleanuparr", "transmission"] })
    expect([reach.clients.map((client) => client.service), reach.downloadCleaner?.service]).toEqual([
      ["transmission"],
      "cleanuparr"
    ])
    const first = carryOverReads(
      undefined,
      read(stackOf({ radarr: true, qbittorrent: true }, "a", "transmission")),
      [],
      0
    )
    const silentStack = stackOf({ radarr: true, qbittorrent: false }, "b", "transmission")
    const silent = silentOf(reach, silentStack)
    expect(silent).toEqual(["transmission"])
    const second = carryOverReads(first, read(silentStack), silent, 300)
    expect(second.stack.finishedTorrents).toEqual(first.stack.finishedTorrents)
    expect(second.since).toEqual([{ service: "transmission", at: 300 }])
    // Without a download client, no seed cleanup can be planned.
    expect(reachOf({ services: ["radarr", "cleanuparr"] })).toMatchObject({ clients: [], downloadCleaner: undefined })
    // Two clients, one silent: the other's torrents are this reading's, and together they aren't sure.
    const both = reachOf({ services: ["cleanuparr", "qbittorrent", "deluge"] })
    expect(both.clients.map((client) => client.service)).toEqual(["qbittorrent", "deluge"])
    const finishedTorrents = [
      { client: only("qbittorrent"), answer: Option.some([{ hash: "q" }] as never) },
      { client: only("deluge"), answer: Option.none() }
    ]
    expect(silentOf(both, { ...silentStack, finishedTorrents: new FinishedTorrents(finishedTorrents) })).toEqual([
      "deluge"
    ])
    expect(Option.isNone(new FinishedTorrents(finishedTorrents).all)).toBe(true)
    expect(
      new FinishedTorrents([finishedTorrents[0]!, {
        client: only("deluge"),
        answer: Option.some([{ hash: "d" }] as never)
      }]).all
    )
      .toEqual(
        Option.some([{ hash: "q" }, { hash: "d" }])
      )
    expect(new FinishedTorrents([]).all).toEqual(Option.some([]))
  })

  it("seed cleanups are planned for each client's torrents, by the rules Cleanuparr has for that client", () => {
    const settings = Schema.decodeUnknownSync(DownloadCleanerSettings)(fixture("cleanuparr/download-cleaner.json"))
    const [qbittorrent] = settings.clients
    const downloadCleaner = new CleanuparrDownloadCleaner({
      ...settings,
      clients: [qbittorrent!, { ...qbittorrent!, downloadClientTypeName: "Deluge" }]
    })
    const torrent = (hash: string): FinishedTorrent => ({
      hash,
      name: "Our.House.S01.1080p",
      category: "tv-sonarr",
      progress: 1,
      ratio: 0.3,
      seeding_time: 0,
      private: true,
      state: "uploading",
      size: 1,
      save_path: "/downloads",
      added_on: 0,
      completion_on: 0,
      tracker: ""
    })
    const stack = (finishedTorrents: StackReads["finishedTorrents"]): StackReads => ({
      ...stackOf({ radarr: true, qbittorrent: true }, "a"),
      downloadCleaner: Option.some(downloadCleaner),
      finishedTorrents
    })
    const planned = (answers: FinishedTorrents["answers"]) =>
      plansOf({ planned: [] }, stack(new FinishedTorrents(answers)), Date.parse("2026-11-24T21:00:00Z")).cleanups.map((
        cleanup
      ) => cleanup.torrent.hash)
    expect(planned([
      { client: only("qbittorrent"), answer: Option.some([torrent("aa")]) },
      { client: only("deluge"), answer: Option.some([torrent("bb")]) },
      // Cleanuparr has no rule for Transmission here, and rTorrent didn't answer: nothing planned for them.
      { client: only("transmission"), answer: Option.some([torrent("cc")]) },
      { client: only("rtorrent"), answer: Option.none() }
    ])).toEqual(["aa", "bb"])
    expect(planned([])).toEqual([])
  })

  it("any service's download cleaner plans seed cleanups: its next run, its rows, its silence, what it said last", () => {
    const torrent = { hash: "aa" } as FinishedTorrent
    const nextRunAt = Date.parse("2026-12-10T10:00:00Z")
    // A service Cleanuparr shares nothing with: takes every torrent at its next run.
    const service = "maintainerr"
    const downloadCleaner: DownloadCleaner = {
      service,
      seedCleanups: ({ nextRunAt, torrents }) =>
        torrents.map((torrent) => ({ torrent, service, at: nextRunAt, timing: "at", atOnce: false, freesFiles: true })),
      unlinkedCategory: () => undefined,
      cleanedAlone: () => false
    }
    const reader: DownloadCleanerReader = {
      service,
      read: () => Effect.succeed(Option.some(downloadCleaner)),
      nextRunAt: () => Effect.succeed(Option.some(nextRunAt))
    }
    const reach = { ...reachOf({ services: ["maintainerr", "qbittorrent"] }), downloadCleaner: reader }
    const answered: StackReads = {
      ...stackOf({ radarr: true, qbittorrent: true }, "a"),
      downloadCleaner: Option.some(downloadCleaner),
      downloadCleanerNextRunAt: Option.some(nextRunAt),
      finishedTorrents: new FinishedTorrents([{ client: only("qbittorrent"), answer: Option.some([torrent]) }])
    }
    const rowsOf = (stack: StackReads) =>
      seedItems(plansOf({ planned: [] }, stack, 0).cleanups, "Europe/Paris", new Map()).map((item) => [
        item.service,
        item.at
      ])
    expect(silentOf(reach, answered)).toEqual([])
    expect(rowsOf(answered)).toEqual([[service, nextRunAt / 1000]])

    const silentStack = { ...answered, downloadCleaner: Option.none(), downloadCleanerNextRunAt: Option.none() }
    expect(rowsOf(silentStack)).toEqual([])
    const silent = silentOf(reach, silentStack)
    expect(silent).toEqual([service])
    const first = carryOverReads(undefined, read(answered), [], 0)
    const second = carryOverReads(first, read(silentStack), silent, 300)
    expect(rowsOf(second.stack)).toEqual([[service, nextRunAt / 1000]])
    // Its settings alone unanswered: the next run it just gave is the one kept.
    const nextRunOnly = { ...silentStack, downloadCleanerNextRunAt: Option.some(nextRunAt + 60_000) }
    expect(rowsOf(carryOverReads(first, read(nextRunOnly), silent, 300).stack)).toEqual([
      [service, nextRunAt / 1000 + 60]
    ])
    // No longer reached: neither read nor kept.
    expect(rowsOf(carryOverReads(first, read(silentStack), [], 300).stack)).toEqual([])
  })

  it.effect("a client no longer reached since the last working out isn't asked for its torrents' files", () =>
    Effect.gen(function*() {
      const asked: Array<string> = []
      const torrentReader = {
        finishedTorrents: () => Effect.succeed(new FinishedTorrents([])),
        filesOnDisk: (finishedTorrents: FinishedTorrents) =>
          Effect.sync(() => {
            asked.push(...finishedTorrents.answers.map((of) => of.client.id))
            return nothingOnDisk
          })
      }
      const before = new FinishedTorrents([
        { client: only("qbittorrent"), answer: Option.some([]) },
        { client: only("deluge"), answer: Option.some([]) }
      ])
      expect(yield* readCopies(torrentReader, reachOf({ services: ["qbittorrent"] }), before)).toEqual([])
      expect(asked).toEqual(["qbittorrent"])
    }))

  it.effect("a torrent two clients have is one of those sharing its files", () =>
    Effect.gen(function*() {
      const home = { services: ["qbittorrent", "qbittorrent-2"] } as const
      const torrents = [{ hash: "AAA" }] as unknown as ReadonlyArray<FinishedTorrent>
      const finishedTorrents = new FinishedTorrents(
        seedingClientsOf(home).map((client) => ({ client, answer: Option.some(torrents) }))
      )
      const file = { id: "a", links: 1, realPath: "/downloads/a.mkv" }
      const torrentReader = {
        finishedTorrents: () => Effect.succeed(new FinishedTorrents([])),
        filesOnDisk: (asked: FinishedTorrents) =>
          Effect.succeed(onDiskOf({
            torrents: asked.torrents,
            files: new Map([["aaa", [file, file]]])
          }))
      }
      expect(yield* readCopies(torrentReader, reachOf(home), finishedTorrents)).toEqual([
        { hashes: ["aaa"], elsewhere: false }
      ])
    }))
})
