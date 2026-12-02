import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { HomeRoutes } from "@quai/domain/App.ts"
import { torrentsWatchId } from "@quai/domain/integrations/qbittorrent.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Config, Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { createServer } from "node:http"
import { limitedToOneHome } from "../src/home/HomeChannels.ts"
import { PublicAccessLive } from "../src/PublicAccess.ts"
import { apnsHosts, credentialsFromEnvironment, makeApns } from "../src/push/ApnsClient.ts"
import { makeFakeHome, recordedHome, testLink } from "./fakeHome.ts"
import { fixture } from "./fixtures.ts"
import {
  dayMs,
  downloading,
  indexerFailing,
  previewRoutes,
  previewTrackerAnswer,
  previewTrackerIndexers,
  previewTrackers,
  previewTrackerSettings,
  recordedDay,
  storageHistory,
  trackersHistory
} from "./previewHome.ts"

/**
 * Quai, as Quai Home runs it, on a real port, on the tests' fake Quai Home answering from the
 * recorded fixtures: what the iPhone app (or the console) shows of a home, without a stack. Run
 * with `pnpm --filter @quai/cloud preview`; pair from `POST /console-api/pairing-codes`.
 */

const FakeHomeLinked = Layer.effectDiscard(
  Effect.gen(function*() {
    const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
    // Trackers are named after real private sites: only the CI's screenshots show them, never the
    // demo home App Review sees.
    const withTrackers = yield* Config.Boolean("QUAI_PREVIEW_TRACKERS").pipe(Config.withDefault(false))
    const days = Math.floor((now - recordedDay) / dayMs)
    const home = yield* makeFakeHome({
      services: ["radarr", "sonarr", "prowlarr", "qbittorrent", "jellyfin", "seerr", "reclaimerr", "cleanuparr"],
      webUrls: {
        radarr: ["http://umbrel.local:7878", "https://radarr.example.com"],
        sonarr: ["http://umbrel.local:8989"],
        jellyfin: ["http://umbrel.local:8096", "https://jellyfin.example.com"],
        seerr: ["https://seerr.example.com"]
      },
      ...(withTrackers ? { trackers: previewTrackers, answerTracker: previewTrackerAnswer } : {}),
      answer: recordedHome(
        previewRoutes(days),
        withTrackers ? { "prowlarr GET /api/v1/indexer": { json: previewTrackerIndexers } } : {}
      )
    })
    const trackerDocuments = withTrackers ? [...trackersHistory(now), ...previewTrackerSettings(now)] : []
    for (const [key, value] of [...storageHistory(now), ...trackerDocuments]) {
      home.documents.set(key, value)
    }
    yield* home.connect
    yield* downloading(home)
    yield* indexerFailing(home, now)
    // The fake Quai Home keeps answering the snapshot of the torrent: Quai Home polls it every few seconds.
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          Effect.sleep("5 seconds"),
          home.snapshot(torrentsWatchId, (fixture("demo/qbittorrent/torrents-info.json") as Array<object>).slice(0, 1))
        )
      )
    )
    yield* Effect.logInfo("Preview: Quai on a fake Quai Home. Pair with POST /console-api/pairing-codes.")
  })
)

const HttpLive = Layer.unwrap(
  Effect.gen(function*() {
    const port = yield* Config.Port("QUAI_PORT").pipe(Config.withDefault(8787))
    return NodeHttpServer.layer(createServer, { port })
  })
)

// The home's routes, on the fake Quai Home in memory, pushing with the APNs key in the environment
// when there is one (the demo for App Review), else nothing. The console's routes answer on the
// public port here: the preview has no Quai Home in front of them.
// The demo is one home: as many channels open at once as the Cloud allows a home, however many
// iPhones pair with its public code.
const DemoApns = Layer.effect(
  Apns,
  Effect.gen(function*() {
    const { credentials, topic } = yield* credentialsFromEnvironment.pipe(Effect.orDie)
    return limitedToOneHome(yield* makeApns(credentials, apnsHosts, topic))
  })
)
const Shared = testLink.pipe(Layer.provideMerge(Layer.mergeAll(DemoApns, PublicAccessLive)))

HttpRouter.serve(Layer.mergeAll(HomeRoutes, FakeHomeLinked)).pipe(
  Layer.provide(Shared),
  Layer.provide(Layer.succeed(ServerInfo, { version: "preview", startedAt: Date.now() })),
  Layer.provide(HttpLive),
  Layer.launch,
  NodeRuntime.runMain
)
