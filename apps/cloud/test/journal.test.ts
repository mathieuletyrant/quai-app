import { describe, expect, it } from "@effect/vitest"
import {
  CurrentDevice,
  DeviceAuth,
  type DeviceId,
  inLanguage,
  inLanguageDeep,
  InvalidAction,
  type JournalEntry,
  journalId,
  metadataBesideText,
  QuaiApi,
  said
} from "@quai/api"
import { Devices } from "@quai/domain/home/Devices.ts"
import { HomeReads } from "@quai/domain/home/HomeReads.ts"
import { torrentsWatchId as watchIdOf } from "@quai/domain/integrations/downloadClients.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"

const torrentsWatchId = watchIdOf("qbittorrent")
import { decodeRadarrWebhook, radarrEvents } from "@quai/domain/integrations/radarr.ts"
import { decodeSonarrWebhook, sonarrEvents } from "@quai/domain/integrations/sonarr.ts"
import { eventNote } from "@quai/domain/journal/describe.ts"
import { Journal, Timing } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Effect, Exit, Layer, Redacted, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { generateKeyPairSync } from "node:crypto"
import { makeApns } from "../src/push/ApnsClient.ts"
import { cloud, cloudLive, makeFakeHome, recordedHome, testLink } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import { fakeApns } from "./push/fakeApns.ts"
import { TestApp } from "./testApp.ts"

const keyPem = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
  .export({ type: "pkcs8", format: "pem" }).toString()

/** The Journal alone, on the real home link. */
const journalOnly = Journal.layer.pipe(Layer.provideMerge(testLink))

/** The Cloud with no integration and no APNs key: its Hub hands the journal what Quai Home notes. */
const quietCloud = cloud(Layer.succeed(Integrations, [])).pipe(Layer.provide(Layer.effect(Apns, makeApns(null))))

const texts = (entries: ReadonlyArray<JournalEntry>) =>
  entries.map((entry) => `${entry.level} ${entry.source} ${entry.text}`)

