import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, inLanguage, inLanguageDeep, QuaiApi } from "@quai/api"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { shareEverySeconds, shareWatchId } from "@quai/domain/integrations/spotarrShares.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import type { ApnsRequest } from "@quai/domain/push/Apns.ts"
import {
  followedForMs,
  identifiedNote,
  sharedNote,
  spottedNotification,
  watchedForMs,
  watchedSharesKey
} from "@quai/domain/spotted/WatchedShares.ts"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { type FakeHome, makeFakeHome, recordedHome } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { testAppPushingTo } from "./testApp.ts"

const rpc = (method: string) => `spotarr POST /api/spotarr.v1.SpotarrService/${method}`

interface Recorded {
  readonly share: { readonly id: string; readonly identification: object; readonly [key: string]: unknown }
}

// Recorded from Spotarr 0.20.0. `CreateShare` answers the Share queued; what `GetShare` answers for
// it later is that Share with the Identification of another recorded Share (ready with Dune: Part Two
// and Dune, failed), or with Spotarr's no match status.
const queued = fixture("spotarr/created.json") as Recorded
const id = queued.share.id
const watch = shareWatchId(id)
const as = (other: Recorded): Recorded => ({ share: { ...other.share, id, source: "instagram.com" } })
const ready = as(fixture("spotarr/share.json") as Recorded)
const failed = as(fixture("spotarr/share-failed.json") as Recorded)
const noMatch: Recorded = {
  share: { ...queued.share, identification: { status: "IDENTIFICATION_STATUS_NO_MATCH", clues: {} } }
}
const unknown = fixture("spotarr/share-unknown.json")

/** A fake home with Spotarr, connected; `getShare` is what Spotarr answers the app's own reads of the Share. */
/** Spotarr's list with the Share alone, without a Candidate, in this state. */
const listingOf = (status: string) => ({
  candidates: [],
  sharesWithoutCandidate: [{ id, createdAt: "2026-12-25T15:29:21.117Z", source: "instagram.com", status }]
})

const homeWith = (getShare: () => Recorded = () => queued, listed: () => object = () => ({ candidates: [] })) =>
  Effect.tap(
    makeFakeHome({
      services: ["radarr", "sonarr", "spotarr"],
      answer: recordedHome({
        "radarr GET /api/v3/movie": "radarr/movies.json",
        "sonarr GET /api/v3/series": "sonarr/series.json",
        [rpc("CreateShare")]: "spotarr/created.json",
        [rpc("GetShare")]: () => ({ json: getShare() }),
        [rpc("ListCandidates")]: () => ({ json: listed() }),
        [rpc("DeleteShare")]: { json: {} }
      })
    }),
    (home) => home.connect
  )

/** Pairs an iPhone that allowed notifications (its token: `note-<name>`), and returns its signed-in client. */
const paired = (name: string) =>
  Effect.gen(function*() {
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { deviceId, token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name, apnsEnvironment: "development", code: qr.code, notificationToken: `note-${name}` }
    })
    const api = yield* HttpApiTest.groups(QuaiApi, ["spotted", "devices"]).pipe(
      Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
        next(HttpClientRequest.bearerToken(request, token))))
    )
    return { deviceId, spotted: api.spotted, devices: api.devices }
  })

const link = { payload: { url: "https://www.instagram.com/reel/new/" } }

/** Each notification pushed: who got it, its title and body, and what its tap opens. */
const pushed = (sent: ReadonlyArray<ApnsRequest>) =>
  sent.map((request) => {
    const body = request.body as {
      aps: { alert: { title: string; body?: string }; "thread-id": string }
      open?: string
      share?: string
      source?: string
    }
    return [request.deviceToken, body.aps.alert.title, body.aps.alert.body, body.open, body.share, body.source]
  })

const journalLines = Effect.map(
  Effect.flatMap(Effect.service(Journal), (journal) => journal.since(undefined)),
  (tail) => tail.entries.filter((entry) => entry.kind.startsWith("spotted.")).map((entry) => entry.text)
)

const beat = Effect.flatMap(Effect.service(Hub), (hub) => hub.beat)

