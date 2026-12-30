import { NodeFileSystem } from "@effect/platform-node"
import { Effect, FileSystem, Layer, Redacted } from "effect"
import { join } from "node:path"
import { HomeConfig } from "../src/Config.ts"
import { Containers } from "../src/Containers.ts"
import { Journal } from "../src/Journal.ts"
import { TrackerAccounts } from "../src/TrackerAccounts.ts"
import { fakeHttp } from "./fakeHttp.ts"

/** Every service's key in these tests: the Cloud must never see it. */
export const serviceKey = "masked"
const key = Redacted.make(serviceKey)

/** Every service configured, with fake hosts. */
export const testConfig = {
  cloudUrl: "ws://cloud/home",
  cloudAppUrl: null,
  consolePublicUrl: null,
  password: null,
  consoleDir: null,
  port: 8788,
  dataDir: "/nonexistent",
  downloadsDir: "/nonexistent",
  machineNetDir: "/nonexistent",
  dockerUrl: null,
  internalUrl: "http://quai-home:8788",
  radarr: { url: "http://radarr:7878", apiKey: key },
  sonarr: { url: "http://sonarr:8989", apiKey: key },
  qbittorrent: { url: "http://qbittorrent:8080", username: "admin", password: Redacted.make("pw") },
  transmission: null,
  deluge: null,
  rtorrent: null,
  sabnzbd: null,
  nzbget: null,
  maintainerr: null,
  jellyfin: { url: "http://jellyfin:8096", apiKey: key },
  plex: null,
  silo: null,
  reclaimerr: { url: "http://reclaimerr:8000", apiKey: key },
  seerr: { url: "http://seerr:5055", apiKey: key },
  cleanuparr: { url: "http://cleanuparr:11011", apiKey: key },
  prowlarr: { url: "http://prowlarr:9696", apiKey: key },
  gluetun: null,
  bazarr: null,
  spotarr: null,
  laterInstances: {},
  instances: {},
  suggestedUrls: {},
  accessHeaders: {},
  webAddresses: { radarr: { webUrl: "http://umbrel.local:7878", publicUrl: "https://radarr.example.com" } }
} satisfies HomeConfig["Service"]

export const configLayer = (overrides: Partial<HomeConfig["Service"]> = {}) =>
  Layer.succeed(HomeConfig, { ...testConfig, ...overrides })

/** A fresh temporary directory, removed when the test's scope closes. */
export const tempDir = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.makeTempDirectoryScoped({ prefix: "quai-home-" })
})

export { NodeFileSystem }

/** A home that gave Quai Home no Docker to ask. */
export const noDocker = Layer.succeed(Containers, {
  state: Effect.succeed({ _tag: "NotSet" } as const),
  found: Effect.succeed([]),
  restart: () => Effect.die("no Docker in this test")
})

/** A real journal, in a temporary directory. */
export const journalLayer = Layer.effect(Journal, Effect.flatMap(tempDir, (dir) => Journal.make(join(dir, "journal"))))
  .pipe(
    Layer.provide(NodeFileSystem.layer)
  )

/**
 * The trackers' keys in a temporary directory, their sites answering from `http` (by default
 * unreachable). Needs `Calls` and `ServiceSettings`, for Prowlarr's indexers.
 */
export const trackerAccountsLayer = (http = fakeHttp(() => ({ unreachable: true }))) =>
  Layer.effect(TrackerAccounts, Effect.flatMap(tempDir, (dir) => TrackerAccounts.make(join(dir, "trackers.json"))))
    .pipe(Layer.provide([NodeFileSystem.layer, http]))
