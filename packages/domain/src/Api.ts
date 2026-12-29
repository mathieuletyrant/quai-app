import { QuaiApi } from "@quai/api"
import { Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { HomeRequiredLive } from "./home/HomeLink.ts"
import { AlertsHandlers } from "./http/AlertsHandlers.ts"
import { ConnectionHandlers } from "./http/ConnectionHandlers.ts"
import { ConsoleHandlers } from "./http/ConsoleHandlers.ts"
import { DeviceAuthLive } from "./http/DeviceAuth.ts"
import { DevicesHandlers } from "./http/DevicesHandlers.ts"
import { FixesHandlers } from "./http/FixesHandlers.ts"
import { FlowsHandlers } from "./http/FlowsHandlers.ts"
import { AppJournalHandlers, JournalHandlers } from "./http/JournalHandlers.ts"
import { LibraryHandlers } from "./http/LibraryHandlers.ts"
import { MachineHandlers } from "./http/MachineHandlers.ts"
import { PlaybacksHandlers } from "./http/PlaybacksHandlers.ts"
import { PushHandlers } from "./http/PushHandlers.ts"
import { RequestsHandlers } from "./http/RequestsHandlers.ts"
import { SeerrListsHandlers } from "./http/SeerrListsHandlers.ts"
import { ServicesHandlers } from "./http/ServicesHandlers.ts"
import { SpottedHandlers } from "./http/SpottedHandlers.ts"
import { StorageHandlers } from "./http/StorageHandlers.ts"
import { ReportHandlers, SystemHandlers } from "./http/SystemHandlers.ts"
import { TrackersHandlers } from "./http/TrackersHandlers.ts"
import { TransfersHandlers } from "./http/TransfersHandlers.ts"
import { UpcomingHandlers } from "./http/UpcomingHandlers.ts"

/** Every route of the contract, with its handlers. Needs the home link, the stores, the engine, the library, the storage, the ratio readings, the To fix list, the requests, the journal and the public access. */
export const ApiLive = HttpApiBuilder.layer(QuaiApi, { openapiPath: "/api/openapi.json" }).pipe(
  Layer.provide([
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
  ]),
  Layer.provide([DeviceAuthLive, HomeRequiredLive])
)
