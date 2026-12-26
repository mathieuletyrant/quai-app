import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import { c411 } from "@quai/domain/trackers/c411.ts"
import { Effect, Fiber, FileSystem, Layer, PubSub } from "effect"
import { TestClock } from "effect/testing"
import { join } from "node:path"
import { type CallAnswer, Calls, maxBodyBytes } from "../src/Calls.ts"
import { ServiceSettings } from "../src/ServiceSettings.ts"
import {
  type ProwlarrIndexer,
  TrackerAccounts,
  trackerCheck,
  trackerSetups,
  trackerTimeoutMs
} from "../src/TrackerAccounts.ts"
import { configLayer, NodeFileSystem, tempDir } from "./config.ts"
import { fakeHttp, type Seen } from "./fakeHttp.ts"

const indexer = (name: string, definitionName: string | null, overrides: Partial<ProwlarrIndexer> = {}) => ({
  name,
  definitionName,
  enable: true,
  privacy: "private",
  ...overrides
})

const profile = (uploaded: number, downloaded: number) => ({
  transfer: {
    uploaded: { actual: uploaded, credit: 0, total: uploaded },
    downloaded: { actual: downloaded, total: downloaded }
  }
})

describe("the Trackers page's list", () => {
  it("is Prowlarr's private indexers, each the tracker it is when Quai reads it", () => {
    const setups = trackerSetups([
      indexer("C411", "c411"),
      indexer("The Old School (API)", "theoldschool-api", { enable: false }),
      indexer("t411", "t411"),
      indexer("Nyaa.si", "nyaasi", { privacy: "public" }),
      indexer("Some semi", "semi", { privacy: "semiPrivate" })
    ], ["c411"])
    expect(setups).toEqual([
      { name: "C411", enabled: true, tracker: "c411", followed: true, keyHint: c411.keyHint },
      {
        name: "The Old School (API)",
        enabled: false,
        tracker: "theoldschool",
        followed: false,
        keyHint: "The Old School, My Settings → API Key."
      },
      { name: "t411", enabled: true, followed: false }
    ])
  })

  it("lists them in Prowlarr's priority order, those it doesn't rank last", () => {
    const setups = trackerSetups([
      indexer("C411", "c411", { priority: 25 }),
      indexer("Unranked", "x"),
      indexer("V3X", "v3x", { priority: 3 }),
      indexer("The Old School (API)", "theoldschool-api", { priority: 4 })
    ], [])
    expect(setups.map((setup) => setup.name)).toEqual(["V3X", "The Old School (API)", "C411", "Unranked"])
  })

  it("keeps a followed tracker whose indexer left Prowlarr, to stop following it", () => {
    expect(trackerSetups([indexer("C411", "c411")], ["c411", "v3x"])).toEqual([
      expect.objectContaining({ name: "C411", tracker: "c411" }),
      expect.objectContaining({ name: "V3X", tracker: "v3x", followed: true })
    ])
    expect(trackerSetups([], [])).toEqual([])
  })

  it("an indexer without a definition is listed, unread", () => {
    expect(trackerSetups([indexer("Custom", null)], [])).toEqual([{ name: "Custom", enabled: true, followed: false }])
  })
})

describe("a tracker's check", () => {
  it("says the ratio, the key refused, or what else went wrong", () => {
    expect(trackerCheck(c411, 200, JSON.stringify(profile(482, 200)))).toEqual({
      outcome: "ok",
      message: "Ratio 2.41",
      ratio: 2.41
    })
    expect(trackerCheck(c411, 200, JSON.stringify({ ...profile(300, 100), freeleech: { active: true } }))).toEqual({
      outcome: "ok",
      message: "Ratio 3.00 · Freeleech",
      ratio: 3
    })
    expect(trackerCheck(c411, 403, "{}")).toEqual({ outcome: "refused", message: "Key refused (HTTP 403)" })
    expect(trackerCheck(c411, 401, "")).toEqual({ outcome: "refused", message: "Key refused (HTTP 401)" })
    expect(trackerCheck(c411, 502, "")).toEqual({ outcome: "failed", message: "C411 answered HTTP 502" })
    expect(trackerCheck(c411, 200, "<html>")).toEqual({
      outcome: "failed",
      message: "C411 answered what Quai can't read"
    })
  })

  it("says it in French too: the ratio as French writes it, a key refused in the console's words", () => {
    const french = (status: number, body: string) => inLanguage(trackerCheck(c411, status, body).message, "fr")
    expect(french(200, JSON.stringify(profile(482, 200)))).toBe("Ratio 2,41")
    expect(french(200, JSON.stringify({ ...profile(300, 100), freeleech: { active: true } })))
      .toBe("Ratio 3,00 · Freeleech")
    expect(french(403, "{}")).toBe("Clé refusée (HTTP 403)")
    expect(french(502, "")).toBe("C411 a répondu HTTP 502")
    expect(french(200, "<html>")).toBe("C411 a répondu quelque chose que Quai ne sait pas lire")
  })
})

