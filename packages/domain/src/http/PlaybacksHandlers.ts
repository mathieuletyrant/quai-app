import { QuaiApi } from "@quai/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Playbacks } from "../playbacks/Playbacks.ts"

/** What plays in the home, `/api/playbacks`, behind the iPhone's token. */
export const PlaybacksHandlers = HttpApiBuilder.group(QuaiApi, "playbacks", (handlers) =>
  Effect.gen(function*() {
    const playbacks = yield* Playbacks
    return handlers
      .handle("list", () => playbacks.all)
      .handle("press", ({ payload }) => playbacks.press(payload.key, payload.action))
  }))