describe("Cloud journal", () => {
  it.effect("hands Quai Home its lines in one batch, 1.5 s after the first", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const journal = yield* Journal
      yield* journal.log({ level: "info", source: "radarr", kind: "a", text: "one" })
      yield* TestClock.adjust(500)
      yield* journal.log({ level: "warn", source: "sonarr", kind: "b", text: "two" })
      const appends = () => home.received.filter((message) => message._tag === "JournalAppend")
      expect(appends()).toHaveLength(0)
      yield* TestClock.adjust(Timing.batchMs - 500)
      expect(appends()).toHaveLength(1)
      expect(texts(home.journal)).toEqual(["info radarr one", "warn sonarr two"])
      // Ids sort as the lines were written.
      expect(home.journal[0]!.id < home.journal[1]!.id).toBe(true)
    }).pipe(Effect.provide(journalOnly)))

  it.effect("keeps what's logged while Quai Home is offline, and hands it over once it's back", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      const journal = yield* Journal
      yield* journal.log({ level: "warn", source: "home", kind: "home.offline", text: "offline" })
      yield* TestClock.adjust(Timing.batchMs)
      expect(home.journal).toHaveLength(0)
      yield* home.connect
      yield* journal.log({ level: "info", source: "home", kind: "home.linked", text: "back" })
      yield* TestClock.adjust(Timing.batchMs)
      expect(texts(home.journal)).toEqual(["warn home offline", "info home back"])
    }).pipe(Effect.provide(journalOnly)))

  it.effect("reads the history from Quai Home, so a restarted Cloud has it all; a page is filtered there", () =>
    Effect.gen(function*() {
      const kept: Array<JournalEntry> = []
      // The first Cloud: logs, hands over, stops.
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome()
        yield* home.connect
        const journal = yield* Journal
        yield* journal.log({
          level: "info",
          source: "radarr",
          kind: "media.grabbed",
          text: "Radarr grabbed a release of Dune",
          subject: "movie:tmdb:1",
          title: "Dune"
        })
        yield* journal.log({
          level: "error",
          source: "radarr",
          kind: "service.down",
          text: "Radarr hasn't answered for 5 minutes"
        })
        yield* TestClock.adjust(Timing.batchMs)
        kept.push(...home.journal)
      }).pipe(Effect.scoped, Effect.provide(journalOnly))

      // A new Cloud: nothing in memory, all of it at home.
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome()
        home.journal.push(...kept)
        yield* home.connect
        const journal = yield* Journal
        expect((yield* journal.since(undefined)).entries).toEqual([])
        const page = yield* journal.history({ limit: 10 })
        expect(page.kept).toBe("home")
        expect(texts(page.entries)).toEqual([
          "error radarr Radarr hasn't answered for 5 minutes",
          "info radarr Radarr grabbed a release of Dune"
        ])
        expect(texts((yield* journal.history({ limit: 10, subject: "movie:tmdb:1" })).entries)).toEqual([
          "info radarr Radarr grabbed a release of Dune"
        ])
        // What waits goes first: a read sees a line logged just before.
        yield* journal.log({ level: "info", source: "cloud", kind: "x", text: "just now" })
        expect((yield* journal.history({ limit: 1 })).entries.map((entry) => entry.text)).toEqual(["just now"])
      }).pipe(Effect.scoped, Effect.provide(journalOnly))
    }))

  it.effect("the live tail: what came after a cursor, Quai Home's own lines too; a cursor from another run starts over", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const journal = yield* Journal
      yield* journal.log({ level: "info", source: "cloud", kind: "a", text: "one" })
      const first = yield* journal.since(undefined)
      expect(first.entries.map((entry) => entry.text)).toEqual([
        "Quai Home linked (Radarr, Sonarr, qBittorrent, Jellyfin)",
        "one"
      ])
      yield* home.note({
        id: journalId(5, "h", 0),
        at: 5,
        level: "warn",
        source: "radarr",
        kind: "call.refused",
        text: "refused"
      })
      yield* journal.log({ level: "info", source: "cloud", kind: "b", text: "two" })
      const next = yield* journal.since(first.cursor)
      expect(next.entries.map((entry) => entry.text)).toEqual(["refused", "two"])
      expect((yield* journal.since(next.cursor)).entries).toEqual([])
      expect((yield* journal.since("0000.3")).entries).toHaveLength(4)
      // Quai Home's own line is already at home: not handed back.
      yield* TestClock.adjust(Timing.batchMs)
      expect(texts(home.journal)).toEqual([
        "warn radarr refused",
        "info home Quai Home linked (Radarr, Sonarr, qBittorrent, Jellyfin)",
        "info cloud one",
        "info cloud two"
      ])
      // The memory holds the last 200.
      for (let index = 0; index < Timing.tail + 5; index++) {
        yield* journal.log({ level: "info", source: "cloud", kind: "n", text: `n${index}` })
      }
      expect((yield* journal.since(undefined)).entries).toHaveLength(Timing.tail)
    }).pipe(Effect.provide(quietCloud)))

  it.effect("an action is logged with how it went, and the iPhone that pressed it", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const journal = yield* Journal
      const note = {
        level: "info",
        source: "seerr",
        kind: "request.approve",
        text: "Approved Julie's request for Dune",
        headline: "Dune",
        subline: "Request approved"
      } as const
      yield* journal.outcome(note, Effect.void).pipe(
        Effect.provideService(CurrentDevice, { id: "d1" as DeviceId, name: "Julie's iPhone", signs: true })
      )
      yield* Effect.flip(journal.outcome(note, Effect.fail(new InvalidAction({ message: "Seerr: HTTP 500" }))))
      const lines = (yield* journal.since(undefined)).entries
      expect(lines.map((entry) => [entry.level, entry.kind, entry.text, entry.deviceName])).toEqual([
        ["info", "request.approve", "Approved Julie's request for Dune", "Julie's iPhone"],
        ["warn", "request.approve.failed", "Approved Julie's request for Dune: failed, Seerr: HTTP 500", undefined]
      ])
      expect(lines.map((entry) => [entry.headline, entry.subline])).toEqual([
        ["Dune", "Request approved"],
        ["Dune", "Request approved: failed"]
      ])
      expect(lines.map((entry) => entry.metadata)).toEqual([undefined, [{ label: "Reason", value: "Seerr: HTTP 500" }]])
      // In French: the failure and its reason's label, around the line and the service's words as they came.
      expect(inLanguageDeep(lines[1]!, "fr")).toMatchObject({
        text: "Approved Julie's request for Dune\u00a0: échec, Seerr: HTTP 500",
        subline: "Request approved\u00a0: échec",
        metadata: [{ label: "Raison", value: "Seerr: HTTP 500" }]
      })
    }).pipe(Effect.provide(journalOnly)))

  it.effect("a failure with no words of its own is said in each language: what is gone, or just failed", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      yield* home.connect
      const journal = yield* Journal
      const note = { level: "info", source: "seerr", kind: "request.approve", text: "Approved" } as const
      yield* Effect.flip(journal.outcome(note, Effect.fail({ _tag: "NotFound" })))
      yield* Effect.flip(journal.outcome(note, Effect.fail({})))
      const lines = (yield* journal.since(undefined)).entries
      expect(lines.map((entry) => entry.text)).toEqual([
        "Approved: failed, it's no longer there",
        "Approved: failed, failed"
      ])
      expect(lines.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Approved\u00a0: échec, cela n'existe plus",
        "Approved\u00a0: échec, échec"
      ])
      // No subline to say failed after: none is made up.
      expect(lines.map((entry) => entry.subline)).toEqual([undefined, undefined])
    }).pipe(Effect.provide(journalOnly)))

  it.effect("a service that stops answering the reads is logged once, and once when it's back; a 404 isn't", () =>
    Effect.gen(function*() {
      let up = false
      const home = yield* makeFakeHome({
        services: ["radarr"],
        answer: recordedHome({ "radarr GET /api/v3/queue": () => up ? { json: [] } : { failed: "unreachable" } })
      })
      yield* home.connect
      const reads = yield* HomeReads
      const journal = yield* Journal
      const queue = {
        service: "radarr" as const,
        path: "/api/v3/queue?apikey=never",
        schema: Schema.Array(Schema.Unknown)
      }
      yield* reads.read(queue)
      yield* reads.read(queue)
      yield* reads.read({ ...queue, path: "/api/v3/movie" })
      up = true
      yield* reads.read(queue)
      expect(texts((yield* journal.since(undefined)).entries)).toEqual([
        "warn radarr Radarr didn't answer Quai: unreachable (/api/v3/queue)",
        "info radarr Radarr answers Quai again"
      ])
      expect((yield* journal.since(undefined)).entries.map((entry) => inLanguage(entry.text, "fr"))).toEqual([
        "Radarr n'a pas répondu à Quai\u00a0: unreachable (/api/v3/queue)",
        "Radarr répond de nouveau à Quai"
      ])
    }).pipe(Effect.provide(HomeReads.layer.pipe(Layer.provideMerge(journalOnly)))))
})