/** Prowlarr answers its indexers with `indexers`, or doesn't answer at all. */
const prowlarrCalls = (indexers: unknown) =>
  Layer.succeed(Calls, {
    run: (call) =>
      Effect.succeed<CallAnswer>(
        call.path !== "/api/v1/indexer"
          ? { _tag: "Answered", status: 404, body: "" }
          : indexers === undefined
          ? { _tag: "Failed", reason: "unreachable" }
          : { _tag: "Answered", status: 200, body: JSON.stringify(indexers) }
      )
  })

const accounts = (
  options: {
    readonly sites?: Parameters<typeof fakeHttp>[0]
    readonly indexers?: unknown
    readonly prowlarr?: boolean
    readonly seen?: Array<Seen>
  } = {}
) =>
  Effect.gen(function*() {
    const dir = yield* tempDir
    const path = join(dir, "trackers.json")
    const layer = Layer.effect(TrackerAccounts, TrackerAccounts.make(path)).pipe(
      Layer.provide([
        NodeFileSystem.layer,
        fakeHttp(options.sites ?? (() => ({ unreachable: true })), options.seen),
        prowlarrCalls(options.indexers),
        ServiceSettings.fromConfig.pipe(
          Layer.provide(configLayer(options.prowlarr === false ? { prowlarr: null } : {}))
        )
      ])
    )
    return { path, layer }
  }).pipe(Effect.provide(NodeFileSystem.layer))

describe("the trackers followed", () => {
  it.effect("are saved in /data with their key, readable by Quai Home alone, and read again after a restart", () =>
    Effect.gen(function*() {
      const { layer, path } = yield* accounts()
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        expect(yield* trackers.followed).toEqual([])
        yield* trackers.save("theoldschool", "  tos-key ")
        yield* trackers.save("c411", "c411-key")
        // In the adapters' order, whatever the order saved.
        expect(yield* trackers.followed).toEqual(["c411", "theoldschool"])
      }).pipe(Effect.provide(layer))
      const fs = yield* FileSystem.FileSystem
      expect(JSON.parse(yield* fs.readFileString(path))).toEqual({
        theoldschool: { secret: "tos-key" },
        c411: { secret: "c411-key" }
      })
      expect(((yield* fs.stat(path)).mode & 0o777).toString(8)).toBe("600")
      yield* Effect.gen(function*() {
        const restarted = yield* TrackerAccounts
        expect(yield* restarted.followed).toEqual(["c411", "theoldschool"])
        yield* restarted.remove("c411")
        // Removing one not followed changes nothing.
        yield* restarted.remove("v3x")
        expect(yield* restarted.followed).toEqual(["theoldschool"])
      }).pipe(Effect.provide(layer))
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("refuses an empty key and a tracker Quai doesn't read", () =>
    Effect.gen(function*() {
      const { layer } = yield* accounts()
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        const empty = (yield* Effect.flip(trackers.save("c411", "   "))).message
        expect(inLanguage(empty, "en")).toBe("The key is missing")
        expect(inLanguage(empty, "fr")).toBe("Il manque la clé")
        const unknown = (yield* Effect.flip(trackers.save("t411", "key"))).message
        expect(inLanguage(unknown, "en")).toBe("Quai doesn't read t411")
        expect(inLanguage(unknown, "fr")).toBe("Quai ne lit pas t411")
        expect((yield* Effect.flip(trackers.remove("t411")))._tag).toBe("InvalidTracker")
        expect((yield* Effect.flip(trackers.check("t411")))._tag).toBe("InvalidTracker")
        expect(yield* trackers.followed).toEqual([])
      }).pipe(Effect.provide(layer))
    }))

  it.effect("two keys saved at once are both kept: one change at a time", () =>
    Effect.gen(function*() {
      const { layer, path } = yield* accounts()
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* Effect.all([trackers.save("c411", "a"), trackers.save("v3x", "b"), trackers.save("theoldschool", "c")], {
          concurrency: "unbounded"
        })
        expect(yield* trackers.followed).toEqual(["c411", "v3x", "theoldschool"])
      }).pipe(Effect.provide(layer))
      const fs = yield* FileSystem.FileSystem
      expect(Object.keys(JSON.parse(yield* fs.readFileString(path))).sort()).toEqual(["c411", "theoldschool", "v3x"])
    }).pipe(Effect.provide(NodeFileSystem.layer)))

  it.effect("each change is told, so the domain hears which trackers are followed", () =>
    Effect.gen(function*() {
      const { layer } = yield* accounts()
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        const changes = yield* trackers.changes
        yield* trackers.save("v3x", "key")
        yield* PubSub.take(changes)
        yield* trackers.remove("v3x")
        yield* PubSub.take(changes)
      }).pipe(Effect.provide(layer))
    }))
})

