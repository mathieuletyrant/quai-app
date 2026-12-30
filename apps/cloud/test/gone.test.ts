import { describe, expect, it } from "@effect/vitest"
import { type DeviceId, type GoneKind, inLanguage, inLanguageDeep } from "@quai/api"
import {
  copiesLeftWords,
  goneItem,
  goneTitle,
  isFresh,
  outcomeMetadata,
  outcomeText,
  sizeText
} from "@quai/domain/gone/Gone.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import {
  cleanedGone,
  cleanedNote,
  cleanedRead,
  cleanedWatchId,
  removalGone,
  removalsRead,
  removalsWatchId
} from "@quai/domain/integrations/cleanuparr.ts"
import { unseenSince } from "@quai/domain/integrations/EventFeed.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { carriedOut, type FileEvent, fileEventsRead, fileEventTitle } from "@quai/domain/integrations/reclaimerr.ts"
import {
  carriedOutDetail,
  carriedOutNote,
  deletionsWatchId,
  fileEventsWatchId
} from "@quai/domain/integrations/reclaimerrGone.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { DiskReadings } from "@quai/domain/storage/DiskReadings.ts"
import { ShownSpaceBack } from "@quai/domain/upcoming/ShownSpaceBack.ts"
import { Effect, Layer, Redacted, Schema } from "effect"
import { TestClock } from "effect/testing"
import { generateKeyPairSync } from "node:crypto"
import { makeApns } from "../src/push/ApnsClient.ts"
import { cloud, makeFakeHome, recordedHome, type Recording } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { fakeApns } from "./push/fakeApns.ts"

const keyPem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
  .export({ type: "pkcs8", format: "pem" }).toString()

/** Ten past ten on the day Reclaimerr deleted the fixture's two titles, a few seconds after its run. */
const now = Date.parse("2026-11-25T10:10:00Z")

const deletedPage = () => fixture("reclaimerr/events-deleted.json") as { items: Array<FileEvent> }
const [severance, up] = deletedPage().items as [FileEvent, FileEvent]