describe("what is said of a Share, in French", () => {
  const share = (titles: ReadonlyArray<string>, source = "instagram.com") => ({
    id: "shr_1",
    source,
    identification: titles.length === 0 ? "noMatch" as const : "ready" as const,
    candidates: titles.map((title) => ({ title: { title } })) as never
  })
  const french = <A>(value: A) => inLanguageDeep(value, "fr")

  it("its notification: nothing, one title or several spotted", () => {
    expect(french(spottedNotification(share([])))).toMatchObject({ title: "Rien de repéré", body: "instagram.com" })
    expect(french(spottedNotification(share(["Dune"])))).toMatchObject({
      title: "1 titre repéré",
      body: "Dune · instagram.com"
    })
    expect(french(spottedNotification(share(["Dune", "Arrival"])))).toMatchObject({
      title: "2 titres repérés",
      body: "Dune, Arrival · instagram.com"
    })
  })

  it("the journal's line of a link shared, with its source or without", () => {
    expect(french(sharedNote(share([]), "Julie"))).toMatchObject({
      text: "Julie a partagé un lien (instagram.com)",
      headline: "instagram.com",
      subline: "Partagé"
    })
    expect(french(sharedNote(share([], ""), "Julie"))).toMatchObject({
      text: "Julie a partagé un lien",
      headline: "Un lien"
    })
    expect(sharedNote(share([], ""), "Julie")).toMatchObject({ text: "Julie shared a link", headline: "A link" })
  })

  it("the journal's line of an Identification that ended: nothing, one title, several, or why it failed", () => {
    expect(french(identifiedNote(share([])))).toMatchObject({
      text: "Spotarr n'a rien repéré dans un lien (instagram.com)",
      subline: "Rien de repéré"
    })
    expect(french(identifiedNote(share(["Dune"], "")))).toMatchObject({
      text: "Spotarr a repéré 1 titre dans un lien\u00a0: Dune",
      headline: "Un lien",
      subline: "1 titre repéré"
    })
    expect(french(identifiedNote(share(["Dune", "Arrival"])))).toMatchObject({
      text: "Spotarr a repéré 2 titres dans un lien (instagram.com)\u00a0: Dune, Arrival",
      subline: "2 titres repérés"
    })
    // Spotarr's own words for what failed stay as they are.
    const failed = { ...share([]), identification: "failed" as const, error: "the video is private" }
    expect(french(identifiedNote(failed))).toMatchObject({
      text: "Spotarr n'a rien repéré dans un lien (instagram.com)\u00a0: the video is private"
    })
    expect(identifiedNote(share(["Dune"], ""))).toMatchObject({ text: "Spotarr spotted 1 title in a link: Dune" })
  })
})

/** What Quai Home keeps of the Shares it watches. */
const kept = (home: FakeHome) => (home.documents.get(watchedSharesKey) as { shares: ReadonlyArray<unknown> }).shares

/** Long enough for the iPhone that shared to have stopped following the Share. */
const sheetClosed = TestClock.adjust(followedForMs + 1)

const pushingTo = (sent: Array<ApnsRequest>) => Effect.provide(testAppPushingTo(sent))

