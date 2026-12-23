import { NodeHttpServer } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { createServer } from "node:http"

/**
 * The largest message the home link carries. The reference home's uncompressed Library answer is about
 * 4 MiB: this leaves headroom without leaving `ws`'s 100 MiB default to peers that haven't proved their key.
 */
export const maxHomeMessageBytes = 16 * 1024 * 1024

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
