import { describe, expect, it } from "@effect/vitest"
import type { SeedingClientService } from "@quai/api"
import {
  CleanuparrDownloadCleaner,
  cleanuparrDownloadCleanerReader,
  DownloadCleanerSettings,
  type SeedingRule,
  seedingRuleOf
} from "@quai/domain/integrations/cleanuparrDownloadCleaner.ts"
import type { CleanedClient, SeedingTorrent } from "@quai/domain/integrations/DownloadCleaner.ts"
import { downloadCleanerOf } from "@quai/domain/integrations/downloadCleaners.ts"
import { pausedByHand } from "@quai/domain/integrations/downloadClient.ts"
import { Effect, Option, Schema } from "effect"
import { fixture } from "../fixtures.ts"

const hour = 3600_000
const now = Date.parse("2026-11-24T21:00:00Z")
const settings = () => Schema.decodeUnknownSync(DownloadCleanerSettings)(fixture("cleanuparr/download-cleaner.json"))
const rules = () => settings().clients[0]!.seedingRules

/** The fixture's rules replaced, for the client Quai reads. */
const withRules = (seedingRules: ReadonlyArray<SeedingRule>) => {
  const base = settings()
  return { ...base, clients: base.clients.map((client) => ({ ...client, seedingRules })) }
}

const torrent = (overrides: Partial<SeedingTorrent> = {}): SeedingTorrent => ({
  hash: "a023231bf0630af6d783211374ac3d1ac6a8ef36",
  name: "Our.House.S01.1080p",
  category: "tv-sonarr",
  progress: 1,
  ratio: 0.3,
  seeding_time: 0,
  private: true,
  state: "uploading",
  ...overrides
})

/** The home's only client of its service, as Cleanuparr has only one of its type. */
const only = (service: SeedingClientService): CleanedClient => ({ service, address: `${service}:8080`, alone: true })

const run = (
  torrents: ReadonlyArray<SeedingTorrent>,
  overrides: { nextRunAt?: number; settings?: typeof DownloadCleanerSettings.Type } = {}
) =>
  new CleanuparrDownloadCleaner(overrides.settings ?? settings()).seedCleanups({
    client: only("qbittorrent"),
    torrents,
    nextRunAt: overrides.nextRunAt,
    now
  })

describe("the home's download cleaner", () => {
  it("is Cleanuparr's, when Quai Home reaches it", () => {
    expect(downloadCleanerOf(["radarr", "cleanuparr"])?.service).toBe("cleanuparr")
    expect(downloadCleanerOf(["radarr"])).toBeUndefined()
  })

  it.effect("its next run, when one is scheduled and Cleanuparr answered", () =>
    Effect.gen(function*() {
      const nextRunAt = (answer: unknown) =>
        cleanuparrDownloadCleanerReader.nextRunAt({
          read: (read) => Effect.succeed(Schema.decodeUnknownOption(read.schema as Schema.Codec<never>)(answer))
        })
      expect(yield* nextRunAt({ nextRunTime: "2026-11-24T21:05:00Z" })).toEqual(Option.some(now + 5 * 60_000))
      expect(yield* nextRunAt({ nextRunTime: null })).toEqual(Option.some(undefined))
      expect(yield* nextRunAt({})).toEqual(Option.some(undefined))
      expect(yield* nextRunAt(undefined)).toEqual(Option.none())
    }))
})

describe("the download cleaner's rule for a torrent", () => {
  it("is the first by priority that covers it", () => {
    expect(seedingRuleOf(rules(), torrent())?.name).toBe("Private: 90 days of seeding")
    expect(seedingRuleOf(rules(), torrent({ private: false }))?.name).toBe("Public: removed at once")
    expect(seedingRuleOf(rules(), torrent({ category: "manual" }))).toBeUndefined()
  })

  it("is unknown when a rule before it may cover it and Quai can't tell: trackers, privacy unknown", () => {
    const [publicRule, privateRule] = rules()
    const catchAll: SeedingRule = {
      ...privateRule!,
      name: "Anything: 2 days",
      privacyType: "Both",
      maxSeedTime: 48,
      priority: 9
    }
    const byTracker: SeedingRule = {
      ...privateRule!,
      name: "Tracker X: forever",
      trackerPatterns: ["tracker.example"],
      maxSeedTime: -1,
      priority: 0
    }
    expect(seedingRuleOf([byTracker, catchAll], torrent())).toBeUndefined()
    // qBittorrent before 5 doesn't say whether a torrent is private.
    expect(seedingRuleOf([publicRule!, catchAll], torrent({ private: undefined }))).toBeUndefined()
    expect(seedingRuleOf([catchAll], torrent({ private: undefined }))?.name).toBe("Anything: 2 days")
  })
})