describe("what the Cloud logs", () => {
  it.effect("Quai Home linked and gone, a webhook and what it meant, an activity's steps and its pushes, Apple's refusal", () =>
    Effect.gen(function*() {
      const apnsServer = yield* fakeApns
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "com.mathieuletyrant.quai" },
        { development: apnsServer.url, production: apnsServer.url }
      )
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome({ services: ["radarr", "qbittorrent", "jellyfin"] })
        yield* home.connect
        const devices = yield* Devices
        const journal = yield* Journal
        for (const [name, token] of [["Mathieu's iPhone", "pts"], ["Julie's iPhone", "dead-julie"]] as const) {
          const { code } = yield* devices.createPairingCode
          yield* devices.pair({ code, name, apnsEnvironment: "development", pushToStartToken: token })
        }

        yield* home.webhook("radarr", { nope: true })
        yield* home.webhook("radarr", fixture("radarr/movie-added.json"))
        yield* TestClock.adjust("3 minutes")
        yield* home.webhook("radarr", fixture("radarr/grab.json"))
        // The same grab again (a retried webhook) says nothing new.
        yield* home.webhook("radarr", fixture("radarr/grab.json"))
        yield* TestClock.adjust("15 seconds")
        // A progress changes numbers only: no line.
        yield* home.snapshot(torrentsWatchId, (fixture("qbittorrent/torrents-info.json") as Array<object>).slice(0, 1))
        // The lines wait for their batch.
        yield* TestClock.adjust("2 seconds")

        const lines = (yield* journal.since(undefined)).entries
        // Each iPhone's flow is its own activity, journaled on its own line: Julie's, its token
        // dropped, reaches no iPhone. The two iPhones' lines of a step come in either order.
        const text = texts(lines)
        expect([...text.slice(0, 3), ...text.slice(3, 6).sort(), text[6], ...text.slice(7, 9).sort(), ...text.slice(9)])
          .toEqual([
            "info home Quai Home linked (Radarr, qBittorrent, Jellyfin)",
            "warn radarr Radarr sent a webhook Quai can't read",
            "info radarr Dune: Part Two added to Radarr",
            "info cloud Download: Dune: Part Two started, “Searching” · no iPhone to push to",
            "info cloud Download: Dune: Part Two started, “Searching” · pushed to 1 iPhone",
            "warn apple Apple refused the push to Julie's iPhone: Unregistered (its token is gone: dropped)",
            "info radarr Radarr grabbed a release of Dune: Part Two",
            "info cloud Download: Dune: Part Two is now “Downloading” · no iPhone to push to",
            "info cloud Download: Dune: Part Two is now “Downloading” · pushed to 1 iPhone"
          ])
        const added = lines[2]!
        expect(added).toMatchObject({ kind: "media.added", subject: "movie:tmdb:693134", title: "Dune: Part Two" })
        expect(lines.find((line) => line.kind === "push.refused")).toMatchObject({
          deviceName: "Julie's iPhone",
          flowId: "download"
        })
        // Never a token.
        expect(JSON.stringify(lines)).not.toMatch(/dead-julie|"pts"/)

        // Every line reached Quai Home.
        expect(home.journal.map((entry) => entry.text)).toEqual(lines.map((entry) => entry.text))
      }).pipe(Effect.provide(cloudLive.pipe(Layer.provide(Layer.succeed(Apns, apns)))))
    }))
})

