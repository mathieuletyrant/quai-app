import { describe, expect, it } from "@effect/vitest"
import { defaultNotifiedFixKinds, type DeviceId, type Fix, type Fixes as FixList, type FixKind } from "@quai/api"
import { Fixes, letGoKey } from "@quai/domain/fixes/Fixes.ts"
import {
  checkEveryMs,
  FixNotices,
  noticePlain,
  type Notices,
  noticesKey,
  noticesOf as noticesOfReading,
  noticeText
} from "@quai/domain/fixes/FixNotices.ts"
import { Devices, notifiedFixKinds } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { cloud, makeFakeHome } from "./fakeHome.ts"

const day = 24 * 3600_000

const fix = (id: string, kind: FixKind, extra: Partial<Fix> = {}): Fix => ({
  id,
  kind,
  service: kind === "plannedDeletion" ? "reclaimerr" : kind === "stuckRemoval" ? "cleanuparr" : "radarr",
  title: id,
  reason: `why ${id}`,
  actions: [],
  ...extra
})

const deletion = (id: string, deletesAtMs: number) =>
  fix(id, "plannedDeletion", { deletion: { deletesAt: deletesAtMs / 1000, exact: true, operation: "delete" } })

const listOf = (items: ReadonlyArray<Fix>, unavailable: FixList["unavailable"] = []): FixList => ({
  items,
  hidden: 0,
  unavailable
})

/** A reading of the list with nothing hidden: what it lists, the kinds wanted, the time. */
const noticesOf = (before: Notices | undefined, list: FixList, wanted: ReadonlyArray<FixKind>, now: number) =>
  noticesOfReading(before, { list, hidden: [], wanted, now })

const ids = (result: ReturnType<typeof noticesOf>) =>
  result.notices.map((notice) => [notice.fix.id, notice.lastDay] as const)

const all: ReadonlyArray<FixKind> = ["importBlocked", "plannedDeletion", "stuckRemoval", "noSource", "notMonitored"]

