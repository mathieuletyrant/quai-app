import { HttpApi } from "effect/http-api"
import { AlertsGroup } from "./Alerts.ts"
import { ConnectionGroup, ConsoleGroup, DevicesGroup, FlowsGroup, PushGroup } from "./Devices.ts"
import { FixesGroup } from "./Fixes.ts"
import { ConsoleJournalGroup, JournalGroup } from "./Journal.ts"
import { LibraryGroup } from "./Library.ts"
import { ReportGroup } from "./Report.ts"
import { RequestsGroup } from "./Requests.ts"
import { SeerrListsGroup } from "./SeerrLists.ts"
import { ServicesTileGroup } from "./Services.ts"
import { SpottedGroup } from "./Spotted.ts"
import { StorageGroup } from "./Storage.ts"
import { SystemGroup } from "./System.ts"
import { TrackersGroup } from "./Trackers.ts"
import { TransfersGroup } from "./Transfers.ts"
import { UpcomingGroup } from "./Upcoming.ts"

export * from "./Activity.ts"
export * from "./Alerts.ts"
export * from "./AppReads.ts"
export * from "./Catalog.ts"
export * from "./Devices.ts"
export * from "./Fixes.ts"
export * as HomeProtocol from "./Home.ts"
export * from "./Journal.ts"
export * from "./Language.ts"
export * from "./Library.ts"
export * from "./Releases.ts"
export * from "./Report.ts"
export * from "./Requests.ts"
export * as RequestSignature from "./RequestSignature.ts"
export * from "./SeedingTorrent.ts"
export * from "./SeerrLists.ts"
export * from "./Service.ts"
export * from "./Services.ts"
export * from "./Spotted.ts"
export * from "./Storage.ts"
export * from "./System.ts"
export * from "./Texts.ts"
export * from "./Title.ts"
export * from "./Trackers.ts"
export * from "./Transfers.ts"
export * from "./Upcoming.ts"

/** The single contract: implemented by apps/cloud, imported by apps/console, exported as OpenAPI for apps/ios. */
export class QuaiApi
  extends HttpApi.make("quai").add(SystemGroup).add(DevicesGroup).add(LibraryGroup).add(StorageGroup).add(FixesGroup)
    .add(RequestsGroup)
    .add(UpcomingGroup).add(ConsoleGroup).add(PushGroup).add(ConnectionGroup).add(FlowsGroup).add(ConsoleJournalGroup)
    .add(JournalGroup).add(AlertsGroup).add(ServicesTileGroup).add(TrackersGroup).add(TransfersGroup)
    .add(ReportGroup).add(SpottedGroup).add(SeerrListsGroup)
{}
export * from "./HomeConsole.ts"