describe("journal routes", () => {
  it.effect("history pages with filters from Quai Home, the live tail after a cursor; both answer while Quai Home is offline", () =>
    Effect.gen(function*() {
      const client = (yield* HttpApiTest.groups(QuaiApi, ["consoleJournal"])).consoleJournal
      const journal = yield* Journal

      // Offline: the memory answers, nothing is a 503.
      yield* journal.log({ level: "warn", source: "home", kind: "home.offline", text: "offline" })
      expect(yield* client.history({ query: {} })).toMatchObject({ kept: "memory", more: false })

      const home = yield* makeFakeHome()
      home.journal.push(
        {
          id: journalId(20_001, "c", 0),
          at: 20_001,
          level: "info",
          source: "radarr",
          kind: "media.grabbed",
          text: "Radarr grabbed a release of Dune",
          subject: "movie:tmdb:1",
          title: "Dune",
          metadata: [{ label: "Indexer", value: "C411 (Prowlarr)" }]
        },
        {
          id: journalId(20_002, "h", 0),
          at: 20_002,
          level: "warn",
          source: "sonarr",
          kind: "call.refused",
          text: "refused"
        },
        {
          id: journalId(20_003, "c", 1),
          at: 20_003,
          level: "error",
          source: "apple",
          kind: "push.refused",
          text: "Apple refused the push"
        }
      )
      yield* home.connect

      const all = yield* client.history({ query: { limit: 2 } })
      expect(all.kept).toBe("home")
      expect(all.more).toBe(true)
      const older = yield* client.history({ query: { limit: 2, before: all.entries.at(-1)!.id } })
      // Then Radarr's, and the Cloud's own lines from before (at 0, handed over when Quai Home linked).
      expect(older.entries.map((entry) => entry.source)).toEqual(["radarr", "home"])
      expect(
        (yield* client.history({ query: { source: "radarr,apple,nope", level: "error" } })).entries.map((entry) =>
          entry.source
        )
      ).toEqual(["apple"])
      expect((yield* client.history({ query: { subject: "movie:tmdb:1" } })).entries.map((entry) => entry.title))
        .toEqual(["Dune"])
      expect((yield* client.history({ query: { search: "REFUSED" } })).entries).toHaveLength(2)
      // A search finds a line by its metadata too, and the entry keeps it.
      expect((yield* client.history({ query: { search: "c411" } })).entries).toMatchObject([
        { title: "Dune", metadata: [{ label: "Indexer", value: "C411 (Prowlarr)" }] }
      ])

      const tail = yield* client.since({ query: {} })
      expect(tail.entries.map((entry) => entry.text)).toEqual([
        "offline",
        "Quai Home linked (Radarr, Sonarr, qBittorrent, Jellyfin)"
      ])
      yield* journal.log({ level: "info", source: "cloud", kind: "x", text: "next" })
      expect((yield* client.since({ query: { cursor: tail.cursor } })).entries.map((entry) => entry.text)).toEqual([
        "next"
      ])
    }).pipe(Effect.provide(TestApp)))
})