describe("gone: the words", () => {
  it("a size in decimal units, like the iPhone's; space back only when some surely came back", () => {
    expect(sizeText(24_491_050_987)).toEqual("24 GB")
    expect(sizeText(1_234_000_000_000)).toEqual("1.2 TB")
    expect(sizeText(650_000_000)).toEqual("650 MB")
    expect(sizeText(1000)).toEqual("1 MB")
    expect(outcomeText(24_491_050_987, undefined)).toEqual(" · 24 GB back")
    expect(outcomeText(undefined, undefined)).toEqual("")
    expect(outcomeText(0, undefined)).toEqual("")
  })

  it("the copies left, said only when no space came back", () => {
    expect(outcomeText(undefined, { torrents: 1 })).toEqual(" · 1 torrent still seeds its files")
    expect(outcomeText(undefined, { torrents: 3 })).toEqual(" · 3 torrents still seed its files")
    expect(outcomeText(undefined, { elsewhere: true })).toEqual(" · a copy still holds its files")
    expect(outcomeText(undefined, undefined)).toEqual("")
    expect(copiesLeftWords({ torrents: 1 })).toEqual(" · 1 torrent left")
    expect(copiesLeftWords({ torrents: 3 })).toEqual(" · 3 torrents left")
    expect(copiesLeftWords({ elsewhere: true })).toEqual(" · a copy left")
    expect(copiesLeftWords(undefined)).toEqual("")
    expect(outcomeText(24_491_050_987, { torrents: 1 })).toEqual(" · 24 GB back")
    expect(outcomeText(undefined, { torrents: 1 })).toEqual(" · 1 torrent still seeds its files")
    expect(outcomeText(0, undefined)).toEqual("")
  })

  it("notified within the hour it happened, the journal only after", () => {
    expect(isFresh({ at: now - 3600_000 }, now)).toBe(true)
    expect(isFresh({ at: now - 3600_001 }, now)).toBe(false)
    expect(goneTitle({ title: "Vampire Diaries S07" })).toEqual("Vampire Diaries S07 is gone")
  })

  it("the same words in French: Go, To and Mo after a space that never breaks, a decimal comma, one torrent for 0 and 1", () => {
    const french = (text: string) => inLanguage(text, "fr")
    expect(french(sizeText(24_491_050_987))).toBe("24\u00a0Go")
    expect(french(sizeText(1_234_000_000_000))).toBe("1,2\u00a0To")
    expect(french(sizeText(650_000_000))).toBe("650\u00a0Mo")
    expect(french(outcomeText(24_491_050_987, undefined))).toBe(" · 24\u00a0Go récupérés")
    expect(french(outcomeText(0, undefined))).toBe("")
    expect(french(outcomeText(undefined, { torrents: 0 }))).toBe(" · 0 torrent garde encore ses fichiers en seed")
    expect(french(outcomeText(undefined, { torrents: 1 }))).toBe(" · 1 torrent garde encore ses fichiers en seed")
    expect(french(outcomeText(undefined, { torrents: 2 }))).toBe(" · 2 torrents gardent encore ses fichiers en seed")
    expect(french(outcomeText(undefined, { elsewhere: true }))).toBe(" · une copie contient encore ses fichiers")
    expect(french(copiesLeftWords({ torrents: 0 }))).toBe(" · 0 torrent restant")
    expect(french(copiesLeftWords({ torrents: 1 }))).toBe(" · 1 torrent restant")
    expect(french(copiesLeftWords({ torrents: 2 }))).toBe(" · 2 torrents restants")
    expect(french(copiesLeftWords({ elsewhere: true }))).toBe(" · une copie restante")
    expect(french(outcomeText(undefined, { torrents: 3 }))).toBe(" · 3 torrents gardent encore ses fichiers en seed")
    expect(french(goneTitle({ title: "Vampire Diaries S07" }))).toBe("Vampire Diaries S07 n'est plus là")
    expect(outcomeMetadata(24_491_050_987, { torrents: 1 }).map((line) => [french(line.label), french(line.value)]))
      .toEqual([["Espace", "24\u00a0Go récupérés"]])
    expect(outcomeMetadata(undefined, { torrents: 2 }).map((line) => [french(line.label), french(line.value)]))
      .toEqual([["Fichiers", "2 torrents gardent encore ses fichiers en seed"]])
    expect(outcomeMetadata(0, undefined)).toEqual([])
  })

  it("a Reclaimerr event's title: a season or an episode after its series", () => {
    expect(fileEventTitle(severance)).toBe("Severance S01")
    expect(fileEventTitle(up)).toBe("Up")
    expect(fileEventTitle({ ...severance, payload: { ...severance.payload, episode_number: 4 } })).toBe(
      "Severance S01E04"
    )
    expect(fileEventTitle({ ...up, payload: {} })).toBe("A title")
  })

  it("what Reclaimerr did, and the space back when sure", () => {
    expect(carriedOutDetail(up, 24_491_050_987)).toEqual("Deleted by Reclaimerr · 24 GB back")
    expect(carriedOutDetail({ ...up, type: "candidate.moved" }, undefined)).toEqual("Moved by Reclaimerr")
    expect(carriedOutNote("Up", up, undefined)).toEqual({
      level: "info",
      source: "reclaimerr",
      kind: "reclaimerr.deleted",
      text: "Reclaimerr deleted Up",
      headline: "Up",
      subline: "Deleted",
      title: "Up"
    })
    expect(carriedOutNote("Up", up, 24_491_050_987)).toMatchObject({
      subline: "Deleted",
      metadata: [{ label: "Space", value: "24 GB back" }]
    })
    expect(carriedOutNote("Up", up, undefined, { torrents: 2 }).metadata)
      .toEqual([{ label: "Files", value: "2 torrents still seed its files" }])
    expect(carriedOutNote("Up", { ...up, type: "candidate.moved" }, undefined)).toMatchObject({
      kind: "reclaimerr.moved",
      subline: "Moved"
    })
  })

  it("what Reclaimerr did, in French: deleted or moved, in the notification and in the journal", () => {
    const moved = { ...up, type: "candidate.moved" }
    expect(inLanguage(carriedOutDetail(up, undefined), "fr")).toBe("Supprimé par Reclaimerr")
    expect(inLanguage(carriedOutDetail(moved, undefined), "fr")).toBe("Déplacé par Reclaimerr")
    expect(inLanguageDeep(carriedOutNote("Up", up, undefined), "fr")).toMatchObject({
      text: "Reclaimerr a supprimé Up",
      headline: "Up",
      subline: "Supprimé"
    })
    expect(inLanguageDeep(carriedOutNote("Up", moved, undefined), "fr")).toMatchObject({
      text: "Reclaimerr a déplacé Up",
      subline: "Déplacé"
    })
  })

  it("the candidate carried out: as Reclaimerr last listed it, else from the event, due now", () => {
    const listed = (fixture("reclaimerr/candidates.json") as { items: Array<{ id: number }> }).items[0] as never
    expect(carriedOut(up, listed, now)).toMatchObject({
      service: "reclaimerr",
      id: (listed as { id: number }).id,
      deletesAt: now / 1000,
      operation: "delete"
    })
    expect(carriedOut(severance, undefined, now)).toMatchObject({
      id: 47,
      media: "series",
      title: "Severance S01",
      tmdbId: 95396,
      scope: "season",
      seasonNumber: 1,
      operation: "delete"
    })
    expect(carriedOut({ ...up, type: "candidate.moved" }, undefined, now).operation).toBe("move")
  })

  it("Reclaimerr's feed is read from the start of the hour before: the path changes once an hour", () => {
    expect(fileEventsRead("candidate.deleted", now).path).toBe(
      "/api/v1/events?event_type=candidate.deleted&limit=200&occurred_after=2026-11-25T09%3A00%3A00.000Z"
    )
    expect(fileEventsRead("candidate.deleted", now + 40 * 60_000).path).toBe(
      fileEventsRead("candidate.deleted", now).path
    )
  })

  it("Cleanuparr's removals and seed cleanups, in words", () => {
    const [removal] = Schema.decodeUnknownSync(removalsRead.schema)(fixture("cleanuparr/events-removed.json")).items
    expect(removalGone(removal!, now)).toEqual(goneItem({
      kind: "stuckRemoval",
      source: "cleanuparr",
      at: now,
      // Its release's title, not its name: the notification reads as the library does.
      title: "Some Show · S03E04",
      detail: "Cleanuparr took it out of the queue: its import kept failing"
    }))
    const [cleaned] = Schema.decodeUnknownSync(cleanedRead.schema)(fixture("cleanuparr/events-cleaned.json")).items
    expect(cleanedNote(cleaned!, 6_000_000_000)).toMatchObject({
      headline: "Fool Night · Season 1",
      subline: "Seed cleanup",
      metadata: [
        { label: "Ratio", value: "2.1" },
        { label: "Seeded", value: "14 days" },
        { label: "Space", value: "6 GB back" },
        { label: "Release", value: "Fool.Night.S01.1080p.WEB-DL-GRP" }
      ]
    })
    expect(cleanedNote({ ...cleaned!, itemTitle: null, seedRatio: null, seedingTimeHours: null }))
      .not.toHaveProperty("metadata")
    const { itemTitle: _, ...unnamed } = cleaned!
    expect(cleanedNote(unnamed).headline).toEqual("A torrent")
    expect(cleanedNote(cleaned!).text).toEqual(
      "Cleanuparr took Fool.Night.S01.1080p.WEB-DL-GRP out of the download client after seeding (ratio 2.1, 14 days)"
    )
    expect(cleanedNote({ ...cleaned!, seedRatio: null, seedingTimeHours: 30 }).text).toEqual(
      "Cleanuparr took Fool.Night.S01.1080p.WEB-DL-GRP out of the download client after seeding (30 hours)"
    )
    expect(cleanedGone(cleaned!, now)).toMatchObject({
      title: "Fool Night · Season 1",
      detail: "Cleanuparr took it out of the download client after seeding"
    })
  })

  it("Cleanuparr's removals and seed cleanups, in French: a decimal comma, an hour or hours", () => {
    const french = (text: string | undefined) => inLanguage(text ?? "", "fr")
    const [removal] = Schema.decodeUnknownSync(removalsRead.schema)(fixture("cleanuparr/events-removed.json")).items
    expect(french(removalGone(removal!, now).detail)).toBe(
      "Cleanuparr l'a retiré de la file\u00a0: son import échouait sans cesse"
    )
    const { itemTitle: _, ...unnamedRemoval } = removal!
    expect(french(removalGone(unnamedRemoval, now).title)).toBe("Un téléchargement")
    expect(french(removalGone({ ...removal!, deleteReason: null }, now).detail)).toBe(
      "Cleanuparr l'a retiré de la file"
    )
    const [cleaned] = Schema.decodeUnknownSync(cleanedRead.schema)(fixture("cleanuparr/events-cleaned.json")).items
    const note = cleanedNote(cleaned!)
    expect([french(note.text), french(note.subline)]).toEqual([
      "Cleanuparr a retiré Fool.Night.S01.1080p.WEB-DL-GRP du client de téléchargement après le seed (ratio 2,1, 14\u00a0jours)",
      "Nettoyage des seeds"
    ])
    expect(note.metadata?.slice(0, 2).map(({ label, value }) => [french(label), french(value)])).toEqual([
      ["Ratio", "2,1"],
      ["Durée de seed", "14\u00a0jours"]
    ])
    const seededFor = (hours: number) =>
      french(cleanedNote({ ...cleaned!, seedRatio: null, seedingTimeHours: hours }).metadata?.[0]?.value)
    expect([0, 1, 2, 47, 48].map(seededFor)).toEqual([
      "0\u00a0heure",
      "1\u00a0heure",
      "2\u00a0heures",
      "47\u00a0heures",
      "2\u00a0jours"
    ])
    const { itemTitle: __, ...unnamed } = cleaned!
    expect(french(cleanedNote(unnamed).headline)).toBe("Un torrent")
    expect(french(cleanedGone(cleaned!, now).detail)).toBe(
      "Cleanuparr l'a retiré du client de téléchargement après le seed"
    )
  })

  it("a feed's events: newer than the last taken, each once, oldest first", () => {
    const events = [{ id: "b", at: 30 }, { id: "a", at: 20 }, { id: "c", at: 10 }]
    expect(unseenSince(events, 15, new Set()).map((event) => event.id)).toEqual(["a", "b"])
    expect(unseenSince(events, 0, new Set(["a", "b", "c"]))).toEqual([])
  })
})

