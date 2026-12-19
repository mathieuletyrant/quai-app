import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth } from "./Devices.ts"
import { JournalEntry } from "./Journal.ts"

/**
 * One line of Quai Home's logs: what its container prints (`docker logs`), not the journal. Its
 * secrets (the services' keys and logins, the console's password, a token in an address) are
 * taken out before it leaves Quai Home.
 */
export const HomeLogLine = Schema.Struct({
  /** Epoch milliseconds. */
  at: Schema.Finite,
  /** Effect's level: `Info`, `Warn`, `Error`, `Fatal`, `Debug`. */
  level: Schema.String,
  /** The message, then the cause with its stack trace when there is one. */
  text: Schema.String
}).annotate({ identifier: "HomeLogLine" })
export type HomeLogLine = typeof HomeLogLine.Type

/**
 * Quai Home's part of a report: its version, its last log lines and the journal's last page, every
 * kind (the app's own journal shows only some). Read by the app when the user shares a report.
 */
export const HomeReport = Schema.Struct({
  version: Schema.String,
  uptimeSeconds: Schema.Finite,
  /** Oldest first, the last ones Quai Home kept in memory since it started. */
  logs: Schema.Array(HomeLogLine),
  /** Newest first, as the journal reads. */
  journal: Schema.Array(JournalEntry)
}).annotate({ identifier: "HomeReport" })
export type HomeReport = typeof HomeReport.Type

/** The report's part only Quai Home has, behind the iPhone's token. */
export class ReportGroup extends HttpApiGroup.make("report")
  .add(
    HttpApiEndpoint.get("homeReport", "/report", { success: HomeReport }).annotate(OpenApi.Identifier, "getHomeReport")
  )
  .middleware(DeviceAuth)
  .prefix("/api")
{}
