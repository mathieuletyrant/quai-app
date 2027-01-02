import { NodeHttpServer } from "@effect/platform-node"
import { AlertActions } from "@quai/domain/alerts/AlertActions.ts"
import { Collections } from "@quai/domain/collections/Collections.ts"
import { Fixes } from "@quai/domain/fixes/Fixes.ts"
import { FixNotices } from "@quai/domain/fixes/FixNotices.ts"
import { ActionRunner } from "@quai/domain/flows/ActionRunner.ts"
import { TestRunner } from "@quai/domain/flows/TestRunner.ts"
import { type HomeLink, HomeRequiredLive } from "@quai/domain/home/HomeLink.ts"
import { AlertsHandlers } from "@quai/domain/http/AlertsHandlers.ts"
import { ConnectionHandlers } from "@quai/domain/http/ConnectionHandlers.ts"
import { ConsoleHandlers } from "@quai/domain/http/ConsoleHandlers.ts"
import { DeviceAuthLive } from "@quai/domain/http/DeviceAuth.ts"
import { DevicesHandlers } from "@quai/domain/http/DevicesHandlers.ts"
import { FixesHandlers } from "@quai/domain/http/FixesHandlers.ts"
import { FlowsHandlers } from "@quai/domain/http/FlowsHandlers.ts"
import { AppJournalHandlers, JournalHandlers } from "@quai/domain/http/JournalHandlers.ts"
import { LibraryHandlers } from "@quai/domain/http/LibraryHandlers.ts"
import { MachineHandlers } from "@quai/domain/http/MachineHandlers.ts"
import { PlaybacksHandlers } from "@quai/domain/http/PlaybacksHandlers.ts"
import { PushHandlers } from "@quai/domain/http/PushHandlers.ts"
import { RequestsHandlers } from "@quai/domain/http/RequestsHandlers.ts"
import { SeerrListsHandlers } from "@quai/domain/http/SeerrListsHandlers.ts"
import { ServicesHandlers } from "@quai/domain/http/ServicesHandlers.ts"
import { SpottedHandlers } from "@quai/domain/http/SpottedHandlers.ts"
import { StorageHandlers } from "@quai/domain/http/StorageHandlers.ts"
import { ReportHandlers, SystemHandlers } from "@quai/domain/http/SystemHandlers.ts"
import { TrackersHandlers } from "@quai/domain/http/TrackersHandlers.ts"
import { TransfersHandlers } from "@quai/domain/http/TransfersHandlers.ts"
import { UpcomingHandlers } from "@quai/domain/http/UpcomingHandlers.ts"
import { IntegrationsLive } from "@quai/domain/integrations/All.ts"
import { Hub } from "@quai/domain/integrations/Hub.ts"
import { Seerr } from "@quai/domain/integrations/seerr.ts"
import { DeleteTitle } from "@quai/domain/library/DeleteTitle.ts"
import { Library } from "@quai/domain/library/Library.ts"
import { TitleSubtitles } from "@quai/domain/library/TitleSubtitles.ts"
import { Playbacks } from "@quai/domain/playbacks/Playbacks.ts"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Apns, type ApnsError, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import { Requests } from "@quai/domain/requests/Requests.ts"
import { SeerrLists } from "@quai/domain/seerrLists/SeerrLists.ts"
import { Services } from "@quai/domain/services/Services.ts"
import { Transfers } from "@quai/domain/services/Transfers.ts"
import { Spotted } from "@quai/domain/spotted/Spotted.ts"
import { FreeUpSpace } from "@quai/domain/storage/FreeUpSpace.ts"
import { Storage } from "@quai/domain/storage/Storage.ts"
import { Suggestions } from "@quai/domain/suggestions/Suggestions.ts"
import { RatioReadings } from "@quai/domain/trackers/RatioReadings.ts"
import { Upcoming } from "@quai/domain/upcoming/Upcoming.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { makeApns } from "../src/push/ApnsClient.ts"
import { cloud, type FakeLinks, linkDroppingOn, makeFakeHome, testLink } from "./fakeHome.ts"
import { memoryApns } from "./push/fakeApns.ts"

