import { describe, expect, it } from "@effect/vitest"
import { appReads, appReadsHeader, DeviceAuth, QuaiApi } from "@quai/api"
import { deviceKeyOf } from "@quai/domain/home/RequestSignature.ts"
import { demoTrackers } from "@quai/domain/trackers/demo.ts"
import { Effect, Fiber } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { makeFakeHome } from "./fakeHome.ts"
import { iPhoneAuth } from "./iphoneAuth.ts"
import { indexerFailing, previewDocuments, previewHomeOptions, recordedDay } from "./previewHome.ts"
import { TestApp } from "./testApp.ts"

const key = deviceKeyOf(Uint8Array.from({ length: 32 }, (_, index) => index + 1))

const demoFixtures = fileURLToPath(new URL("./fixtures/demo", import.meta.url))

const sitePosters = fileURLToPath(new URL("../../site/public/posters", import.meta.url))

/** A title of Radarr's or Sonarr's library, as far as its poster goes. */
interface Titled {
  readonly title: string
  readonly images: ReadonlyArray<{ readonly coverType: string; readonly remoteUrl: string }>
}

const library = (): ReadonlyArray<Titled> =>
  ["radarr/movies.json", "sonarr/series.json"].flatMap((file) =>
    JSON.parse(readFileSync(join(demoFixtures, file), "utf8")) as ReadonlyArray<Titled>
  )

const files = (directory: string): ReadonlyArray<string> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]
  )

