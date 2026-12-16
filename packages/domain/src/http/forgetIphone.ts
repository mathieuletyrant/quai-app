import type { DeviceId } from "@quai/api"
import { Effect } from "effect"
import { FlowStore } from "../flows/FlowStore.ts"
import { Devices } from "../home/Devices.ts"
import { Channels } from "../push/Channels.ts"

/**
 * An iPhone the home forgets, removed from the console or disconnecting by itself: its Live
 * Activities' channels close, and its flows go with it. Nothing is pushed to it any more. False
 * when the home has no such iPhone.
 */
export const makeForgetIphone = Effect.gen(function*() {
  const devices = yield* Devices
  const channels = yield* Channels
  const flows = yield* FlowStore
  return (id: DeviceId) =>
    Effect.gen(function*() {
      yield* channels.closeAllOf(id)
      if (!(yield* devices.remove(id))) return false
      yield* flows.forget(id)
      return true
    })
})