describe("a Share sent through Quai", () => {
  const sent: Array<ApnsRequest> = []

  it.effect("is watched every 3 seconds while its Identification runs; ready: its iPhone is notified, once", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* beat
      // Nothing is watched until a Share is sent.
      expect(home.state.watches.filter((one) => one.id.startsWith("spotarr:share:"))).toEqual([])

      yield* julie.spotted.send(link)
      expect(home.watch(watch)).toEqual({
        id: watch,
        service: "spotarr",
        path: "/api/spotarr.v1.SpotarrService/GetShare",
        body: { id },
        everySeconds: shareEverySeconds
      })
      expect(shareEverySeconds).toBe(3)
      expect(kept(home)).toEqual([{ id, deviceId: julie.deviceId, sharedAt: 0 }])

      yield* sheetClosed
      yield* home.snapshot(watch, queued)
      yield* home.snapshot(watch, {
        share: { ...queued.share, identification: { status: "IDENTIFICATION_STATUS_PROCESSING" } }
      })
      expect(sent).toEqual([])
      expect(home.watch(watch)).toBeDefined()

      yield* home.snapshot(watch, ready)
      expect(pushed(sent)).toEqual([
        ["note-Julie", "2 titles spotted", "Dune: Part Two, Dune · instagram.com", "share", id, "instagram.com"]
      ])
      expect((sent[0]!.body as { aps: { "thread-id": string } }).aps["thread-id"]).toBe("spotted")
      // The watch stops, and Quai Home forgets which iPhone shared.
      expect(home.watch(watch)).toBeUndefined()
      expect(kept(home)).toEqual([])
      expect(yield* journalLines).toEqual([
        "Julie shared a link from instagram.com",
        "Spotarr spotted 2 titles in a link from instagram.com: Dune: Part Two, Dune"
      ])
      expect((yield* journalLines).map((line) => inLanguage(line, "fr"))).toEqual([
        "Julie a partagé un lien (instagram.com)",
        "Spotarr a repéré 2 titres dans un lien (instagram.com)\u00a0: Dune: Part Two, Dune"
      ])

      // Read once more by a poll already on its way, then nothing for hours: never a second one.
      yield* home.snapshot(watch, ready)
      yield* TestClock.adjust(watchedForMs)
      yield* beat
      expect(sent).toHaveLength(1)
      expect(yield* journalLines).toHaveLength(2)
    }).pipe(pushingTo(sent)))

  it.effect("no match: Nothing spotted, with the source", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, noMatch)
      expect(pushed(sent)).toEqual([["note-Julie", "Nothing spotted", "instagram.com", "share", id, "instagram.com"]])
      expect(home.watch(watch)).toBeUndefined()
      expect((yield* journalLines)[1]).toEqual("Spotarr spotted nothing in a link from instagram.com")
    }).pipe(pushingTo(sent)))

  it.effect("an Identification that fails: Nothing spotted too, and the journal says why", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, failed)
      expect(pushed(sent)).toEqual([["note-Julie", "Nothing spotted", "instagram.com", "share", id, "instagram.com"]])
      expect(home.watch(watch)).toBeUndefined()
      expect((yield* journalLines)[1]).toEqual(
        "Spotarr spotted nothing in a link from instagram.com: the video is private"
      )
    }).pipe(pushingTo(sent)))

  it.effect("one title: said in the singular", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      const candidates = ready.share.candidates as ReadonlyArray<unknown>
      yield* home.snapshot(watch, { share: { ...ready.share, candidates: candidates.slice(0, 1) } })
      expect(pushed(sent).map(([, title, body]) => [title, body])).toEqual([
        ["1 title spotted", "Dune: Part Two · instagram.com"]
      ])
    }).pipe(pushingTo(sent)))

  it.effect("Spotarr offline mid-way: the watch goes on, and notifies once it answers again", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, queued)
      yield* home.failWatch(watch)
      yield* home.snapshot(watch, "<html>Bad gateway</html>", 502)
      yield* beat
      expect(sent).toEqual([])
      expect(home.watch(watch)).toBeDefined()
      yield* home.snapshot(watch, ready)
      expect(pushed(sent).map(([, title]) => title)).toEqual(["2 titles spotted"])
    }).pipe(pushingTo(sent)))

  it.effect("Spotarr offline for good: the watch stops after its longest wait and a margin, without a word", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* home.failWatch(watch)
      yield* TestClock.adjust(watchedForMs)
      yield* beat
      expect(home.watch(watch)).toBeDefined()
      yield* TestClock.adjust(1)
      yield* beat
      expect(watchedForMs).toBe(6 * 60_000)
      expect(home.watch(watch)).toBeUndefined()
      expect(kept(home)).toEqual([])
      expect(sent).toEqual([])
      expect(yield* journalLines).toEqual(["Julie shared a link from instagram.com"])
    }).pipe(pushingTo(sent)))

  it.effect("the Share deleted mid-way, in Spotarr or through Quai: the watch stops, nothing is notified", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, unknown, 404)
      expect(home.watch(watch)).toBeUndefined()
      expect(kept(home)).toEqual([])

      yield* julie.spotted.send(link)
      expect(home.watch(watch)).toBeDefined()
      yield* julie.spotted.remove({ params: { id } })
      yield* beat
      expect(home.watch(watch)).toBeUndefined()
      expect(kept(home)).toEqual([])
      expect(sent).toEqual([])
    }).pipe(pushingTo(sent)))

  it.effect("the topic off on its iPhone: no notification, the journal still says how it ended", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      expect((yield* julie.devices.preferences()).spotted).toBeUndefined()
      expect((yield* julie.devices.savePreferences({ payload: { spotted: false } })).spotted).toBe(false)
      yield* julie.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, ready)
      expect(sent).toEqual([])
      expect(home.watch(watch)).toBeUndefined()
      expect(yield* journalLines).toHaveLength(2)
    }).pipe(pushingTo(sent)))

  it.effect("two iPhones: only the one that shared is notified, whatever the other reads", () =>
    Effect.gen(function*() {
      sent.length = 0
      let answer = queued
      const home = yield* homeWith(() => answer)
      const julie = yield* paired("Julie")
      const mathieu = yield* paired("Mathieu")
      yield* julie.spotted.send(link)
      yield* sheetClosed
      // Mathieu opens the Share's page and reads the result: it isn't his to follow.
      answer = ready
      expect((yield* mathieu.spotted.share({ params: { id } })).identification).toBe("ready")
      expect(home.watch(watch)).toBeDefined()
      yield* home.snapshot(watch, ready)
      expect(pushed(sent).map(([token]) => token)).toEqual(["note-Julie"])
    }).pipe(pushingTo(sent)))

  it.effect("an iPhone that never allowed notifications: nothing to send, the watch still ends", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "Silent", apnsEnvironment: "development", code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, ["spotted"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      yield* api.spotted.send(link)
      yield* sheetClosed
      yield* home.snapshot(watch, ready)
      expect(sent).toEqual([])
      expect(home.watch(watch)).toBeUndefined()
    }).pipe(pushingTo(sent)))
})

