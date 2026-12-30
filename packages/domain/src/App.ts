import { Layer } from "effect"
import { AlertActions } from "./alerts/AlertActions.ts"
import { Alerts } from "./alerts/Alerts.ts"
import { ApiLive } from "./Api.ts"
import { Collections } from "./collections/Collections.ts"
import { Fixes } from "./fixes/Fixes.ts"
import { FixNotices } from "./fixes/FixNotices.ts"
import { ActionRunner } from "./flows/ActionRunner.ts"
import { Activities } from "./flows/Activities.ts"
import { FlowStore } from "./flows/FlowStore.ts"
import { TestRunner } from "./flows/TestRunner.ts"
import { Gone } from "./gone/Gone.ts"
import { ConsoleOnlyThroughHome, ConsoleRelayLive } from "./home/ConsoleRelay.ts"
import { Devices } from "./home/Devices.ts"
import { HomeLink } from "./home/HomeLink.ts"
import { HomeReads } from "./home/HomeReads.ts"
import { HomeTime } from "./home/HomeTime.ts"
import { AnswersInLanguage } from "./http/AnswersInLanguage.ts"
import { IntegrationsLive } from "./integrations/All.ts"
import { Hub } from "./integrations/Hub.ts"
import { Journal } from "./journal/Journal.ts"
import { AddedToPick } from "./library/AddedToPick.ts"
import { DeleteTitle } from "./library/DeleteTitle.ts"
import { Library } from "./library/Library.ts"
import { TitleSubtitles } from "./library/TitleSubtitles.ts"
import { Playbacks } from "./playbacks/Playbacks.ts"
import { Channels } from "./push/Channels.ts"
import { Notifier } from "./push/Notifier.ts"
import { TodaysReleases } from "./releases/TodaysReleases.ts"
import { Requests } from "./requests/Requests.ts"
import { SeerrLists } from "./seerrLists/SeerrLists.ts"
import { Machine } from "./services/Machine.ts"
import { Restart } from "./services/Restart.ts"
import { Services } from "./services/Services.ts"
import { TransferReadings } from "./services/TransferReadings.ts"
import { Transfers } from "./services/Transfers.ts"
import { Spotted } from "./spotted/Spotted.ts"
import { WatchedShares } from "./spotted/WatchedShares.ts"
import { DiskReadings } from "./storage/DiskReadings.ts"
import { FinishedTorrents } from "./storage/FinishedTorrents.ts"
import { FreeUpSpace } from "./storage/FreeUpSpace.ts"
import { Storage } from "./storage/Storage.ts"
import { Suggestions } from "./suggestions/Suggestions.ts"
import { RatioReadings } from "./trackers/RatioReadings.ts"
import { ShownSpaceBack } from "./upcoming/ShownSpaceBack.ts"
import { Upcoming } from "./upcoming/Upcoming.ts"

const HomeData = FlowStore.layer.pipe(
  Layer.provideMerge(Devices.layer),
  Layer.provideMerge(Layer.mergeAll(HomeLink.documents, HomeReads.layer)),
  Layer.provideMerge(Journal.layer)
)

/**
 * One home's services, on its own link (`HomeLink`): its stores, its engine and Hub, its journal, its disk, ratio, transfer and machine readings.
 * What all homes share comes from outside: the APNs key (`Apns`), the public access, the server's facts.
 */
export const HomeServices = Layer.mergeAll(
  ActionRunner.layer,
  // The Seerr lists and the collections say which of their titles wait for approval: the requests' own list.
  Layer.mergeAll(SeerrLists.layer, Collections.layer).pipe(Layer.provideMerge(Requests.layer)),
  Suggestions.layer,
  AlertActions.layer,
  Playbacks.layer,
  RatioReadings.layer,
  // After the Hub: a Share just sent is watched at once.
  Spotted.layer
)
  .pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Hub.layer,
        TestRunner.layer,
        Library.layer,
        DeleteTitle.layer,
        TitleSubtitles.layer,
        Storage.layer,
        FreeUpSpace.layer,
        Upcoming.layer,
        TodaysReleases.layer,
        Services.layer,
        Transfers.layer
      )
    ),
    // Upcoming's planned deletions and stuck removals are the To fix list's.
    Layer.provideMerge(Fixes.layer),
    Layer.provideMerge(Layer.mergeAll(Notifier.layer, Alerts.layer, Gone.layer, FixNotices.layer)),
    Layer.provideMerge(Layer.mergeAll(Activities.layer, Channels.layer)),
    Layer.provideMerge(IntegrationsLive),
    Layer.provideMerge(
      Layer.mergeAll(
        DiskReadings.layer,
        TransferReadings.layer,
        Machine.layer,
        Restart.layer,
        ShownSpaceBack.layer,
        FinishedTorrents.layer,
        AddedToPick.layer,
        WatchedShares.layer
      )
    ),
    Layer.provideMerge(HomeTime.layer),
    Layer.provideMerge(HomeData)
  )

/**
 * One home's routes: the whole API, and the console requests its Quai Home relays, each answered in the language
 * its request asks for.
 */
export const HomeRoutes = Layer.mergeAll(ApiLive, ConsoleRelayLive, AnswersInLanguage).pipe(
  Layer.provideMerge(HomeServices)
)

/** One home's app, as `Homes` builds it for each home: its routes, the console only through Quai Home. */
export const HomeApp = Layer.mergeAll(HomeRoutes, ConsoleOnlyThroughHome)