describe("gone: who wants it", () => {
  it.effect("off until an iPhone turns a kind on; only iPhones that allowed notifications count", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const devices = yield* Devices
      const julie = yield* paired("Julie", "note-julie")
      const mathieu = yield* paired("Mathieu", undefined)
      expect(yield* devices.goneWanted).toEqual([])
      expect(yield* devices.goneRecipients("plannedDeletion")).toEqual([])

      yield* devices.setPreferences(mathieu, { gone: ["plannedDeletion"] })
      // No notification token yet: nothing to send to.
      expect(yield* devices.goneWanted).toEqual([])

      yield* devices.setPreferences(julie, { gone: ["seedCleanup", "plannedDeletion"] })
      expect(yield* devices.goneWanted).toEqual(["plannedDeletion", "seedCleanup"])
      expect((yield* devices.goneRecipients("plannedDeletion")).map((recipient) => recipient.name)).toEqual(["Julie"])
      expect(yield* devices.goneRecipients("stuckRemoval")).toEqual([])
    }).pipe(Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.effect(Apns, makeApns(null)))))))
})

const paired = (name: string, notificationToken: string | undefined, gone?: ReadonlyArray<GoneKind>) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const pairedDevice = yield* devices.pair({ code, name, apnsEnvironment: "development" })
    if (pairedDevice._tag === "None") return yield* Effect.die("pairing failed")
    const id: DeviceId = pairedDevice.value.deviceId
    if (notificationToken !== undefined) yield* devices.update(id, { notificationToken })
    if (gone !== undefined) yield* devices.setPreferences(id, { gone })
    return id
  })

const withApple = <A, E, R>(
  test: (apple: Effect.Success<typeof fakeApns>) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function*() {
    const apple = yield* fakeApns
    const apns = yield* makeApns({
      keyPem: Redacted.make(keyPem),
      keyId: "KEY123",
      teamId: "TEAM456",
      topic: "com.mathieuletyrant.quai"
    }, { development: apple.url, production: apple.url })
    return yield* test(apple).pipe(
      Effect.provide(cloud(IntegrationsLive).pipe(Layer.provide(Layer.succeed(Apns, apns))))
    )
  })

const journalLines = (kind: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(Journal), (journal) => journal.since(undefined)),
    (tail) => tail.entries.filter((entry) => entry.kind === kind).map((entry) => entry.text)
  )

/** The notifications of what is gone, not the alerts. */
const pushed = (apple: Effect.Success<typeof fakeApns>) =>
  apple.hits.filter((hit) => String(hit.body.aps["thread-id"]).startsWith("gone.")).map((
    hit
  ) => [hit.body.aps.alert.title, hit.body.aps.alert.body, hit.body.aps["thread-id"]])

/** Vampire Diaries in Sonarr, with no torrent left: its season's space surely came back when deleted. */
const vampireHome = (torrents: Recording = { json: [] }): Readonly<Record<string, Recording>> => ({
  "sonarr GET /api/v3/series": {
    json: [{ id: 300, title: "The Vampire Diaries", year: 2009, tvdbId: 95491, tmdbId: 18165 }]
  },
  "sonarr GET /api/v3/history/since": { json: [] },
  "sonarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
  "qbittorrent GET /api/v2/torrents/info": torrents,
  "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json"
})

/** Reclaimerr's event of the deletion of the real home's Vampire Diaries S06 (candidate 7). */
const vampireDeleted = {
  items: [{
    id: "a1",
    type: "candidate.deleted",
    occurred_at: "2026-11-25T10:00:07Z",
    candidate_id: null,
    actor: { type: "system", id: null },
    payload: {
      action: "deleted",
      media_type: "series",
      title: "The Vampire Diaries",
      tmdb_id: 18165,
      candidate_id: 7,
      season_number: 6
    }
  }]
}