/** Everything the domain's routes need, on a fake Quai Home and an in-memory HTTP server. No APNs key. */
export const testAppWith = <E>(
  publicAccess: Layer.Layer<PublicAccess, E>,
  link: Layer.Layer<HomeLink | FakeLinks> = testLink,
  apns: Layer.Layer<Apns> = Layer.effect(Apns, makeApns(null)),
  serverInfo: ServerInfo["Service"] = { version: "test", startedAt: 0 }
) =>
  Layer.mergeAll(
    SystemHandlers,
    DevicesHandlers,
    LibraryHandlers,
    StorageHandlers,
    FixesHandlers,
    RequestsHandlers,
    UpcomingHandlers,
    ConsoleHandlers,
    ConnectionHandlers,
    PushHandlers,
    FlowsHandlers,
    JournalHandlers,
    AppJournalHandlers,
    AlertsHandlers,
    ServicesHandlers,
    TrackersHandlers,
    TransfersHandlers,
    MachineHandlers,
    PlaybacksHandlers,
    ReportHandlers,
    SpottedHandlers,
    SeerrListsHandlers
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(DeviceAuthLive, HomeRequiredLive, RatioReadings.layerWithoutLoop)
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        TestRunner.layer,
        Library.layer.pipe(Layer.provide(Seerr.layer)),
        DeleteTitle.layer.pipe(Layer.provide(Seerr.layer)),
        TitleSubtitles.layer,
        Storage.layer,
        FreeUpSpace.layer,
        // The Seerr lists and the collections read the requests waiting: the same list as the routes'.
        Layer.mergeAll(SeerrLists.layer, Collections.layer.pipe(Layer.provide(Seerr.layer))).pipe(
          Layer.provideMerge(Requests.layer.pipe(Layer.provide(Seerr.layer)))
        ),
        Suggestions.layer.pipe(Layer.provide(Seerr.layer)),
        Upcoming.layerWithoutLoop,
        AlertActions.layer,
        Services.layer,
        Spotted.layer,
        Transfers.layer,
        // What a press makes Quai Home read again has its own test (flows/actions.test.ts).
        Playbacks.layer.pipe(
          Layer.provide(Layer.succeed(Hub, {
            apply: () => Effect.void,
            beat: Effect.void,
            sync: Effect.void,
            handle: () => Effect.void,
            refresh: () => Effect.void
          }))
        )
      )
    ),
    // Without its loop: a test works the list out by reading it, or with `check`.
    Layer.provideMerge(Fixes.layerWithoutLoop),
    Layer.provideMerge(FixNotices.layer),
    // Actions have their own tests (flows/actions.test.ts); the routes here don't need Jellyfin.
    Layer.provideMerge(Layer.succeed(ActionRunner, { run: () => Effect.fail(new HttpApiError.NotFound()) })),
    Layer.provideMerge(cloud(IntegrationsLive, link)),
    Layer.provideMerge(apns),
    Layer.provideMerge(publicAccess),
    Layer.provideMerge(Layer.succeed(ServerInfo, serverInfo)),
    Layer.provideMerge(NodeHttpServer.layerTest)
  )

/** No public address and no access headers. */
export const noPublicAccess = Layer.succeed(PublicAccess, PublicAccess.make(Option.none(), []))

/** The routes with no public address and no access headers. */
export const TestApp = testAppWith(noPublicAccess)

/** The routes, on a link that finds Quai Home gone for these calls (`linkDroppingOn`). */
export const testAppDroppingOn = (...routes: ReadonlyArray<string>) =>
  testAppWith(noPublicAccess, linkDroppingOn(...routes))

/**
 * The routes, with an APNs key whose pushes land in `sent` instead of Apple. `refuse` answers for
 * APNs: a reason, and the push fails with it.
 */
export const testAppPushingTo = (
  sent: Array<ApnsRequest>,
  refuse: (request: ApnsRequest) => ApnsError | undefined = () => undefined
) =>
  testAppWith(
    noPublicAccess,
    testLink,
    Layer.succeed(Apns, memoryApns(sent, refuse))
  )

/** A fake Quai Home, connected. */
export const connectedHome = Effect.tap(makeFakeHome(), (home) => home.connect)