/** The demo home (GLOSSARY): what App Review sees, without a stack. */
describe("the demo home", () => {
  it("shows no image but the posters on quai.stream: the open movies', and the ones drawn for the rest", () => {
    const urls = files(demoFixtures).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/https?:\/\/[^"]+\.(?:jpe?g|png|webp)/gi)].map((match) => match[0])
    )
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.filter((url) => !url.startsWith("https://quai.stream/posters/"))).toEqual([])
  })

  it("has a poster for every title of the library", () => {
    expect(library().length).toBeGreaterThan(0)
    expect(
      library().filter((title) => !title.images.some((image) => image.coverType === "poster")).map((title) =>
        title.title
      )
    ).toEqual([])
  })

  it("says what each title is about, in its own words", () => {
    expect(files(demoFixtures).filter((path) => readFileSync(path, "utf8").includes("Demo content for Quai"))).toEqual(
      []
    )
  })

  it("names only posters the site serves", () => {
    const names = files(demoFixtures).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/https:\/\/quai\.stream\/posters\/([^"]+)/g)].map((match) =>
        match[1] ?? ""
      )
    )
    expect([...new Set(names)].filter((name) => !existsSync(join(sitePosters, name)))).toEqual([])
  })

  it("follows trackers no Prowlarr lists and no site answers", () => {
    expect(demoTrackers.map((tracker) => [tracker.id, tracker.origin, tracker.definitions])).toEqual([
      ["demo-aurora", "https://demo.quai.stream", ["quai-demo-aurora"]],
      ["demo-lantern", "https://demo.quai.stream", ["quai-demo-lantern"]],
      ["demo-oldreel", "https://demo.quai.stream", ["quai-demo-oldreel"]]
    ])
  })

  it("names nobody real: the users are Sam and Alex", () => {
    const people = files(demoFixtures).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/"(?:displayName|jellyfinUsername|email)": "([^"]+)"/g)].map((match) =>
        match[1]
      )
    )
    expect(new Set(people)).toEqual(new Set(["Sam", "sam", "Alex", "alex", "admin@example.com", "alex@example.com"]))
  })

  // The demo fixtures go through the real adapters: when a service's API moves, this fails with the tests.
  it.effect("fills the app's screens, every service read", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome(previewHomeOptions(0))
      for (const [key, value] of previewDocuments(0)) home.documents.set(key, value)
      yield* home.connect
      yield* indexerFailing(home, 0)
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const api = yield* HttpApiTest.groups(QuaiApi, [
        "library",
        "upcoming",
        "fixes",
        "requests",
        "storage",
        "alerts",
        "servicesTile",
        "trackers",
        "transfers",
        "machine"
      ]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      const library = yield* api.library.library({ query: {} })
      expect([(library?.items.length ?? 0) > 0, library?.unavailable]).toEqual([true, []])
      const upcoming = yield* api.upcoming.list({ query: {} })
      expect(upcoming.unavailable).toEqual([])
      const fixes = yield* api.fixes.list({ query: {} })
      expect([fixes.items.length > 0, fixes.unavailable]).toEqual([true, []])
      // The screenshot's Not monitored card.
      expect(
        fixes.items.filter((fix) =>
          fix.kind === "notMonitored"
        ).map((fix) => fix.title)
      ).toEqual(["Spring"])
      const requests = yield* api.requests.list({ query: {} })
      expect([requests.items.length > 0, requests.status]).toEqual([true, "ok"])
      const storage = yield* api.storage.storage({ query: {} })
      expect([storage.disks.length, storage.unavailable]).toEqual([1, []])
      // The screenshot's Free up space: a movie with a cross-seed under another name, and one alone.
      const seedingOnly = yield* api.storage.seedingOnly({ query: { with: "posters" } })
      expect(seedingOnly.items.map((item) => [item.title, item.torrents.length, item.posterUrl])).toEqual([
        ["Agent 327 Operation Barbershop (2017)", 1, "https://quai.stream/posters/agent-327.jpg"],
        ["Cosmos Laundromat (2015)", 2, "https://quai.stream/posters/cosmos-laundromat.jpg"]
      ])
      // Prowlarr's failing indexer, and its Test again, which passes.
      const prowlarr = (yield* api.alerts.active()).items.filter((alert) => alert.source === "prowlarr")
      expect(prowlarr.map((alert) => [alert.title, alert.detail, alert.actions])).toEqual([[
        "Harbour is failing",
        "Unavailable in Prowlarr",
        ["testAgain"]
      ]])
      yield* api.alerts.testAgain({ params: { id: prowlarr[0]!.id } })
      const services = yield* api.servicesTile.overview({ query: {} })
      expect(services.items.filter((item) => !item.answers).map((item) => item.service)).toEqual([])
      expect(services.items).toHaveLength(8)
      // Transfers: every torrent of the demo's qBittorrent, each with what it does now.
      const listed = yield* api.transfers.torrents()
      expect([listed.torrents.length > 0, listed.unavailable]).toEqual([true, []])
      expect(listed.torrents.every((torrent) => torrent.client === "qbittorrent")).toBe(true)
      // The one that downloads is among them, so the tile's counts agree with its speeds.
      expect(listed.torrents.filter((torrent) => torrent.state === "downloading").map((torrent) => torrent.name))
        .toEqual(["Big.Buck.Bunny.2024.MULTi.1080p.BluRay.x264"])
      expect((yield* api.transfers.transfers()).counts).toEqual({ downloading: 1, seeding: 10, stopped: 0 })
      // Its last 24 hours, each with something sent and taken: the tile's bars.
      const hours = (yield* api.transfers.transfers()).hours ?? []
      expect(hours).toHaveLength(24)
      expect(hours.slice(0, -1).every((hour) => hour.uploadedBytes > 0 && hour.downloadedBytes > 0)).toBe(true)
      // The Machine tile: what the demo's machine does now, and a day of it.
      const reading = yield* Effect.forkChild(api.machine.machine())
      yield* TestClock.adjust(1000)
      const machine = yield* Fiber.join(reading)
      expect([machine.now?.memory.totalBytes, machine.now?.network !== undefined]).toEqual([8_000_000_000, true])
      // Read on the hour: nothing of the hour that begins is averaged yet.
      expect(machine.hours).toHaveLength(23)
      // The Trackers tile, on made-up trackers: no real site is named.
      const { otherIndexers, trackers } = yield* api.trackers.trackers({ query: {} })
      expect(otherIndexers?.map((indexer) => [indexer.name, indexer.kind, indexer.indexerState?.state])).toEqual([
        ["Harbour", "public", "failing"],
        ["Nitrate", "public", "works"],
        ["Projector", "private", "works"]
      ])
      expect(trackers.map((tracker) => [tracker.name, tracker.ratio, tracker.notRead?.reason])).toEqual([
        ["Aurora", 2.41, undefined],
        ["Lantern", 1.12, undefined],
        ["Old Reel", 1.87, "Key refused (HTTP 403)"]
      ])
      // Each tracker's downloads, its own only: Lantern's Sintel and Cosmos Laundromat owing.
      expect(trackers.map((tracker) => tracker.downloads?.map((download) => [download.name, download.standing])))
        .toEqual([
          [
            ["Cosmos.Laundromat.2015.MULTi.1080p.WEB.H264-DEMO.mkv", "paidBack"],
            ["Sintel.2010.MULTi.1080p.BluRay.x264-DEMO.mkv", "paidBack"],
            ["Harbor.Lights.S02.MULTi.1080p.WEB.H264-DEMO", "owing"],
            ["Harbor.Lights.S01.MULTi.1080p.WEB.H264-DEMO", "paidBack"]
          ],
          [
            ["Cosmos Laundromat.mkv", "owing"],
            ["Sintel 2010 1080p", "owing"],
            ["Harbor.Lights.S01-S02.MULTi.1080p.WEB.H264-PACK", "paidBack"]
          ],
          [["Agent.327.Operation.Barbershop.2017.MULTi.2160p.WEB.H265-DEMO.mkv", "paidBack"]]
        ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("opens every title's page: a movie's file, a series' seasons, and Search now", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code, deviceKey: key.publicKey }
      })
      const { library, servicesTile } = yield* HttpApiTest.groups(QuaiApi, ["library", "servicesTile"]).pipe(
        Effect.provide(iPhoneAuth(token, {
          privateKey: key.privateKey,
          // As the app of today: it reads a service's container, and its files' names.
          change: (signed) =>
            HttpClientRequest.setHeader(
              signed,
              appReadsHeader,
              [appReads.restart, appReads.titleFiles, appReads.collections].join()
            )
        }))
      )
      // Restart: Radarr restarts for a few seconds, then it is back.
      const services = yield* servicesTile.overview({ query: {} })
      expect(services.items.filter((item) => item.container !== undefined).map((item) => item.service)).toEqual([
        "radarr",
        "sonarr",
        "prowlarr",
        "qbittorrent",
        "jellyfin",
        "seerr"
      ])
      const restart = yield* Effect.forkChild(servicesTile.restart({ params: { service: "radarr" } }))
      yield* TestClock.adjust(1000)
      const restarting = yield* servicesTile.overview({ query: { read: "now" } })
      expect(restarting.items[0]?.container?.restartingSince).toBeDefined()
      yield* TestClock.adjust(3000)
      yield* Fiber.join(restart)
      expect((yield* servicesTile.overview({ query: { read: "now" } })).items[0]?.container).toEqual({})
      const items = (yield* library.library({ query: {} }))?.items ?? []
      expect(items.length).toBeGreaterThan(0)
      const pages = yield* Effect.forEach(items, (item) => library.title({ params: { id: item.id } }))
      const byId = new Map(pages.map((page) => [page.id, page]))
      expect(byId.get("movie:57")?.file).toMatchObject({
        name: "Sintel.2010.MULTi.1080p.BluRay.x264-DEMO.mkv",
        quality: "Bluray-1080p",
        audioLanguages: ["fr", "en"]
      })
      // Harbor Lights misses its season 2's last two episodes; Northbound is whole.
      expect(
        byId.get("series:3")?.seasons?.map((
          season
        ) => [season.number, season.have, season.total, season.missing.length])
      )
        .toEqual([[1, 9, 9, 0], [2, 8, 10, 2]])
      expect(byId.get("series:7")?.searchable).toBe(false)
      // Their torrents: a movie's with its cross-seed, each season's with the pack of both.
      const torrentsOf = (id: string) =>
        Effect.map(library.torrents({ params: { id } }), ({ torrents, unavailable }) => ({
          torrents: torrents.map(({ torrent, seasons }) => [torrent.name, torrent.tracker, seasons]),
          unavailable
        }))
      expect(yield* torrentsOf("movie:57")).toEqual({
        torrents: [
          ["Sintel.2010.MULTi.1080p.BluRay.x264-DEMO.mkv", "aurora.demo.quai.stream", []],
          ["Sintel 2010 1080p", "lantern.demo.quai.stream", []]
        ],
        unavailable: []
      })
      expect((yield* torrentsOf("series:3")).torrents.map(([name, , seasons]) => [name, seasons])).toEqual([
        ["Harbor.Lights.S01.MULTi.1080p.WEB.H264-DEMO", [1]],
        ["Harbor.Lights.S02.MULTi.1080p.WEB.H264-DEMO", [2]],
        ["Harbor.Lights.S01-S02.MULTi.1080p.WEB.H264-PACK", [1, 2]]
      ])
      // Delete, with its torrents or kept for its next seasons: said done, and the demo keeps it.
      const deletion = yield* library.deletion({ params: { id: "series:3" } })
      expect([deletion.torrents.length, deletion.torrentsCanGo, deletion.nextSeasons]).toEqual([3, true, true])
      const hashes = deletion.torrents.map(({ torrent }) => torrent.hash)
      const kept = yield* library.delete({
        params: { id: "series:3" },
        payload: { torrents: hashes, keepForNextSeasons: true }
      })
      expect(kept.notFollowed).toEqual([])
      // A movie that seeds isn't the one downloading, so its Delete asks about its torrents.
      const movie = yield* library.deletion({ params: { id: "movie:57" } })
      expect([movie.torrents.length, movie.torrentsCanGo, movie.spaceBack]).toEqual([
        2,
        true,
        { leaveSeeding: 0, withTorrents: 7945689497 }
      ])
      for (const { id } of items) {
        const { torrents } = yield* library.deletion({ params: { id } })
        const done = yield* library.delete({
          params: { id },
          payload: { torrents: torrents.map(({ torrent }) => torrent.hash), keepForNextSeasons: false }
        })
        expect([id, done.notFollowed]).toEqual([id, []])
      }
      expect((yield* library.library({ query: {} }))?.items).toHaveLength(items.length)
      yield* library.search({ params: { id: "series:3:s2" } })
      yield* library.search({ params: { id: "movie:48" } })
      // An interactive search, and the grab: the movie, the season, the episode.
      for (
        const [id, found, packs] of [["movie:48", 6, 0], ["series:3:s2", 2, 1], ["series:3:s2:e10", 1, 1]] as const
      ) {
        const { items, packsLeftOut } = yield* library.releases({ params: { id } })
        expect([id, items.length, packsLeftOut]).toEqual([id, found, packs])
        const [{ guid, indexerId }] = items as [typeof items[number]]
        yield* library.grab({ params: { id }, payload: { guid, indexerId } })
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("shows title info and a person's page, with made-up people only", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const { requests } = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) =>
              next(
                HttpClientRequest.setHeader(
                  HttpClientRequest.bearerToken(request, token),
                  appReadsHeader,
                  appReads.collections
                )
              )
          )
        )
      )
      const series = yield* requests.titleInfo({ params: { kind: "series", tmdbId: "95396" }, query: { region: "FR" } })
      expect(series.crew.map((person) => [person.personId, person.name, person.role])).toEqual([[
        7001,
        "Maren Holt",
        "Creator"
      ]])
      expect(series.cast.map((person) => person.name)).toEqual(["Ada Quinn", "Teo Vance", "Jonah Pike", "Noor Hadley"])
      expect(series.streaming).toEqual([{ name: "Aurora+" }])
      expect(series.recommendations.map((title) => title.title)).toEqual(["Sintel", "The Quiet Station", "Spring"])
      const movie = yield* requests.titleInfo({ params: { kind: "movie", tmdbId: "693134" }, query: { region: "US" } })
      expect(movie.streaming.map((service) => service.name)).toEqual(["Aurora+", "Lantern TV"])
      const { name, titles } = yield* requests.collection({ params: { id: String(movie.collection?.id) } })
      expect(name).toBe("Open Movies Collection")
      const incomplete = (yield* requests.collections({ query: {} })).items
      expect(incomplete.map((item) => [item.name, item.missing, item.have, item.total])).toEqual([
        ["Machines Collection", "Paper Comets", 1, 3],
        ["Seasons Collection", "Glass Orchard", 1, 2],
        ["Open Movies Collection", "Charge", 2, 5]
      ])
      expect(titles.map((title) => [title.title, title.state])).toEqual([
        ["Big Buck Bunny", "available"],
        ["Sintel", "available"],
        ["Cosmos Laundromat", "requestable"],
        ["Coffee Run", "requestable"],
        ["Charge", "requestable"]
      ])
      const person = yield* requests.person({ params: { id: "7001" } })
      expect(person.filmography.map((entry) => [entry.title.title, entry.role])).toEqual([
        ["The Quiet Station", "Director"],
        ["Harbor Lights", "Creator"],
        ["Big Buck Bunny", "Director"]
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("has a poster for every title found, asked for in Seerr, For you, on a person's page and in a collection", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const { requests } = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      const found = (yield* requests.search({ query: { query: "sintel" } })).items
      const asked = (yield* requests.list({ query: {} })).items
      const ideas = (yield* requests.suggestions({ query: {} })).items.map((idea) => idea.title)
      const made = (yield* requests.person({ params: { id: "7001" } })).filmography.map((entry) => entry.title)
      const collected = (yield* Effect.forEach(["9100", "9101", "9102"], (id) =>
        requests.collection({ params: { id } })))
        .flatMap(({ titles }) => titles)
      for (const titles of [found, asked, ideas, made, collected]) {
        expect(titles.length).toBeGreaterThan(0)
        expect(
          titles.filter((title) => title.posterUrl?.startsWith("https://quai.stream/posters/") !== true).map((title) =>
            title.title
          )
        ).toEqual([])
      }
    }).pipe(Effect.provide(TestApp)))

  it.effect("shows Seerr's five fixed lists, made-up titles only, each where it stands", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const { seerrLists } = yield* HttpApiTest.groups(QuaiApi, ["seerrLists"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      const lists = yield* seerrLists.list({ query: {} })
      expect(lists.status).toBe("ok")
      expect(lists.items.map((list) => [list.name, list.titles.length, list.more])).toEqual([
        ["Trending", 10, false],
        ["Popular movies", 8, false],
        ["Upcoming movies", 3, false],
        ["Popular series", 4, false],
        ["Upcoming series", 1, false]
      ])
      for (const list of lists.items) {
        expect(
          list.titles.filter((title) => title.posterUrl?.startsWith("https://quai.stream/posters/") !== true).map((
            title
          ) => title.title)
        ).toEqual([])
      }
      // Real brands' logos stay out of a home of made-up titles.
      expect([lists.studios, lists.networks]).toEqual([[], []])
      // A tile shows the titles free to request: Trending has enough of them for its largest size.
      const trending = lists.items[0]!.titles
      expect(trending.filter((title) => title.state === "requestable").length).toBeGreaterThanOrEqual(6)
      const stands = (name: string) => trending.find((title) => title.title === name)?.state
      // Sintel and Harbor Lights are in the library; Sprite Fright waits for approval.
      expect([stands("Sintel"), stands("Harbor Lights"), stands("Sprite Fright")]).toEqual([
        "available",
        "available",
        "requested"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("fills the add and request sheets of a series found: Sonarr's seasons, profile and folder, Seerr's seasons", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const { library, requests } = yield* HttpApiTest.groups(QuaiApi, ["library", "requests"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      const station = (yield* requests.search({ query: { query: "station" } })).items.find((title) =>
        title.title === "The Quiet Station"
      )
      expect(station).toMatchObject({ tmdbId: 90228, tvdbId: 422712, state: "requestable" })
      const choices = yield* library.addChoices({ query: { kind: "series", tvdbId: 422712 } })
      expect(choices.seasons.length).toBeGreaterThan(0)
      expect(choices.profiles.map((profile) => profile.id)).toContain(choices.qualityProfileId)
      expect(choices.folders).toContain(choices.rootFolderPath)
      expect((yield* requests.seasons({ params: { tmdbId: "90228" } })).seasons.length).toBeGreaterThan(0)
    }).pipe(Effect.provide(TestApp)))

  it.effect("has ideas For you from the titles watched and added last, made-up ones only", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(recordedDay)
      const home = yield* makeFakeHome(previewHomeOptions(0))
      yield* home.connect
      const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
        payload: { serverUrls: [] }
      })
      const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
        payload: { name: "App Review", apnsEnvironment: "production", code: qr.code }
      })
      const { requests } = yield* HttpApiTest.groups(QuaiApi, ["requests"]).pipe(
        Effect.provide(
          HttpApiMiddleware.layerClient(
            DeviceAuth,
            ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
          )
        )
      )
      const forYou = yield* requests.suggestions({ query: {} })
      // Big Buck Bunny was watched: its ideas weigh more, and name it apart.
      expect(forYou.items[0]!.watched).toEqual(["Big Buck Bunny"])
      expect(forYou.items.map((idea) => [idea.title.title, idea.because.length])).toEqual([
        ["The Quiet Station", 5],
        ["Saltwater Hours", 2],
        ["Paper Comets", 2],
        ["Glass Orchard", 2]
      ])
      expect(forYou.items[1]!.because).toEqual(["Tears of Steel", "Elephants Dream"])
    }).pipe(Effect.provide(TestApp)))
})