describe("gone: a planned deletion Reclaimerr carried out", () => {
  const deletedWatch = fileEventsWatchId("candidate.deleted")

  it.effect("its feed is watched while Quai Home reaches it, for the disk marks, on a Quai Home that allows it", () =>
    withApple(() =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        yield* home.connect
        // No iPhone wants Gone: its deletions are still disk marks.
        expect(home.watch(deletedWatch)).toEqual({
          id: deletedWatch,
          service: "reclaimerr",
          path: fileEventsRead("candidate.deleted", now).path,
          everySeconds: 60
        })
        expect(home.watch(fileEventsWatchId("candidate.moved"))?.service).toBe("reclaimerr")
        expect(home.watch(fileEventsWatchId("candidate.unmonitored"))?.service).toBe("reclaimerr")
        // An unmonitor that keeps the files gives nothing back: not watched.
        expect(home.watch("reclaimerr:candidate.unmonitored_only")).toBeUndefined()
      })
    ))

  it.effect("notified to the iPhones that turned it on, logged once, even let go; an hour late, logged only", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        // The last deletion Quai logged, before Quai Home went away for a while.
        home.journal.push({
          id: "0001764057600000-c000000",
          at: Date.parse("2026-11-25T08:00:00Z"),
          level: "info",
          source: "reclaimerr",
          kind: "reclaimerr.deleted",
          text: "Reclaimerr deleted Earlier"
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* paired("Julie", "note-julie", ["stuckRemoval"])
        // Up was let go in Quai: it is gone all the same.
        yield* (yield* HomeDocuments).put("fixes/dismissed/deletion-42", { at: 1 })
        yield* (yield* Hub).sync

        const stale = {
          ...up,
          id: "old",
          occurred_at: "2026-11-25T08:59:00Z",
          payload: { ...up.payload, candidate_id: 41, title: "Old" }
        }
        yield* home.snapshot(deletedWatch, { items: [stale, ...deletedPage().items] })
        expect(pushed(apple)).toEqual([
          ["Severance S01 is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"],
          ["Up is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"]
        ])
        expect(apple.hits.map((hit) => hit.path.split("/").at(-1))).toEqual(["note-mathieu", "note-mathieu"])
        expect(yield* journalLines("reclaimerr.deleted")).toEqual([
          "Reclaimerr deleted Old",
          "Reclaimerr deleted Severance S01",
          "Reclaimerr deleted Up"
        ])

        // Read again: nothing new.
        yield* home.snapshot(deletedWatch, { ...deletedPage(), has_more: true })
        expect(apple.hits).toHaveLength(2)
      })
    ))

  it.effect("each movie version Reclaimerr deletes is one event: notified once for its candidate, read once or later", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* home.snapshot(deletedWatch, { items: [up, { ...up, id: "second-version" }] })
        expect(pushed(apple)).toEqual([["Up is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"]])
        // A third version, in a later read: still the same candidate, gone already.
        yield* home.snapshot(deletedWatch, {
          items: [up, { ...up, id: "second-version" }, {
            ...up,
            id: "third-version",
            occurred_at: "2026-11-25T10:01:00Z"
          }]
        })
        expect(pushed(apple)).toHaveLength(1)
      })
    ))

  it.effect("what Reclaimerr deleted is a disk mark, on the disks of its kind, whether an iPhone wants Gone or not", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        yield* home.connect
        yield* home.snapshot(deletedWatch, deletedPage())
        expect(pushed(apple)).toEqual([])
        const marks = (yield* (yield* DiskReadings).marks).map((mark) => [mark.kind, mark.title, mark.holds])
        expect(marks).toEqual([["gone", "Up", "movies"], ["gone", "Severance S01", "shows"]])
      })
    ))

  it.effect("a season a rule unmonitored with its files deleted is gone: notified, logged and marked", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        const unmonitoredWatch = fileEventsWatchId("candidate.unmonitored")
        expect(home.watch(unmonitoredWatch)?.path).toBe(
          "/api/v1/events?event_type=candidate.unmonitored&limit=200&occurred_after=2026-11-25T09%3A00%3A00.000Z"
        )
        // What Reclaimerr 0.6.18 sent for the real home's Vampire Diaries: each season its own candidate.
        const season = (id: string, candidateId: number, seasonNumber: number) => ({
          ...vampireDeleted.items[0]!,
          id,
          type: "candidate.unmonitored",
          payload: {
            ...vampireDeleted.items[0]!.payload,
            action: "unmonitored",
            candidate_id: candidateId,
            season_number: seasonNumber
          }
        })
        yield* home.snapshot(unmonitoredWatch, { items: [season("u6", 7, 6), season("u7", 8, 7)] })
        expect(pushed(apple)).toEqual([
          ["The Vampire Diaries S06 is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"],
          ["The Vampire Diaries S07 is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"]
        ])
        expect(yield* journalLines("reclaimerr.deleted")).toEqual([
          "Reclaimerr deleted The Vampire Diaries S06",
          "Reclaimerr deleted The Vampire Diaries S07"
        ])
        const marks = (yield* (yield* DiskReadings).marks).map((mark) => [mark.kind, mark.title, mark.holds])
        expect(marks).toContainEqual(["gone", "The Vampire Diaries S06", "shows"])
        expect(marks).toContainEqual(["gone", "The Vampire Diaries S07", "shows"])
      })
    ))

  it.effect("a Cloud that starts again goes on from its last line in the journal", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: ["reclaimerr"] })
        home.journal.push({
          id: "0001764064809000-c000000",
          at: Date.parse("2026-11-25T10:00:10Z"),
          level: "info",
          source: "reclaimerr",
          kind: "reclaimerr.deleted",
          text: "Reclaimerr deleted Severance S01"
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* home.snapshot(deletedWatch, deletedPage())
        expect(pushed(apple).map(([title]) => title)).toEqual(["Up is gone"])
      })
    ))

  it.effect("the space back, when no torrent holds the files anymore; nothing when one may", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({
          services: ["sonarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome(vampireHome())
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        // Its size is known from the candidates read before the deletion: the feed doesn't say it.
        expect(home.watch(deletionsWatchId)?.service).toBe("reclaimerr")
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, vampireDeleted)
        expect(pushed(apple)).toEqual([
          ["Vampire Diaries S06 is gone", "Deleted by Reclaimerr · 24 GB back", "gone.plannedDeletion"]
        ])
        expect(yield* journalLines("reclaimerr.deleted")).toEqual([
          "Reclaimerr deleted Vampire Diaries S06 · 24 GB back"
        ])
      })
    ))

  it.effect("a torrent that may still seed the files: no space back", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const seeding = {
          json: [{
            hash: "abc",
            name: "The.Vampire.Diaries.S06.1080p.WEB-DL",
            progress: 1,
            ratio: 1,
            seeding_time: 3600,
            state: "stalledUP",
            size: 24_400_000_000,
            added_on: now / 1000 - 86400
          }]
        }
        const home = yield* makeFakeHome({
          services: ["sonarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome(vampireHome(seeding))
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, vampireDeleted)
        expect(pushed(apple)).toEqual([[
          "Vampire Diaries S06 is gone",
          "Deleted by Reclaimerr",
          "gone.plannedDeletion"
        ]])
      })
    ))

  it.effect("the stack can't say it when the deletion is carried out: the space back Upcoming last showed", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        // Sonarr busy with the deletion: its series don't answer, so the read now can't place the season.
        const { "sonarr GET /api/v3/series": _busy, ...busy } = vampireHome()
        const home = yield* makeFakeHome({
          services: ["sonarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome(busy)
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* (yield* ShownSpaceBack).remember(new Map([["deletion-7", 24_490_000_000]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, vampireDeleted)
        expect(pushed(apple)).toEqual([
          ["Vampire Diaries S06 is gone", "Deleted by Reclaimerr · 24 GB back", "gone.plannedDeletion"]
        ])
        const marks = (yield* (yield* DiskReadings).marks).map((mark) => [mark.title, mark.bytes])
        expect(marks).toEqual([["Vampire Diaries S06", 24_490_000_000]])
      })
    ))

  it.effect("a movie version deleted can't be told from Radarr anymore: the space back Upcoming last showed", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        // What the real home's Radarr listed once Reclaimerr deleted Chainsaw Man's only version:
        // the movie is still there, without a file to match the version to.
        const home = yield* makeFakeHome({
          services: ["radarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome({
            "radarr GET /api/v3/movie": {
              json: [{
                id: 192,
                title: "Chainsaw Man – Le Film : L'arc de Reze",
                year: 2025,
                tmdbId: 1218925,
                hasFile: false
              }]
            },
            "radarr GET /api/v3/history/since": { json: [] },
            "radarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
            "qbittorrent GET /api/v2/torrents/info": { json: [] },
            "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json"
          })
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        // Upcoming showed it the day before, while the version was Radarr's file.
        yield* (yield* ShownSpaceBack).remember(new Map([["deletion-8", 5_451_136_556]]))
        const unmonitoredWatch = fileEventsWatchId("candidate.unmonitored")
        yield* home.snapshot(unmonitoredWatch, {
          items: [{
            id: "c8",
            type: "candidate.unmonitored",
            occurred_at: "2026-11-25T10:00:06Z",
            candidate_id: null,
            actor: { type: "system", id: null },
            payload: {
              action: "unmonitored",
              media_type: "movie",
              title: "Chainsaw Man – Le Film : L'arc de Reze",
              tmdb_id: 1218925,
              candidate_id: 8
            }
          }]
        })
        expect(pushed(apple)).toEqual([[
          "Chainsaw Man – Le Film : L'arc de Reze is gone",
          "Deleted by Reclaimerr · 5 GB back",
          "gone.plannedDeletion"
        ]])
      })
    ))

  it.effect("the stack read when the deletion is carried out wins over what Upcoming showed before", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({
          services: ["sonarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome(vampireHome())
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        // Upcoming showed less while a torrent still held part of it: the torrent has gone since.
        yield* (yield* ShownSpaceBack).remember(new Map([["deletion-7", 1_000_000_000]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, vampireDeleted)
        expect(pushed(apple)).toEqual([
          ["Vampire Diaries S06 is gone", "Deleted by Reclaimerr · 24 GB back", "gone.plannedDeletion"]
        ])
      })
    ))

  it.effect("a candidate never read: its name from the event, no space back", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({
          services: ["sonarr", "qbittorrent", "reclaimerr"],
          answer: recordedHome(vampireHome())
        })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion"])
        yield* (yield* Hub).sync
        yield* home.snapshot(deletedWatch, vampireDeleted)
        expect(pushed(apple)).toEqual([
          ["The Vampire Diaries S06 is gone", "Deleted by Reclaimerr", "gone.plannedDeletion"]
        ])
      })
    ))
})

