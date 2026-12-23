import { NodeHttpServer } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { createServer } from "node:http"

/**
 * The largest message the home link carries, twice the reference home's uncompressed Library answer (about
 * 4 MiB), in place of `ws`'s 100 MiB default: a peer that hasn't proved its key is held to it too.
 */
export const maxHomeMessageBytes = 8 * 1024 * 1024

/** The Cloud's HTTP server, on `port`, with its home link's messages bounded before the handshake. */
export const httpServerLayer = (port: number) =>
  NodeHttpServer.layer(createServer, { port, websocket: { maxPayload: maxHomeMessageBytes } })

/** The Cloud's HTTP server, on `QUAI_PORT`. */
export const HttpLive = Layer.unwrap(
  Effect.gen(function*() {
    const port = yield* Config.Port("QUAI_PORT").pipe(Config.withDefault(8787))
    return httpServerLayer(port)
  })
)