describe("which fixes are notified", () => {
  it("the first reading only learns what is there; a fix that appears then is notified once", () => {
    const first = noticesOf(undefined, listOf([fix("a", "importBlocked")]), all, 0)
    expect(ids(first)).toEqual([])
    const second = noticesOf(first.next, listOf([fix("a", "importBlocked"), fix("b", "importBlocked")]), all, 1)
    expect(ids(second)).toEqual([["b", false]])
    const third = noticesOf(second.next, listOf([fix("a", "importBlocked"), fix("b", "importBlocked")]), all, 2)
    expect(ids(third)).toEqual([])
  })

  it("a kind no iPhone wants says nothing; once wanted, it starts from what is there", () => {
    const before = noticesOf(undefined, listOf([]), ["importBlocked"], 0).next
    const unwanted = noticesOf(before, listOf([fix("n", "noSource")]), ["importBlocked"], 1)
    expect(ids(unwanted)).toEqual([])
    const turnedOn = noticesOf(unwanted.next, listOf([fix("n", "noSource")]), ["importBlocked", "noSource"], 2)
    expect(ids(turnedOn)).toEqual([])
    const later = noticesOf(
      turnedOn.next,
      listOf([fix("n", "noSource"), fix("m", "noSource")]),
      ["importBlocked", "noSource"],
      3
    )
    expect(ids(later)).toEqual([["m", false]])
  })

  it("what the user hid says nothing when it shows again", () => {
    const before = noticesOf(undefined, listOf([]), all, 0).next
    // Ignored for now: off the list, known all the same.
    const hidden = noticesOfReading(before, { list: listOf([]), hidden: ["h"], wanted: all, now: 1 })
    const shown = noticesOf(hidden.next, listOf([fix("h", "importBlocked")]), all, 2)
    expect(ids(shown)).toEqual([])
  })

  it("a fix gone is forgotten: back later, it's a new one", () => {
    const before = noticesOf(undefined, listOf([fix("a", "importBlocked")]), all, 0).next
    const gone = noticesOf(before, listOf([]), all, 1)
    expect(gone.next.known).toEqual([])
    expect(ids(noticesOf(gone.next, listOf([fix("a", "importBlocked")]), all, 2))).toEqual([["a", false]])
  })

  it("a service that couldn't be read keeps its fixes known: read again, nothing new", () => {
    const before = noticesOf(undefined, listOf([fix("a", "importBlocked")]), all, 0).next
    const unread = noticesOf(before, listOf([], ["radarr"]), all, 1)
    expect(unread.next.known).toEqual([{ id: "a", service: "radarr" }])
    expect(ids(noticesOf(unread.next, listOf([fix("a", "importBlocked")]), all, 2))).toEqual([])
  })

  it("a planned deletion: when it's planned, then once more on its last day", () => {
    const before = noticesOf(undefined, listOf([]), all, 0).next
    const planned = noticesOf(before, listOf([deletion("d", 5 * day)]), all, 0)
    expect(ids(planned)).toEqual([["d", false]])
    const nextDay = noticesOf(planned.next, listOf([deletion("d", 5 * day)]), all, day)
    expect(ids(nextDay)).toEqual([])
    const lastDay = noticesOf(nextDay.next, listOf([deletion("d", 5 * day)]), all, 4 * day + 1)
    expect(ids(lastDay)).toEqual([["d", true]])
    expect(ids(noticesOf(lastDay.next, listOf([deletion("d", 5 * day)]), all, 4 * day + 2))).toEqual([])
  })

  it("a planned deletion new on its last day is one notification; already there when wanted, no reminder", () => {
    const before = noticesOf(undefined, listOf([]), all, 0).next
    const late = noticesOf(before, listOf([deletion("d", day / 2)]), all, 0)
    expect(ids(late)).toEqual([["d", true]])
    expect(ids(noticesOf(late.next, listOf([deletion("d", day / 2)]), all, 1))).toEqual([])
    const primed = noticesOf(undefined, listOf([deletion("e", day / 2)]), all, 0)
    expect(ids(noticesOf(primed.next, listOf([deletion("e", day / 2)]), all, 1))).toEqual([])
  })

  it("says the title, when a deletion goes, else the kind; the fix's reason under it", () => {
    expect(noticeText({ fix: deletion("Up", 5 * day), lastDay: false }, 0)).toEqual({
      title: "Up will be deleted in 5 days",
      body: "why Up"
    })
    expect(noticeText({ fix: deletion("Up", day / 2), lastDay: true }, 0).title).toBe("Up will be deleted tomorrow")
    const moved = fix("Cars", "plannedDeletion", { deletion: { deletesAt: 0, exact: true, operation: "move" } })
    expect(noticeText({ fix: moved, lastDay: true }, 0).title).toBe("Cars will be moved today")
    expect(noticeText({ fix: fix("Dune", "importBlocked"), lastDay: false }, 0)).toEqual({
      title: "Import blocked · Dune",
      body: "why Dune"
    })
  })

  it("a planned deletion's notification has Keep and Let it go, on that fix; the others only open To fix", () => {
    expect(noticePlain({ fix: deletion("Up", 5 * day), lastDay: false }, 0)).toEqual({
      title: "Up will be deleted in 5 days",
      body: "why Up",
      thread: "fix.plannedDeletion",
      open: "fixes",
      category: "fix.plannedDeletion",
      fix: "Up"
    })
    expect(noticePlain({ fix: fix("Dune", "importBlocked"), lastDay: false }, 0)).toEqual({
      title: "Import blocked · Dune",
      body: "why Dune",
      thread: "fix.importBlocked",
      open: "fixes"
    })
  })

  it("an iPhone that chose nothing hears of what goes away or stays stuck on its own, and of a tracker's ratio", () => {
    expect(notifiedFixKinds({})).toEqual(defaultNotifiedFixKinds)
    expect(defaultNotifiedFixKinds).toEqual([
      "plannedDeletion",
      "importBlocked",
      "stuckRemoval",
      "lowRatio",
      "ratioBack"
    ])
    expect(notifiedFixKinds({ fixes: [] })).toEqual([])
  })
})