describe("gone: what Cleanuparr removed or cleaned", () => {
  it.effect("a stuck removal and a seed cleanup, each to the iPhones that turned its kind on", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(Date.parse("2026-11-19T12:00:00Z"))
        const home = yield* makeFakeHome({ services: ["cleanuparr"] })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["stuckRemoval", "seedCleanup"])
        yield* paired("Julie", "note-julie", ["plannedDeletion"])
        expect(home.watch(cleanedWatchId)?.path).toBe(cleanedRead.path)

        yield* home.snapshot(removalsWatchId, fixture("cleanuparr/events-removed.json"))
        expect(pushed(apple)).toEqual([
          [
            "Old Movie (1999) is gone",
            "Cleanuparr took it out of the queue: stalled",
            "gone.stuckRemoval"
          ],
          [
            "Some Show · S03E04 is gone",
            "Cleanuparr took it out of the queue: its import kept failing",
            "gone.stuckRemoval"
          ]
        ])

        yield* home.snapshot(cleanedWatchId, fixture("cleanuparr/events-cleaned.json"))
        expect(pushed(apple).slice(2)).toEqual([[
          "Fool Night · Season 1 is gone",
          "Cleanuparr took it out of the download client after seeding",
          "gone.seedCleanup"
        ]])
        expect(apple.hits.every((hit) => hit.path.endsWith("note-mathieu"))).toBe(true)
        expect(yield* journalLines("cleanuparr.cleaned")).toEqual([
          "Cleanuparr took Fool.Night.S01.1080p.WEB-DL-GRP out of the download client after seeding (ratio 2.1, 14 days)"
        ])
      })
    ))
})

/**
 * Cleanuparr's events of the season a home deleted: its torrents found unlinked and cleaned in the
 * same run, an episode grabbed twice (a cross-seed), newest first as Cleanuparr lists them.
 */