describe("what an event means", () => {
  it("one plain line per step event, none for the data events", () => {
    const request = {
      kind: "request" as const,
      key: "request:12",
      title: "Paddington in Peru",
      mediaType: "movie" as const,
      requester: "Julie"
    }
    const tv = { kind: "playback" as const, key: "playback:s:i", title: "Dune", player: "Living room TV" }
    expect(eventNote({ type: "request.pending", subject: request }, "seerr")).toMatchObject({
      source: "seerr",
      text: "Julie asked for Paddington in Peru: waiting for approval",
      subject: "request:12",
      title: "Paddington in Peru"
    })
    expect(eventNote({ type: "playback.started", subject: tv }, "jellyfin")?.text).toEqual(
      "Dune started playing on Living room TV"
    )
    // The app's two lines: what it is about, then what happened, without the title said again.
    const movie = { kind: "media" as const, key: "movie:tmdb:1", title: "Dune", mediaType: "movie" as const }
    const lines = (event: Parameters<typeof eventNote>[0]) => {
      const note = eventNote(event, "radarr")
      return [note?.headline, note?.subline]
    }
    expect(lines({ type: "media.added", subject: movie })).toEqual(["Dune", "Added"])
    expect(lines({ type: "media.grabbed", subject: movie })).toEqual(["Dune", "Grabbed"])
    expect(lines({ type: "media.imported", subject: movie })).toEqual(["Dune", "Imported"])
    expect(lines({ type: "media.available", subject: movie })).toEqual(["Dune", "Available"])
    expect(lines({ type: "playback.started", subject: tv })).toEqual(["Dune", "Started playing"])
    expect(lines({ type: "playback.stopped", subject: tv })).toEqual(["Dune", "Stopped"])
    expect(lines({ type: "request.pending", subject: request }))
      .toEqual(["Paddington in Peru", "Waiting for approval"])
    expect(eventNote({ type: "request.pending", subject: request }, "seerr")?.metadata)
      .toEqual([{ label: "For", value: "Julie" }])
    expect(eventNote({ type: "playback.started", subject: tv }, "jellyfin")?.metadata)
      .toEqual([{ label: "Player", value: "Living room TV" }])
    expect(lines({ type: "request.approved", subject: request })).toEqual(["Paddington in Peru", "Request approved"])
    expect(lines({ type: "request.declined", subject: request })).toEqual(["Paddington in Peru", "Request declined"])
    expect(lines({ type: "request.declined", subject: request, values: { detail: "Removed" } }))
      .toEqual(["Paddington in Peru", "Request removed"])
    expect(eventNote({ type: "playback.progress", subject: tv }, "jellyfin")).toBeNull()
    expect(eventNote({ type: "download.progress", downloadId: "h" }, "qbittorrent")).toBeNull()
  })

  it("each line reads in French too: its text, the app's second line and its metadata's labels", () => {
    const movie = { kind: "media" as const, key: "movie:tmdb:1", title: "Dune", mediaType: "movie" as const }
    const tv = { kind: "playback" as const, key: "playback:s:i", title: "Dune", player: "TV du salon" }
    const request = {
      kind: "request" as const,
      key: "request:12",
      title: "Paddington",
      mediaType: "movie" as const,
      requester: "Julie"
    }
    const french = (event: Parameters<typeof eventNote>[0], from: Parameters<typeof eventNote>[1]) => {
      const note = inLanguageDeep(eventNote(event, from), "fr")
      return [note?.text, note?.subline]
    }
    expect(french({ type: "media.added", subject: movie }, "radarr")).toEqual(["Dune ajouté à Radarr", "Ajouté"])
    expect(french({ type: "media.grabbed", subject: movie }, "radarr"))
      .toEqual(["Radarr a récupéré une release de Dune", "Récupéré"])
    expect(french({ type: "media.imported", subject: movie }, "radarr")).toEqual(["Radarr a importé Dune", "Importé"])
    expect(french({ type: "media.available", subject: movie }, "jellyfin"))
      .toEqual(["Dune est disponible dans Jellyfin", "Disponible"])
    expect(french({ type: "playback.started", subject: tv }, "jellyfin"))
      .toEqual(["La lecture de Dune a commencé sur TV du salon", "Lecture lancée"])
    expect(french({ type: "playback.stopped", subject: tv }, "jellyfin"))
      .toEqual(["La lecture de Dune s'est arrêtée sur TV du salon", "Lecture arrêtée"])
    expect(french({ type: "request.pending", subject: request }, "seerr"))
      .toEqual(["Julie a demandé Paddington\u00a0: en attente d'approbation", "En attente d'approbation"])
    expect(french({ type: "request.approved", subject: request }, "seerr"))
      .toEqual(["La demande de Paddington a été approuvée", "Demande approuvée"])
    expect(french({ type: "request.declined", subject: request }, "seerr"))
      .toEqual(["La demande de Paddington a été refusée", "Demande refusée"])
    expect(french({ type: "request.declined", subject: request, values: { detail: "Removed" } }, "seerr"))
      .toEqual(["La demande de Paddington a été retirée", "Demande retirée"])
    // Seerr's integration may say it in every language: it is still the removal.
    const removed = said({ en: "Removed", fr: "Retirée" })
    expect(french({ type: "request.declined", subject: request, values: { detail: removed } }, "seerr"))
      .toEqual(["La demande de Paddington a été retirée", "Demande retirée"])
    const labels = (event: Parameters<typeof eventNote>[0], from: Parameters<typeof eventNote>[1]) =>
      inLanguageDeep(eventNote(event, from)?.metadata, "fr")
    expect(labels({ type: "playback.started", subject: tv }, "jellyfin"))
      .toEqual([{ label: "Lecteur", value: "TV du salon" }])
    expect(labels({ type: "request.pending", subject: request }, "seerr")).toEqual([{ label: "Pour", value: "Julie" }])
  })

  it.effect("a grab's line stays short: its indexer, release and quality go in the metadata, raw; none when not said", () =>
    Effect.gen(function*() {
      const movieGrab = yield* decodeRadarrWebhook(fixture("radarr/grab.json"))
      const [movie] = radarrEvents(movieGrab)
      expect(eventNote(movie!, "radarr")).toMatchObject({
        text: "Radarr grabbed a release of Dune: Part Two",
        metadata: [
          { label: "Indexer", value: "C411 (Prowlarr)" },
          { label: "Release", value: "Dune.Part.Two.2024.MULTi.1080p.BluRay.x264-MASKED" },
          { label: "Quality", value: "Bluray-1080p" }
        ]
      })

      const episodeGrab = yield* decodeSonarrWebhook(fixture("sonarr/grab.json"))
      const [episode] = sonarrEvents(episodeGrab)
      expect(eventNote(episode!, "sonarr")?.metadata?.[0]).toEqual({
        label: "Indexer",
        value: "The Old School (Prowlarr)"
      })

      // What the webhook leaves out or empty isn't shown; nothing said, no metadata at all.
      const [partial] = sonarrEvents({ ...episodeGrab, release: { indexer: "", quality: "WEBDL-1080p" } })
      expect(eventNote(partial!, "sonarr")?.metadata).toEqual([{ label: "Quality", value: "WEBDL-1080p" }])
      const [bare] = radarrEvents({ ...movieGrab, release: undefined })
      expect(eventNote(bare!, "radarr")).not.toHaveProperty("metadata")
    }))

  it("beside its sentence, only the metadata it doesn't say already", () => {
    const metadata = [{ label: "Reason", value: "Stalled" }, { label: "Release", value: "Dune.2024-GRP" }]
    expect(metadataBesideText({ text: "Cleanuparr removed Dune from the queue (stalled)", metadata })).toEqual([
      metadata[1]
    ])
    expect(metadataBesideText({ text: "Dune", metadata: [] })).toEqual([])
    expect(metadataBesideText({ text: "Dune" })).toEqual([])
  })

  it.effect("the app's journal: what happened to the titles and the server, not Quai's plumbing, behind the iPhone's token", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome()
      home.journal.push(
        {
          id: journalId(20_001, "c", 0),
          at: 20_001,
          level: "info",
          source: "radarr",
          kind: "media.grabbed",
          text: "Radarr grabbed a release of Dune",
          subject: "movie:tmdb:1",
          title: "Dune"
        },
        {
          id: journalId(20_002, "h", 0),
          at: 20_002,
          level: "warn",
          source: "sonarr",
          kind: "call.refused",
          text: "refused"
        },
        {
          id: journalId(20_003, "c", 1),
          at: 20_003,
          level: "warn",
          source: "radarr",
          kind: "alert.raised",
          text: "Radarr isn't answering: No answer for 5 minutes"
        },
        {
          id: journalId(20_004, "c", 2),
          at: 20_004,
          level: "error",
          source: "apple",
          kind: "push.refused",
          text: "Apple refused the push"
        },
        {
          id: journalId(20_005, "c", 3),
          at: 20_005,
          level: "info",
          source: "cloud",
          kind: "releases.today",
          text: "Today's releases · 4 titles out today"
        }
      )
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "iPhone", apnsEnvironment: "development", pushToStartToken: "pts-1", code: qr.code }
      })
      const anonymous = (yield* HttpApiTest.groups(QuaiApi, ["journal"])).journal
      expect(Exit.isFailure(yield* Effect.exit(anonymous.recent({ query: {} })))).toBe(true)

      const phone = (yield* HttpApiTest.groups(QuaiApi, ["journal"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )).journal
      const page = yield* phone.recent({ query: { limit: 1 } })
      expect(page.entries.map((entry) => entry.kind)).toEqual(["releases.today"])
      expect(page.more).toBe(true)
      const older = yield* phone.recent({ query: { before: page.entries[0]!.id } })
      expect(older.entries.map((entry) => entry.kind)).toEqual(["alert.raised", "media.grabbed"])
    }).pipe(Effect.provide(TestApp)))
})
