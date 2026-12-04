import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

/**
 * A newer Quai Home than the one running is out: its version. Quai Home and Quai Cloud are released
 * together, so it is the version of the Quai Cloud that last welcomed the home, when that is newer.
 */
export const HomeUpdate = Schema.Struct({
  version: Schema.String
}).annotate({ identifier: "HomeUpdate" })
export type HomeUpdate = typeof HomeUpdate.Type

/**
 * Whoever answers is up: Quai Cloud itself when the request names no home, else the home's Quai
 * Home, which also says the version of the Cloud it is linked to and the update it can take.
 */
export const Health = Schema.Struct({
  status: Schema.Literal("ok"),
  version: Schema.String,
  uptimeSeconds: Schema.Finite,
  /** Quai Home only: the version of the Quai Cloud that last welcomed it. */
  cloudVersion: Schema.optionalKey(Schema.String),
  /** Quai Home only: a newer Quai Home is out. */
  update: Schema.optionalKey(HomeUpdate)
}).annotate({ identifier: "Health" })
export type Health = typeof Health.Type

export class SystemGroup extends HttpApiGroup.make("system")
  .add(HttpApiEndpoint.get("health", "/health", { success: Health }).annotate(OpenApi.Identifier, "getHealth"))
  .prefix("/api")
{}
