import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"

/** What the machine takes and sends on its network, in bytes per second. */
export const MachineNetwork = Schema.Struct({
  down: Schema.Finite,
  up: Schema.Finite
}).annotate({ identifier: "MachineNetwork" })
export type MachineNetwork = typeof MachineNetwork.Type

/** The machine now. */
export const MachineNow = Schema.Struct({
  /** The share of its processor in use, every core's together: 0 to 1. */
  cpu: Schema.Finite,
  memory: Schema.Struct({ usedBytes: Schema.Finite, totalBytes: Schema.Finite }),
  /** The processor's, in degrees Celsius. Absent on a machine that says none (a virtual one). */
  temperature: Schema.optionalKey(Schema.Finite),
  /** Absent while Quai Home isn't given the machine's network counters. */
  network: Schema.optionalKey(MachineNetwork)
}).annotate({ identifier: "MachineNow" })
export type MachineNow = typeof MachineNow.Type

/** One hour of the **Machine readings** (GLOSSARY): its average. */
export const MachineHour = Schema.Struct({
  /** Epoch milliseconds the hour starts. */
  at: Schema.Finite,
  /** 0 to 1. */
  cpu: Schema.Finite,
  /** The share of the memory in use: 0 to 1. */
  memory: Schema.Finite,
  /** The processor's, in degrees Celsius. */
  temperature: Schema.optionalKey(Schema.Finite),
  network: Schema.optionalKey(MachineNetwork)
}).annotate({ identifier: "MachineHour" })
export type MachineHour = typeof MachineHour.Type

/** The Home's Machine tile (GLOSSARY): the machine Quai Home runs on. */
export const Machine = Schema.Struct({
  /** Absent when Quai Home can't read its machine: no tile. */
  now: Schema.optionalKey(MachineNow),
  /** The last 24 hours, oldest first: only the hours something was kept for. */
  hours: Schema.Array(MachineHour)
}).annotate({ identifier: "Machine" })
export type Machine = typeof Machine.Type

/** The app's Machine tile, followed: asked every few seconds while it is shown. */
export class MachineGroup extends HttpApiGroup.make("machine")
  .add(
    HttpApiEndpoint.get("machine", "/machine", { success: Machine })
      .annotate(OpenApi.Identifier, "getMachine")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