const unlinkedCleaned = (category: string | null = "cleanuparr-unlinked") => ({
  items: [
    ["0195f200-0003-7000-8000-000000000003", "VisionQuest.S01E02.MULTi.1080p.WEB.H264-SUPPLY", "ccc", ".950"],
    ["0195f200-0002-7000-8000-000000000002", "VisionQuest.S01E01.MULTi.1080p.WEB.H264-SUPPLY", "bbb", ".900"],
    ["0195f200-0001-7000-8000-000000000001", "VisionQuest.S01E01.MULTi.1080p.WEB.H264-SUPPLY", "aaa", ".890"]
  ].map(([id, itemTitle, itemHash, fraction]) => ({
    id,
    timestamp: `2026-12-16T09:00:24${fraction}0000+00:00`,
    eventType: "DownloadCleaned",
    isDryRun: false,
    itemTitle,
    itemHash,
    cleanReason: "MaxSeedTimeReached",
    cleanedCategory: category,
    seedRatio: 0.4,
    seedingTimeHours: 800
  }))
})

describe("gone: the space a seed cleanup gave back", () => {
  const at = Date.parse("2026-12-16T09:05:00Z")
  const cleanerRules = { "cleanuparr GET /api/configuration/download_cleaner": "cleanuparr/download-cleaner.json" }
  /** The torrents as Upcoming listed them before: E01 twice (2.4 GB), E02 (2 GB), another title still seeding. */
  const listed = [
    { hash: "aaa", size: 2_354_392_886 },
    { hash: "bbb", size: 2_354_392_886 },
    { hash: "ccc", size: 2_022_052_492 },
    { hash: "ddd", size: 9_000_000_000 }
  ]
  const cleanedHome = (recorded: Readonly<Record<string, Recording>>) =>
    Effect.gen(function*() {
      yield* TestClock.setTime(at)
      const home = yield* makeFakeHome({ services: ["cleanuparr", "qbittorrent"], answer: recordedHome(recorded) })
      yield* home.connect
      yield* paired("Mathieu", "note-mathieu", ["seedCleanup"])
      return home
    })
  const marks = Effect.map(
    Effect.flatMap(Effect.service(DiskReadings), (readings) => readings.marks),
    (all) => all.map((mark) => [mark.title, mark.detail, mark.bytes, mark.holds]).reverse()
  )

  it.effect("torrents Cleanuparr found unlinked: their files' size, once for an episode's cross-seeds", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        yield* (yield* ShownSpaceBack).rememberSeeds(listed, new Map())
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned())
        const after = "Cleanuparr took it out of the download client after seeding"
        expect(pushed(apple)).toEqual([
          ["VisionQuest · S01E01 is gone", `${after} · 2 GB back`, "gone.seedCleanup"],
          ["VisionQuest · S01E01 is gone", after, "gone.seedCleanup"],
          ["VisionQuest · S01E02 is gone", `${after} · 2 GB back`, "gone.seedCleanup"]
        ])
        expect(yield* marks).toEqual([
          ["VisionQuest · S01E01", "Seed cleanup", 2_354_392_886, "shows"],
          ["VisionQuest · S01E01", "Seed cleanup", undefined, "shows"],
          ["VisionQuest · S01E02", "Seed cleanup", 2_022_052_492, "shows"]
        ])
        expect((yield* journalLines("cleanuparr.cleaned"))[0]).toEqual(
          "Cleanuparr took VisionQuest.S01E01.MULTi.1080p.WEB.H264-SUPPLY out of the download client after seeding (ratio 0.4, 33 days) · 2 GB back"
        )
      })
    ))

  it.effect("cleaned in a category the library may still hold: no space back, unless Upcoming was sure of it", () =>
    withApple(() =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        yield* (yield* ShownSpaceBack).rememberSeeds(listed, new Map([["ccc", 2_022_052_492]]))
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned("tv-sonarr"))
        expect((yield* marks).map((mark) => mark[2])).toEqual([undefined, undefined, 2_022_052_492])
      })
    ))

  it.effect("torrents Upcoming never listed, or a category Cleanuparr doesn't say: no space back", () =>
    withApple(() =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned())
        expect((yield* marks).map((mark) => mark[2])).toEqual([undefined, undefined, undefined])
      })
    ))

  it.effect("Cleanuparr not answering its rules: nothing is sure, the cleanups are still gone", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        const home = yield* cleanedHome({})
        yield* (yield* ShownSpaceBack).rememberSeeds(listed, new Map())
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned())
        expect(pushed(apple)).toHaveLength(3)
        expect((yield* marks).map((mark) => mark[2])).toEqual([undefined, undefined, undefined])
      })
    ))

  it.effect("the disk showed which torrents share files: a cross-seed of another size is the same episode, once", () =>
    withApple(() =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        // E01's cross-seed weighs a few bytes less under its tracker's name; another title weighs what E02 does.
        const torrents = [
          { hash: "aaa", size: 2_354_392_886 },
          { hash: "bbb", size: 2_354_390_000 },
          { hash: "ccc", size: 2_022_052_492 },
          { hash: "eee", size: 2_022_052_492 }
        ]
        yield* (yield* ShownSpaceBack).rememberSeeds(torrents, new Map(), [
          { hashes: ["aaa", "bbb"], elsewhere: true },
          { hashes: ["ccc"], elsewhere: true },
          { hashes: ["eee"], elsewhere: true }
        ])
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned())
        expect((yield* marks).map((mark) => mark[2])).toEqual([2_354_392_886, undefined, 2_022_052_492])
      })
    ))

  it.effect("files the disk showed the torrents' alone come back, cleaned in the library's category too", () =>
    withApple(() =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        yield* (yield* ShownSpaceBack).rememberSeeds(listed, new Map(), [
          { hashes: ["aaa", "bbb"], elsewhere: false },
          { hashes: ["ccc"], elsewhere: true }
        ])
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned("tv-sonarr"))
        expect((yield* marks).map((mark) => mark[2])).toEqual([2_354_392_886, undefined, undefined])
      })
    ))

  it.effect("a cross-seed still in its client holds the files: no space back for the one cleaned", () =>
    withApple(() =>
      Effect.gen(function*() {
        const home = yield* cleanedHome(cleanerRules)
        yield* (yield* ShownSpaceBack).rememberSeeds([...listed, { hash: "eee", size: 2_022_052_492 }], new Map())
        yield* home.snapshot(cleanedWatchId, unlinkedCleaned())
        expect((yield* marks).map((mark) => mark[2])).toEqual([2_354_392_886, undefined, undefined])
      })
    ))

  describe("with two qBittorrents", () => {
    const cleaner = fixture("cleanuparr/download-cleaner.json") as { clients: Array<{ downloadClientId: string }> }
    const [home1] = cleaner.clients
    const both = {
      "cleanuparr GET /api/configuration/download_cleaner": {
        json: { ...cleaner, clients: [home1, { ...home1, downloadClientId: "second" }] }
      },
      "cleanuparr GET /api/configuration/download_client": {
        json: {
          clients: [
            { id: home1!.downloadClientId, host: "http://qbittorrent:8080" },
            { id: "second", host: "https://seedbox.example/qbt" }
          ]
        }
      }
    }
    const homeWith = (filesOnAnotherServer: boolean, recorded: Readonly<Record<string, Recording>> = both) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(at)
        const home = yield* makeFakeHome({
          services: ["cleanuparr", "qbittorrent", "qbittorrent-2"],
          instances: {
            qbittorrent: { address: "qbittorrent:8080" },
            "qbittorrent-2": { address: "seedbox.example:443/qbt", filesOnAnotherServer }
          },
          answer: recordedHome(recorded)
        })
        yield* home.connect
        return home
      })
    /** E02 cleaned out of these clients, by Cleanuparr's ids. */
    const cleanedOutOf = (...clients: ReadonlyArray<string | null>) => ({
      items: clients.map((downloadClientId, index) => ({
        ...unlinkedCleaned().items[0]!,
        id: `0195f200-0009-7000-8000-00000000000${index}`,
        timestamp: `2026-12-16T09:00:2${index}.0000000+00:00`,
        downloadClientId
      }))
    })
    const e02 = { hash: "ccc", size: 2_022_052_492 }
    /** What E02 gave back, cleaned out of these clients (Cleanuparr's ids), Upcoming sure of it before. */
    const backFrom = (home: ReturnType<typeof homeWith>, clients: ReadonlyArray<string | null>, listed = [e02]) =>
      Effect.gen(function*() {
        const { snapshot } = yield* home
        yield* (yield* ShownSpaceBack).rememberSeeds(listed, new Map([["ccc", e02.size]]))
        yield* snapshot(cleanedWatchId, cleanedOutOf(...clients))
        const backs = (yield* marks).map((mark) => mark[2])
        expect(backs).toHaveLength(clients.length)
        return backs.filter((bytes) => bytes !== undefined)
      })
    const first = home1!.downloadClientId

    it.effect("cleaned out of the seedbox, whose files are on another server: no space back here", () =>
      withApple(() => Effect.map(backFrom(homeWith(true), ["second"]), (back) => expect(back).toEqual([]))))

    it.effect("cleaned out of the one at home: its space", () =>
      withApple(() => Effect.map(backFrom(homeWith(true), [first]), (back) => expect(back).toEqual([e02.size]))))

    it.effect("a seedbox, and Cleanuparr not saying which client: nothing is sure", () =>
      withApple(() => Effect.map(backFrom(homeWith(true), [null]), (back) => expect(back).toEqual([]))))

    it.effect("a seedbox, and Cleanuparr not answering its rules: nothing is sure", () =>
      withApple(() => Effect.map(backFrom(homeWith(true, {}), [first]), (back) => expect(back).toEqual([]))))

    it.effect("both at home with the same torrent: nothing while one keeps it", () =>
      withApple(() =>
        Effect.map(backFrom(homeWith(false), ["second"], [e02, e02]), (back) => expect(back).toEqual([]))
      ))

    it.effect("both at home with the same torrent, cleaned out of both: its space, once", () =>
      withApple(() =>
        Effect.map(backFrom(homeWith(false), ["second", first], [e02, e02]), (back) => expect(back).toEqual([e02.size]))
      ))
  })
})