describe("seed cleanups", () => {
  it("take a private torrent once it seeded 90 days, with its files, at that moment", () => {
    const [cleanup] = run([torrent({ seeding_time: 7499 })])
    expect(seedingRuleOf(rules(), torrent({ seeding_time: 7499 }))?.name).toBe("Private: 90 days of seeding")
    expect(cleanup?.at).toBe(now + (2160 * 3600 - 7499) * 1000)
    expect(cleanup?.timing).toBe("at")
    expect(cleanup?.atOnce).toBe(false)
    expect(cleanup?.freesFiles).toBe(true)
  })

  it("mark what goes at once, and leave alone what no rule covers, what's ignored or not finished", () => {
    expect(run([torrent({ private: false })])[0]?.atOnce).toBe(true)
    expect(run([torrent({ category: "manual" })])).toEqual([])
    expect(run([torrent({ progress: 0.5 })])).toEqual([])
    expect(
      run([torrent()], { settings: { ...settings(), ignoredDownloads: ["A023231BF0630AF6D783211374AC3D1AC6A8EF36"] } })
    ).toEqual([])
    expect(run([torrent()], { settings: { ...settings(), enabled: false } })).toEqual([])
    expect(run([torrent({ private: undefined })])).toEqual([])
  })

  it("go at the next run once due; with only a ratio, have no date", () => {
    const nextRunAt = now + 2 * hour
    expect(run([torrent({ seeding_time: 2160 * 3600 - 60 })], { nextRunAt })[0]?.at).toBe(nextRunAt)
    const ratioOnly = withRules(rules().map((rule) => ({ ...rule, maxRatio: 2, maxSeedTime: -1 })))
    expect(run([torrent({ ratio: 1 })], { settings: ratioOnly })[0]?.at).toBeUndefined()
    expect(run([torrent({ ratio: 2.5 })], { settings: ratioOnly, nextRunAt })[0]).toMatchObject({
      at: nextRunAt,
      timing: "at"
    })
  })

  it("with a ratio too, the seed time is only the latest it goes", () => {
    const both = withRules(rules().map((rule) => ({ ...rule, maxRatio: 2 })))
    expect(run([torrent({ ratio: 1 })], { settings: both })[0]?.timing).toBe("by")
  })

  it("waiting for seeders or inactivity, the date is only the earliest", () => {
    const waiting = withRules(rules().map((rule) => ({ ...rule, minSeeders: 5 })))
    expect(run([torrent()], { settings: waiting })[0]?.timing).toBe("from")
    const inactive = withRules(rules().map((rule) => ({ ...rule, maxInactiveDays: 7 })))
    expect(run([torrent()], { settings: inactive })[0]?.timing).toBe("from")
  })

  it("a stopped torrent gets no closer to its limits: only what's due already goes", () => {
    expect(run([torrent({ state: "stoppedUP", seeding_time: 3600 })])).toEqual([])
    expect(run([torrent({ state: "pausedUP", seeding_time: 2160 * 3600 })])[0]?.at).toBe(now)
    const stop = withRules(rules().map((rule) => ({ ...rule, action: "Stop" })))
    expect(run([torrent({ state: "stoppedUP", seeding_time: 2160 * 3600 })], { settings: stop })).toEqual([])
    expect(run([torrent()], { settings: stop })[0]?.freesFiles).toBe(false)
  })

  it("know the category of torrents no hardlink holds", () => {
    expect(new CleanuparrDownloadCleaner(settings()).unlinkedCategory(only("qbittorrent"))).toBe("cleanuparr-unlinked")
  })

  it("a torrent cleaned in that category had its files to itself, and took them with it", () => {
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("qbittorrent")], "cleanuparr-unlinked")).toBe(
      true
    )
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("qbittorrent")], "Cleanuparr-Unlinked")).toBe(
      true
    )
    // Any other category: the library may hold its files by a hardlink.
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("qbittorrent")], "tv-sonarr")).toBe(false)
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("qbittorrent")], null)).toBe(false)
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("qbittorrent")], undefined)).toBe(false)
    // A client the home doesn't have, or none.
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([only("transmission")], "cleanuparr-unlinked")).toBe(
      false
    )
    expect(new CleanuparrDownloadCleaner(settings()).cleanedAlone([], "cleanuparr-unlinked")).toBe(false)
  })

  it("not alone for sure: a rule of that category keeps the files, none covers it, or the unlinked check is off", () => {
    const keeps = withRules(rules().map((rule, index) => index === 1 ? { ...rule, deleteSourceFiles: false } : rule))
    expect(new CleanuparrDownloadCleaner(keeps).cleanedAlone([only("qbittorrent")], "cleanuparr-unlinked")).toBe(false)
    const stops = withRules(rules().map((rule, index) => index === 1 ? { ...rule, action: "Stop" } : rule))
    expect(new CleanuparrDownloadCleaner(stops).cleanedAlone([only("qbittorrent")], "cleanuparr-unlinked")).toBe(false)
    expect(new CleanuparrDownloadCleaner(withRules([])).cleanedAlone([only("qbittorrent")], "cleanuparr-unlinked"))
      .toBe(false)
    const base = settings()
    const off = {
      ...base,
      clients: base.clients.map((client) => ({
        ...client,
        unlinkedConfig: { enabled: false, targetCategory: "cleanuparr-unlinked" }
      }))
    }
    expect(new CleanuparrDownloadCleaner(off).cleanedAlone([only("qbittorrent")], "cleanuparr-unlinked")).toBe(false)
  })

  describe("with Transmission", () => {
    /** The fixture's client, as Cleanuparr names a Transmission one. */
    const transmission = () => {
      const base = settings()
      return {
        ...base,
        ignoredDownloads: ["keep"],
        clients: base.clients.map((client) => ({ ...client, downloadClientTypeName: "Transmission" }))
      }
    }
    const cleaned = (torrents: ReadonlyArray<SeedingTorrent>, client: "qbittorrent" | "transmission") =>
      new CleanuparrDownloadCleaner(transmission()).seedCleanups({
        client: only(client),
        torrents,
        nextRunAt: undefined,
        now
      })

    it("the rules read are those of the home's download client, as Cleanuparr names its type", () => {
      expect(cleaned([torrent()], "transmission")).toHaveLength(1)
      // Cleanuparr cleans Transmission, the home downloads with qBittorrent: nothing Quai can plan.
      expect(cleaned([torrent()], "qbittorrent")).toEqual([])
      expect(run([torrent()], { settings: settings() })).toHaveLength(1)
      expect(
        new CleanuparrDownloadCleaner(settings()).seedCleanups({
          client: only("transmission"),
          torrents: [torrent()],
          nextRunAt: undefined,
          now
        })
      )
        .toEqual([])
    })

    it("its ignored list doesn't look at Transmission's labels, as it does at qBittorrent's tags", () => {
      expect(cleaned([torrent({ tags: "keep" })], "transmission")).toHaveLength(1)
      expect(cleaned([torrent({ category: "keep" })], "transmission")).toEqual([])
    })

    it("a torrent paused by hand is left alone, even past its limits", () => {
      expect(cleaned([torrent({ state: pausedByHand, seeding_time: 2160 * 3600 })], "transmission")).toEqual([])
      expect(cleaned([torrent({ state: "stoppedFinished", seeding_time: 2160 * 3600 })], "transmission")[0]?.at)
        .toBe(now)
    })

    it("Deluge and rTorrent the same, each under the name Cleanuparr gives its type; no tag looked at", () => {
      for (const [client, typeName] of [["deluge", "Deluge"], ["rtorrent", "rTorrent"]] as const) {
        const base = settings()
        const theirs = {
          ...base,
          ignoredDownloads: ["keep"],
          clients: base.clients.map((cleaned) => ({ ...cleaned, downloadClientTypeName: typeName }))
        }
        const planned = (torrents: ReadonlyArray<SeedingTorrent>, of: "qbittorrent" | "deluge" | "rtorrent" = client) =>
          new CleanuparrDownloadCleaner(theirs).seedCleanups({ client: only(of), torrents, nextRunAt: undefined, now })
        expect(planned([torrent()])).toHaveLength(1)
        expect(planned([torrent()], "qbittorrent")).toEqual([])
        expect(planned([torrent({ tags: "keep" })])).toHaveLength(1)
        expect(planned([torrent({ category: "keep" })])).toEqual([])
        expect(new CleanuparrDownloadCleaner(theirs).unlinkedCategory(only(client))).toBe("cleanuparr-unlinked")
      }
    })

    it("the category of torrents no hardlink holds is its client's", () => {
      expect(new CleanuparrDownloadCleaner(transmission()).unlinkedCategory(only("transmission"))).toBe(
        "cleanuparr-unlinked"
      )
      expect(new CleanuparrDownloadCleaner(transmission()).unlinkedCategory(only("qbittorrent"))).toBeUndefined()
    })
  })

  describe("with several qBittorrents", () => {
    const vpn = settings().clients[0]!
    /** Cleanuparr's two: the VPN's, and one that keeps everything for a year. */
    const both = (addresses?: ReadonlyArray<readonly [string, string]>) =>
      new CleanuparrDownloadCleaner({
        ...settings(),
        clients: [vpn, {
          ...vpn,
          downloadClientId: "second",
          seedingRules: vpn.seedingRules.map((rule) => ({ ...rule, maxSeedTime: 8760 }))
        }]
      }, addresses && new Map(addresses))
    const at = (address: string | undefined, alone = false): CleanedClient => ({
      service: "qbittorrent",
      address,
      alone
    })
    const planned = (downloadCleaner: CleanuparrDownloadCleaner, client: CleanedClient) =>
      downloadCleaner.seedCleanups({ client, torrents: [torrent()], nextRunAt: undefined, now }).map((cleanup) =>
        (cleanup.at! - now) / hour
      )

    it("each is cleaned by the rules Cleanuparr has for its address; at no address it knows, by none", () => {
      const read = both([[vpn.downloadClientId!, "vpn:8080"], ["second", "seedbox.example:443/qbt"]])
      expect(planned(read, at("vpn:8080"))).toEqual([2160])
      expect(planned(read, at("seedbox.example:443/qbt"))).toEqual([8760])
      expect(planned(read, at("other:8080"))).toEqual([])
      expect(planned(read, at(undefined))).toEqual([])
      // The home's only one, but Cleanuparr has two: its address tells which too.
      expect(planned(read, at("vpn:8080", true))).toEqual([2160])
      // Cleanuparr's addresses not read: no rule is sure to be its own.
      expect(planned(both(), at("vpn:8080"))).toEqual([])
    })

    it("two at home and one in Cleanuparr: the one at its address alone", () => {
      const read = new CleanuparrDownloadCleaner(settings(), new Map([[vpn.downloadClientId!, "vpn:8080"]]))
      expect([planned(read, at("vpn:8080")), planned(read, at("seedbox:8080"))]).toEqual([[2160], []])
      expect(read.unlinkedCategory(at("seedbox:8080"))).toBeUndefined()
    })

    it("Transmission and rTorrent: the path of their RPC, written by one program alone, doesn't tell them apart", () => {
      const matched = (service: SeedingClientService, typeName: string, theirs: string, ours: string) =>
        new CleanuparrDownloadCleaner(
          { ...settings(), clients: [{ ...vpn, downloadClientTypeName: typeName }] },
          new Map([[vpn.downloadClientId!, theirs]])
        ).unlinkedCategory({ service, address: ours, alone: false }) !== undefined
      const transmission = (theirs: string, ours: string) => matched("transmission", "Transmission", theirs, ours)
      expect(transmission("transmission:9091/transmission", "transmission:9091")).toBe(true)
      expect(transmission("transmission:9091/transmission", "transmission:9091/transmission/rpc")).toBe(true)
      expect(transmission("seedbox:443/me/transmission", "seedbox:443/me")).toBe(true)
      expect(transmission("transmission:9091/transmission", "transmission:9092")).toBe(false)
      expect(transmission("seedbox:443/me/transmission", "seedbox:443/you")).toBe(false)
      const rtorrent = (theirs: string, ours: string) => matched("rtorrent", "rTorrent", theirs, ours)
      expect(rtorrent("rtorrent:8000/RPC2", "rtorrent:8000")).toBe(true)
      expect(rtorrent("rtorrent:8000/RPC2", "other:8000")).toBe(false)
    })

    it.effect("Cleanuparr's addresses are read only when needed, and nothing else of its clients is kept", () =>
      Effect.gen(function*() {
        const asked: Array<string> = []
        const answers: Readonly<Record<string, unknown>> = {
          "/api/configuration/download_cleaner": fixture("cleanuparr/download-cleaner.json"),
          "/api/configuration/download_client": {
            clients: [
              {
                id: vpn.downloadClientId,
                name: "qBittorrent VPN",
                host: "http://VPN:8080/",
                urlBase: "",
                username: "admin",
                password: "hunter2"
              },
              { id: "second", host: "https://seedbox.example", urlBase: "/qbt/" },
              { id: "none", host: null }
            ]
          }
        }
        const reads: Parameters<typeof CleanuparrDownloadCleaner.read>[0] = {
          read: (read) =>
            Effect.sync(() => {
              asked.push(read.path)
              return Schema.decodeUnknownOption(read.schema as Schema.Codec<never>)(answers[read.path])
            })
        }
        expect(Option.getOrThrow(yield* CleanuparrDownloadCleaner.read(reads, [at("vpn:8080", true)])).addresses)
          .toBeUndefined()
        expect(asked).toEqual(["/api/configuration/download_cleaner"])
        const read = Option.getOrThrow(
          yield* CleanuparrDownloadCleaner.read(reads, [at("vpn:8080"), at("seedbox.example:443/qbt")])
        )
        expect([...read.addresses!]).toEqual([
          [vpn.downloadClientId, "vpn:8080"],
          ["second", "seedbox.example:443/qbt"]
        ])
        expect(JSON.stringify([...read.addresses!])).not.toContain("hunter2")
      }))
  })
})
