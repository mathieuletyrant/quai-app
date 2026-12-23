import { NodeHttpServer } from "@effect/platform-node"
import { HomeProtocol } from "@quai/api"
import { Config, Effect, Layer } from "effect"
import { createServer } from "node:http"

/**
 * The Cloud's HTTP server, on `port`. Its home link's messages are bounded in place of `ws`'s 100 MiB
 * default: a peer that hasn't proved its key is held to it too.
 */
export const httpServerLayer = (port: number) =>
  NodeHttpServer.layer(createServer, { port, websocket: { maxPayload: HomeProtocol.maxMessageBytes } })

/** The Cloud's HTTP server, on `QUAI_PORT`. */
export const HttpLive = Layer.unwrap(
  Effect.gen(function*() {
    const port = yield* Config.Port("QUAI_PORT").pipe(Config.withDefault(8787))
    return httpServerLayer(port)
  })
)