describe("the iPhone that shared still follows the Share", () => {
  const sent: Array<ApnsRequest> = []

  it.effect("it reads the result itself: its screen showed it, no notification", () =>
    Effect.gen(function*() {
      sent.length = 0
      let answer = queued
      const home = yield* homeWith(() => answer)
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      // It follows: a read every 3 seconds.
      yield* TestClock.adjust("3 seconds")
      expect((yield* julie.spotted.share({ params: { id } })).identification).toBe("queued")
      yield* TestClock.adjust("3 seconds")
      expect((yield* julie.spotted.share({ params: { id } })).identification).toBe("queued")
      // Quai Home's watch sees the end first: it waits for the iPhone's next read.
      yield* TestClock.adjust("2 seconds")
      yield* home.snapshot(watch, ready)
      yield* beat
      expect(sent).toEqual([])
      expect(kept(home)).toHaveLength(1)

      answer = ready
      yield* TestClock.adjust("1 seconds")
      expect((yield* julie.spotted.share({ params: { id } })).identification).toBe("ready")
      expect(kept(home)).toEqual([])
      yield* sheetClosed
      yield* beat
      expect(home.watch(watch)).toBeUndefined()
      expect(sent).toEqual([])
      expect(yield* journalLines).toEqual([
        "Julie shared a link from instagram.com",
        "Spotarr spotted 2 titles in a link from instagram.com: Dune: Part Two, Dune"
      ])
    }).pipe(pushingTo(sent)))

  it.effect("it reads the result before Quai Home's watch does: no notification either", () =>
    Effect.gen(function*() {
      sent.length = 0
      let answer = queued
      const home = yield* homeWith(() => answer)
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      answer = ready
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.share({ params: { id } })
      yield* home.snapshot(watch, ready)
      yield* sheetClosed
      yield* beat
      expect(sent).toEqual([])
      expect(yield* journalLines).toHaveLength(2)
    }).pipe(pushingTo(sent)))

  it.effect("it follows Spotted, the list, and sees the Share end there: no notification", () =>
    Effect.gen(function*() {
      sent.length = 0
      /** Spotted as Spotarr lists it: the Share without a Candidate while it identifies, then ended. */
      let identifying = true
      const listing = () => listingOf(identifying ? "IDENTIFICATION_STATUS_QUEUED" : "IDENTIFICATION_STATUS_NO_MATCH")
      const home = yield* homeWith(() => queued, listing)
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.list()
      // The watch reads the end while Spotted still shows on the iPhone: it waits.
      yield* home.snapshot(watch, ready)
      yield* beat
      expect(sent).toEqual([])
      identifying = false
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.list()
      expect(kept(home)).toEqual([])
      yield* sheetClosed
      yield* beat
      expect(sent).toEqual([])
      expect(yield* journalLines).toHaveLength(2)
    }).pipe(pushingTo(sent)))

  it.effect("the list shows the end before Quai Home's watch reads it, or to another iPhone: only its own counts", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith(() => queued, () => listingOf("IDENTIFICATION_STATUS_NO_MATCH"))
      const julie = yield* paired("Julie")
      const other = yield* paired("Other")
      yield* julie.spotted.send(link)
      // Another iPhone reading the list says nothing of the one that shared.
      yield* other.spotted.list()
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.list()
      expect(kept(home)).toHaveLength(1)
      yield* home.snapshot(watch, ready)
      yield* beat
      expect(kept(home)).toEqual([])
      expect(sent).toEqual([])
    }).pipe(pushingTo(sent)))

  it.effect("a list that doesn't show the Share says nothing of it: its iPhone is notified", () =>
    Effect.gen(function*() {
      sent.length = 0
      // Spotarr lists no Share at all: neither identifying nor ended.
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.list()
      yield* TestClock.adjust(followedForMs + 1)
      yield* home.snapshot(watch, ready)
      yield* beat
      expect(kept(home)).toEqual([])
      expect(pushed(sent).map(([token, title]) => [token, title])).toEqual([["note-Julie", "2 titles spotted"]])
    }).pipe(pushingTo(sent)))

  it.effect("it stops following before the result: notified once its reads stopped for 10 seconds", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      yield* julie.spotted.send(link)
      yield* TestClock.adjust("3 seconds")
      yield* julie.spotted.share({ params: { id } })
      // The sheet is closed here. The Identification ends 2 seconds later.
      yield* TestClock.adjust("2 seconds")
      yield* home.snapshot(watch, ready)
      expect(sent).toEqual([])
      yield* TestClock.adjust(followedForMs - 2000)
      yield* beat
      expect(sent).toEqual([])
      yield* TestClock.adjust(1)
      yield* beat
      expect(pushed(sent).map(([token, title]) => [token, title])).toEqual([["note-Julie", "2 titles spotted"]])
      expect(followedForMs).toBe(10_000)
      yield* beat
      expect(sent).toHaveLength(1)
      expect(home.watch(watch)).toBeUndefined()
    }).pipe(pushingTo(sent)))

  it.effect("a link Spotarr identifies at once: the answer to the send is the result, nothing is watched", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* makeFakeHome({
        services: ["spotarr"],
        answer: recordedHome({ [rpc("CreateShare")]: { json: ready } })
      })
      yield* home.connect
      const julie = yield* paired("Julie")
      expect((yield* julie.spotted.send(link)).identification).toBe("ready")
      yield* beat
      expect(home.watch(watch)).toBeUndefined()
      expect(home.documents.get(watchedSharesKey)).toBeUndefined()
      expect(sent).toEqual([])
      expect(yield* journalLines).toHaveLength(2)
    }).pipe(pushingTo(sent)))
})

