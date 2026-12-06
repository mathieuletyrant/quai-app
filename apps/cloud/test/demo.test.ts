import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { makeFakeHome, recordedHome } from "./fakeHome.ts"
import { indexerFailing, previewRoutes } from "./previewHome.ts"
import { TestApp } from "./testApp.ts"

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

  it("names only posters the site serves", () => {
    const names = files(demoFixtures).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/https:\/\/quai\.stream\/posters\/([^"]+)/g)].map((match) =>
        match[1] ?? ""
      )
    )
    expect([...new Set(names)].filter((name) => !existsSync(join(sitePosters, name)))).toEqual([])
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
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr", "prowlarr", "qbittorrent", "jellyfin", "seerr", "reclaimerr", "cleanuparr"],
        answer: recordedHome(previewRoutes(0))
      })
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
        "servicesTile"
      ]).pipe(
        Effect.provide(HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
          next(HttpClientRequest.bearerToken(request, token))))
      )
      const library = yield* api.library.library()
      expect([library.items.length > 0, library.unavailable]).toEqual([true, []])
      const upcoming = yield* api.upcoming.list()
      expect(upcoming.unavailable).toEqual([])
      const fixes = yield* api.fixes.list()
      expect([fixes.items.length > 0, fixes.unavailable]).toEqual([true, []])
      // The screenshot's Not monitored card.
      expect(
        fixes.items.filter((fix) =>
          fix.kind === "notMonitored"
        ).map((fix) => fix.title)
      ).toEqual(["Spring"])
      const requests = yield* api.requests.list()
      expect([requests.items.length > 0, requests.status]).toEqual([true, "ok"])
      const storage = yield* api.storage.storage({ query: {} })
      expect([storage.disks.length, storage.unavailable]).toEqual([1, []])
      // Prowlarr's failing indexer, and its Test again, which passes.
      const prowlarr = (yield* api.alerts.active()).items.filter((alert) => alert.source === "prowlarr")
      expect(prowlarr.map((alert) => [alert.title, alert.detail, alert.actions])).toEqual([[
        "TorrentLeech is failing",
        "Unavailable in Prowlarr",
        ["testAgain"]
      ]])
      yield* api.alerts.testAgain({ params: { id: prowlarr[0]!.id } })
      const services = yield* api.servicesTile.overview()
      expect(services.items.filter((item) => !item.answers).map((item) => item.service)).toEqual([])
      expect(services.items).toHaveLength(8)
    }).pipe(Effect.provide(TestApp)))
})