describe("reading a tracker's account", () => {
  it.effect("sends the key to the tracker's own address only, as a bearer token", () =>
    Effect.gen(function*() {
      const seen: Array<Seen> = []
      const { layer } = yield* accounts({ seen, sites: () => ({ json: profile(482, 200) }) })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* trackers.save("c411", "c411-key")
        expect(yield* trackers.read("c411")).toEqual({ status: 200, body: JSON.stringify(profile(482, 200)) })
        expect(yield* trackers.check("c411")).toEqual({ outcome: "ok", message: "Ratio 2.41", ratio: 2.41 })
      }).pipe(Effect.provide(layer))
      expect(seen.map((request) => `${request.method} ${request.url.href}`)).toEqual([
        "GET https://c411.org/api/user/profile",
        "GET https://c411.org/api/user/profile"
      ])
      expect(seen[0]!.headers["authorization"]).toBe("Bearer c411-key")
    }))

  it.effect("an answer larger than Quai reads is refused before it is read", () =>
    Effect.gen(function*() {
      const { layer } = yield* accounts({
        sites: () => ({ json: profile(1, 1), headers: { "content-length": String(maxBodyBytes + 1) } })
      })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* trackers.save("c411", "key")
        const tooLarge = (yield* Effect.flip(trackers.read("c411"))).message
        expect(inLanguage(tooLarge, "en")).toBe("too large")
        expect(inLanguage(tooLarge, "fr")).toBe("trop volumineux")
      }).pipe(Effect.provide(layer))
    }))

  it.effect("a tracker not followed isn't read: no key goes anywhere", () =>
    Effect.gen(function*() {
      const seen: Array<Seen> = []
      const { layer } = yield* accounts({ seen, sites: () => ({ json: {} }) })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        const unfollowed = (yield* Effect.flip(trackers.read("c411"))).message
        expect(inLanguage(unfollowed, "en")).toBe("c411 isn't followed")
        expect(inLanguage(unfollowed, "fr")).toBe("c411 n'est pas suivi")
        expect(inLanguage((yield* Effect.flip(trackers.read("t411"))).message, "en")).toBe("t411 isn't followed")
        // The whole message, a said reason inside it, reads as one French sentence.
        expect(inLanguage((yield* trackers.check("c411")).message, "fr")).toBe("C411\u00a0: c411 n'est pas suivi")
        expect(yield* trackers.check("c411")).toEqual({
          outcome: "unreachable",
          message: "C411: c411 isn't followed"
        })
      }).pipe(Effect.provide(layer))
      expect(seen).toEqual([])
    }))

  it.effect("a site that can't be reached, or doesn't answer in time, is a failure in words", () =>
    Effect.gen(function*() {
      const unreachable = yield* accounts()
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* trackers.save("v3x", "key")
        const unreached = (yield* Effect.flip(trackers.read("v3x"))).message
        expect(inLanguage(unreached, "en")).toBe("unreachable")
        expect(inLanguage(unreached, "fr")).toBe("injoignable")
        expect(inLanguage((yield* trackers.check("v3x")).message, "fr")).toBe("V3X\u00a0: injoignable")
        expect(yield* trackers.check("v3x")).toEqual({ outcome: "unreachable", message: "V3X: unreachable" })
      }).pipe(Effect.provide(unreachable.layer))

      const slow = yield* accounts({ sites: () => ({ json: {}, delay: trackerTimeoutMs + 1000 }) })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* trackers.save("v3x", "key")
        const reading = yield* Effect.forkChild(Effect.flip(trackers.read("v3x")))
        yield* TestClock.adjust(trackerTimeoutMs)
        const slow = (yield* Fiber.join(reading)).message
        expect(inLanguage(slow, "en")).toBe("timed out")
        expect(inLanguage(slow, "fr")).toBe("délai dépassé")
      }).pipe(Effect.provide(slow.layer))
    }))
})

describe("the Trackers page's list, read", () => {
  it.effect("from Prowlarr's indexers when Quai Home reaches it", () =>
    Effect.gen(function*() {
      const { layer } = yield* accounts({ indexers: [indexer("C411", "c411")] })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        expect(yield* trackers.setups).toEqual({
          prowlarr: true,
          trackers: [{ name: "C411", enabled: true, tracker: "c411", followed: false, keyHint: c411.keyHint }]
        })
      }).pipe(Effect.provide(layer))
    }))

  it.effect("without Prowlarr, or when it doesn't answer, the trackers followed still show", () =>
    Effect.gen(function*() {
      const none = yield* accounts({ prowlarr: false })
      yield* Effect.gen(function*() {
        const trackers = yield* TrackerAccounts
        yield* trackers.save("v3x", "key")
        expect(yield* trackers.setups).toEqual({
          prowlarr: false,
          trackers: [expect.objectContaining({ tracker: "v3x", followed: true })]
        })
      }).pipe(Effect.provide(none.layer))

      const silent = yield* accounts()
      yield* Effect.gen(function*() {
        expect(yield* (yield* TrackerAccounts).setups).toEqual({
          prowlarr: true,
          unread: "Prowlarr: unreachable",
          trackers: []
        })
      }).pipe(Effect.provide(silent.layer))

      const garbled = yield* accounts({ indexers: { not: "a list" } })
      yield* Effect.gen(function*() {
        const unread = (yield* (yield* TrackerAccounts).setups).unread ?? ""
        expect(inLanguage(unread, "en")).toBe("Prowlarr answered what Quai can't read")
        expect(inLanguage(unread, "fr")).toBe("Prowlarr a répondu quelque chose que Quai ne sait pas lire")
      }).pipe(Effect.provide(garbled.layer))
    }))
})