describe("the fixes notified, on a home", () => {
  const sent: Array<ApnsRequest> = []
  let current: FixList = listOf([])
  let reads = 0
  let watched: ReadonlyArray<FixKind> = all
  const layer = FixNotices.layerWithoutLoop.pipe(
    Layer.provideMerge(Layer.succeed(
      Fixes,
      {
        settings: Effect.sync(() => ({ watched })),
        list: Effect.sync(() => {
          reads++
          return current
        })
      } as unknown as Fixes["Service"]
    )),
    Layer.provideMerge(cloud(IntegrationsLive)),
    Layer.provideMerge(Layer.succeed(Apns, {
      configured: Effect.succeed(true),
      settings: { configured: true, topic: "com.mathieuletyrant.quai" },
      send: (request) => Effect.sync(() => void sent.push(request))
    }))
  )

  const pairIphone = (name: string, token: string, fixes?: ReadonlyArray<FixKind>) =>
    Effect.gen(function*() {
      const devices = yield* Devices
      const { code } = yield* devices.createPairingCode
      const paired = yield* devices.pair({ code, name, apnsEnvironment: "development" })
      if (paired._tag === "None") return yield* Effect.die("pairing failed")
      const id = paired.value.deviceId as DeviceId
      yield* devices.update(id, { notificationToken: token })
      if (fixes !== undefined) yield* devices.setPreferences(id, { fixes })
      return id
    })

  it.effect("each new fix once, to the iPhones that want its kind; every 10 minutes; not again after a restart", () =>
    Effect.gen(function*() {
      sent.length = 0
      reads = 0
      watched = all
      current = listOf([fix("a", "importBlocked")])
      const home = yield* makeFakeHome({ services: ["radarr", "reclaimerr"] })
      yield* home.connect
      const notices = yield* FixNotices
      // No iPhone to tell: the list isn't worked out.
      yield* notices.check
      expect(reads).toBe(0)

      yield* pairIphone("Mathieu", "tok-mathieu")
      yield* pairIphone("Julie", "tok-julie", ["noSource"])
      yield* notices.check
      expect(reads).toBe(1)
      expect(sent).toEqual([])

      current = listOf([fix("a", "importBlocked"), fix("b", "importBlocked"), fix("n", "noSource")])
      // Within 10 minutes: not worked out again.
      yield* TestClock.adjust("5 minutes")
      yield* notices.check
      expect(reads).toBe(1)
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(
        sent.map((request) => [request.deviceToken, (request.body as any).aps.alert.title, (request.body as any).open])
      )
        .toEqual([
          ["tok-mathieu", "Import blocked · b", "fixes"],
          ["tok-julie", "No source · n", "fixes"]
        ])
      expect((sent[0]?.body as any).aps["thread-id"]).toBe("fix.importBlocked")
      const journal = yield* Journal
      expect(
        (yield* journal.history({ limit: 10 })).entries.filter((entry) => entry.kind === "fix.found").map((
          entry
        ) => entry.text)
      ).toEqual(["To fix · No source · n", "To fix · Import blocked · b"])

      // Kept at home: the same list after a restart notifies nothing.
      const stored = yield* (yield* HomeDocuments).get(noticesKey)
      expect(Option.isSome(stored) && (stored.value as Notices).known.map((known) => known.id)).toEqual([
        "a",
        "b",
        "n"
      ])
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(sent).toHaveLength(2)
    }).pipe(Effect.provide(layer)))

  it.effect("a planned deletion reaches Apple with its buttons' category and the fix they act on", () =>
    Effect.gen(function*() {
      sent.length = 0
      current = listOf([])
      const home = yield* makeFakeHome({ services: ["reclaimerr"] })
      yield* home.connect
      const notices = yield* FixNotices
      yield* pairIphone("Mathieu", "tok-mathieu", ["plannedDeletion"])
      yield* notices.check
      current = listOf([deletion("Up", 5 * day)])
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      const body = sent[0]?.body as any
      expect(body.aps.category).toBe("fix.plannedDeletion")
      expect(body.fix).toBe("Up")
      expect(body.open).toBe("fixes")
    }).pipe(Effect.provide(layer)))

  it.effect("what the user hid stays known; nothing is read while no iPhone wants a kind", () =>
    Effect.gen(function*() {
      sent.length = 0
      reads = 0
      current = listOf([])
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const notices = yield* FixNotices
      const iphone = yield* pairIphone("Mathieu", "tok-mathieu", ["importBlocked"])
      yield* notices.check
      yield* (yield* HomeDocuments).put(letGoKey("h"), { at: 0 })
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      // No longer hidden: it shows, and says nothing.
      current = listOf([fix("h", "importBlocked")])
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(sent).toEqual([])

      yield* (yield* Devices).setPreferences(iphone, { fixes: [] })
      const before = reads
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(reads).toBe(before)
    }).pipe(Effect.provide(layer)))

  it.effect("a kind the home doesn't watch notifies no one; watched again, it starts from what is there", () =>
    Effect.gen(function*() {
      sent.length = 0
      reads = 0
      watched = ["importBlocked"]
      current = listOf([])
      const home = yield* makeFakeHome({ services: ["radarr"] })
      yield* home.connect
      const notices = yield* FixNotices
      yield* pairIphone("Mathieu", "tok-mathieu", ["noSource"])
      // The only kind this iPhone wants isn't watched: the list isn't worked out.
      yield* notices.check
      expect(reads).toBe(0)

      watched = ["importBlocked", "noSource"]
      current = listOf([fix("n", "noSource")])
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(reads).toBe(1)
      expect(sent).toEqual([])
      current = listOf([fix("n", "noSource"), fix("m", "noSource")])
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(sent.map((request) => (request.body as any).aps.alert.title)).toEqual(["No source · m"])

      // Not watched again, then watched: what appeared meanwhile isn't notified.
      sent.length = 0
      watched = ["importBlocked"]
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      current = listOf([fix("n", "noSource"), fix("m", "noSource"), fix("o", "noSource")])
      watched = ["importBlocked", "noSource"]
      yield* TestClock.adjust(checkEveryMs)
      yield* notices.check
      expect(sent).toEqual([])
    }).pipe(Effect.provide(layer)))
})
