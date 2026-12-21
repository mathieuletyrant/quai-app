import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { DownloadClientService } from "./Service.ts"

/** What the download clients take and send now, in bytes per second. */
export const TransferSpeeds = Schema.Struct({
  down: Schema.Finite,
  up: Schema.Finite
}).annotate({ identifier: "TransferSpeeds" })
export type TransferSpeeds = typeof TransferSpeeds.Type

/**
 * The Home's Transfers tile (GLOSSARY): the speeds of the home's download clients, read now. With
 * neither speeds nor a client that didn't answer, the home has no download client: no tile.
 */
export const Transfers = Schema.Struct({
  /** Those of every download client that answered, added up. Absent when none did. */
  speeds: Schema.optionalKey(TransferSpeeds),
  /** The download clients Quai Home reaches that didn't answer. */
  notAnswering: Schema.Array(DownloadClientService)
}).annotate({ identifier: "Transfers" })
export type Transfers = typeof Transfers.Type

/** The app's Transfers tile, which it follows: asked every few seconds while the Home is shown. */
export class TransfersGroup extends HttpApiGroup.make("transfers")
  .add(
    HttpApiEndpoint.get("transfers", "/transfers", { success: Transfers })
      .annotate(OpenApi.Identifier, "getTransfers")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
