import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Machine } from "../services/Machine.ts"
import { AppReads, readableMachine } from "./AppReads.ts"

/** The Home's Machine tile, `/api/machine`, behind the iPhone's token. */
export const MachineHandlers = HttpApiBuilder.group(QuaiApi, "machine", (handlers) =>
  Effect.gen(function*() {
    const machine = yield* Machine
    return handlers.handle("machine", () =>
      Effect.gen(function*() {
        return readableMachine(yield* AppReads, yield* machine.read)
      }))
  }))