describe("Quai Home restarting while an Identification runs", () => {
  const sent: Array<ApnsRequest> = []

  it.effect("goes on watching what it kept, and notifies once", () =>
    Effect.gen(function*() {
      sent.length = 0
      yield* TestClock.setTime(60_000)
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      // What the Quai Home from before the restart kept: the Share sent 30 seconds ago.
      home.documents.set(watchedSharesKey, { shares: [{ id, deviceId: julie.deviceId, sharedAt: 30_000 }] })
      yield* beat
      expect(home.watch(watch)?.everySeconds).toBe(3)
      yield* home.snapshot(watch, ready)
      expect(pushed(sent).map(([token, title]) => [token, title])).toEqual([["note-Julie", "2 titles spotted"]])
      expect(kept(home)).toEqual([])
      expect(home.watch(watch)).toBeUndefined()
    }).pipe(pushingTo(sent)))

  it.effect("a Share notified before the restart is no longer kept: nothing to notify again", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      yield* paired("Julie")
      home.documents.set(watchedSharesKey, { shares: [] })
      yield* beat
      expect(home.watch(watch)).toBeUndefined()
      yield* home.snapshot(watch, ready)
      expect(sent).toEqual([])
    }).pipe(pushingTo(sent)))

  it.effect("a Share kept from too long ago is forgotten at the first heartbeat: never watched forever", () =>
    Effect.gen(function*() {
      sent.length = 0
      yield* TestClock.setTime(watchedForMs + 30_001)
      const home = yield* homeWith()
      const julie = yield* paired("Julie")
      home.documents.set(watchedSharesKey, { shares: [{ id, deviceId: julie.deviceId, sharedAt: 30_000 }] })
      yield* beat
      expect(home.watch(watch)).toBeUndefined()
      expect(kept(home)).toEqual([])
      expect(sent).toEqual([])
    }).pipe(pushingTo(sent)))

  it.effect("what it kept that it can't read is nothing to watch", () =>
    Effect.gen(function*() {
      sent.length = 0
      const home = yield* homeWith()
      home.documents.set(watchedSharesKey, { shares: "none" })
      yield* beat
      expect(home.state.watches.filter((one) => one.id.startsWith("spotarr:share:"))).toEqual([])
    }).pipe(pushingTo(sent)))
})