/**
 * A movie watched, once the stack did what Upcoming showed: Reclaimerr deletes it from the library,
 * the download cleaner takes its torrent later. Its room is on the mark of the copy that went last.
 */
describe("gone: a watched movie, from the library to its last copy", () => {
  const deletedWatch = fileEventsWatchId("candidate.deleted")
  const runner = "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00"
  const release = "Runner.2026.MULTi.1080p.WEB.H264-QUAI"
  const size = 7_268_360_548
  const seeding = {
    hash: runner,
    name: release,
    category: "radarr",
    progress: 1,
    ratio: 0.6,
    seeding_time: 30 * 86400,
    state: "stalledUP",
    size,
    added_on: now / 1000 - 30 * 86400
  }
  const watchedHome = (torrents: ReadonlyArray<typeof seeding>) =>
    recordedHome({
      "radarr GET /api/v3/movie": {
        json: [{ id: 55, title: "Runner", year: 2026, tmdbId: 1377237, hasFile: false, sizeOnDisk: 0 }]
      },
      "radarr GET /api/v3/history/since": {
        json: [{
          movieId: 55,
          sourceTitle: release,
          downloadId: runner.toUpperCase(),
          eventType: "grabbed",
          date: "2026-10-25T20:00:00Z"
        }, {
          movieId: 55,
          sourceTitle: release,
          downloadId: runner.toUpperCase(),
          eventType: "downloadFolderImported",
          date: "2026-10-25T21:00:00Z",
          data: { fileId: "900", droppedPath: `/downloads/complete/radarr/${release}.mkv` }
        }]
      },
      "radarr GET /api/v3/config/mediamanagement": "radarr/mediamanagement.json",
      "qbittorrent GET /api/v2/torrents/info": { json: torrents },
      "reclaimerr GET /api/v1/candidates": "real/reclaimerr/candidates.json",
      "cleanuparr GET /api/configuration/download_cleaner": "cleanuparr/download-cleaner.json"
    })
  /** Reclaimerr's event of the deletion of the real home's Runner (candidate 9). */
  const runnerDeleted = {
    items: [{
      id: "r1",
      type: "candidate.deleted",
      occurred_at: "2026-11-25T10:00:07Z",
      candidate_id: null,
      actor: { type: "system", id: null },
      payload: { action: "deleted", media_type: "movie", title: "Runner", tmdb_id: 1377237, candidate_id: 9 }
    }]
  }
  /** The download cleaner's event, the torrent found with no hardlink left and taken with its file. */
  const runnerCleaned = {
    items: [{
      id: "0195f200-0009-7000-8000-000000000009",
      timestamp: "2026-11-25T10:30:00.0000000+00:00",
      eventType: "DownloadCleaned",
      isDryRun: false,
      itemTitle: release,
      itemHash: runner,
      cleanReason: "MaxSeedTimeReached",
      cleanedCategory: "cleanuparr-unlinked",
      seedRatio: 1.2,
      seedingTimeHours: 8760
    }]
  }
  const services = ["radarr", "qbittorrent", "reclaimerr", "cleanuparr"] as const
  const marks = Effect.map(
    Effect.flatMap(Effect.service(DiskReadings), (readings) => readings.marks),
    (all) =>
      all.map((mark) => [mark.service, mark.detail, mark.bytes]).sort((left, right) =>
        `${right[0]}`.localeCompare(`${left[0]}`)
      )
  )

  it.effect("deleted while its torrent seeds: Reclaimerr's mark says a torrent is left, the seed cleanup's the space", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([seeding]) })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion", "seedCleanup"])
        yield* (yield* Hub).sync
        // Upcoming's last look, the movie still in the library: its torrent holds the file past the deletion.
        // (A movie version deleted can't be told from Radarr anymore: what was last shown says it.)
        yield* (yield* ShownSpaceBack).remember(new Map(), new Map([["deletion-9", [runner]]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, runnerDeleted)
        expect(yield* marks).toEqual([["reclaimerr", "Deleted · 1 torrent left", undefined]])
        // Upcoming's next look: the torrent, its file the torrent's alone now.
        yield* (yield* ShownSpaceBack).rememberSeeds([seeding], new Map(), [{ hashes: [runner], elsewhere: false }])
        yield* TestClock.setTime(Date.parse("2026-11-25T10:31:00Z"))
        yield* home.snapshot(cleanedWatchId, runnerCleaned)
        expect(yield* marks).toEqual([
          ["reclaimerr", "Deleted · 1 torrent left", undefined],
          ["cleanuparr", "Seed cleanup", size]
        ])
        expect(pushed(apple)).toEqual([
          ["Runner is gone", "Deleted by Reclaimerr · 1 torrent still seeds its files", "gone.plannedDeletion"],
          [
            "Runner (2026) is gone",
            "Cleanuparr took it out of the download client after seeding · 7 GB back",
            "gone.seedCleanup"
          ]
        ])
        expect(yield* journalLines("reclaimerr.deleted")).toEqual([
          "Reclaimerr deleted Runner · 1 torrent still seeds its files"
        ])
      })
    ))

  it.effect("its torrent removed by hand before: no seed cleanup comes, Reclaimerr's mark has the space", () =>
    withApple((apple) =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([]) })
        yield* home.connect
        yield* paired("Mathieu", "note-mathieu", ["plannedDeletion", "seedCleanup"])
        yield* (yield* Hub).sync
        // Upcoming's last look, the torrent already gone: the deletion alone gives the space back.
        yield* (yield* ShownSpaceBack).remember(new Map([["deletion-9", size]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, runnerDeleted)
        expect(yield* marks).toEqual([["reclaimerr", "Deleted", size]])
        expect(pushed(apple)).toEqual([["Runner is gone", "Deleted by Reclaimerr · 7 GB back", "gone.plannedDeletion"]])
      })
    ))

  it.effect("its torrent removed by hand since Upcoming's last look: no torrent is said left, nothing guessed", () =>
    withApple(() =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([]) })
        yield* home.connect
        yield* (yield* ShownSpaceBack).remember(new Map(), new Map([["deletion-9", [runner]]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, runnerDeleted)
        expect(yield* marks).toEqual([["reclaimerr", "Deleted", undefined]])
      })
    ))

  it.effect("the download client not answering when it is deleted: no torrent is said left", () =>
    withApple(() =>
      Effect.gen(function*() {
        yield* TestClock.setTime(now)
        const silent = watchedHome([seeding])
        const home = yield* makeFakeHome({
          services: [...services],
          answer: (call) => call.service === "qbittorrent" ? { status: 500 } : silent(call)
        })
        yield* home.connect
        yield* (yield* ShownSpaceBack).remember(new Map(), new Map([["deletion-9", [runner]]]))
        yield* home.snapshot(deletionsWatchId, fixture("real/reclaimerr/candidates.json"))
        yield* home.snapshot(deletedWatch, runnerDeleted)
        expect(yield* marks).toEqual([["reclaimerr", "Deleted", undefined]])
      })
    ))

  it.effect("a seed cleanup while the library still holds the file: its mark says a copy is left, no space", () =>
    withApple(() =>
      Effect.gen(function*() {
        yield* TestClock.setTime(Date.parse("2026-11-25T10:31:00Z"))
        const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([seeding]) })
        yield* home.connect
        yield* (yield* ShownSpaceBack).rememberSeeds([seeding], new Map(), [{ hashes: [runner], elsewhere: true }])
        yield* home.snapshot(cleanedWatchId, {
          items: runnerCleaned.items.map((event) => ({ ...event, cleanedCategory: "radarr" }))
        })
        expect(yield* marks).toEqual([["cleanuparr", "Seed cleanup · a copy left", undefined]])
      })
    ))

  it.effect("a seed cleanup while a cross-seed still seeds the file: its mark says a torrent is left", () =>
    withApple(() =>
      Effect.gen(function*() {
        yield* TestClock.setTime(Date.parse("2026-11-25T10:31:00Z"))
        const home = yield* makeFakeHome({ services: [...services], answer: watchedHome([seeding]) })
        yield* home.connect
        const crossSeed = { hash: "bbb", size: size - 1000 }
        yield* (yield* ShownSpaceBack).rememberSeeds([seeding, crossSeed], new Map(), [
          { hashes: [runner, "bbb"], elsewhere: false }
        ])
        yield* home.snapshot(cleanedWatchId, runnerCleaned)
        expect(yield* marks).toEqual([["cleanuparr", "Seed cleanup · 1 torrent left", undefined]])
      })
    ))
})
