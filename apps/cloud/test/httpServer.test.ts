import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol } from "@quai/api"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Socket } from "effect/socket"
import { httpServerLayer } from "../src/HttpServer.ts"

/** Echos one message, so the transport can be tested without a home's handshake. */
const EchoRoute = HttpRouter.use((router) =>
  Effect.gen(function*() {
    yield* router.add(
      "GET",
      "/home",
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const socket = yield* request.upgrade
        const pull = yield* Socket.readerString(socket)
        const writer = yield* socket.writer
        yield* Effect.forever(Effect.flatMap(pull, (frames) => Effect.forEach(frames, (frame) => writer.write(frame))))
        return HttpServerResponse.empty()
      })
    )
  })
)

const server = HttpRouter.serve(EchoRoute, { disableLogger: true }).pipe(Layer.provideMerge(httpServerLayer(0)))

type Exchange = { readonly _tag: "Message"; readonly body: string } | { readonly _tag: "Close"; readonly code: number }

/** Sends one text message and reports the first answer: an echo or the connection's close. */
const exchange = (body: string) =>
  Effect.gen(function*() {
    const url = yield* HttpServer.addressFormattedWith((address) =>
      Effect.succeed(`${address.replace(/^http/, "ws")}/home`)
    )
    return yield* Effect.callback<Exchange>((resume) => {
      const socket = new WebSocket(url)
      socket.addEventListener("open", () => socket.send(body), { once: true })
      socket.addEventListener("message", (event) => {
        resume(Effect.succeed({ _tag: "Message", body: String(event.data) }))
        socket.close()
      }, { once: true })
      socket.addEventListener("close", (event) => resume(Effect.succeed({ _tag: "Close", code: event.code })), {
        once: true
      })
      return Effect.sync(() => socket.close())
    }).pipe(
      Effect.timeoutOrElse({
        duration: 10_000,
        orElse: () => Effect.die(new Error("the WebSocket didn't answer"))
      })
    )
  })

describe("the home link's HTTP server", () => {
  it.live("accepts a message at its byte limit and refuses a larger one before authentication", () =>
    Effect.gen(function*() {
      const atLimit = yield* exchange("x".repeat(HomeProtocol.maxMessageBytes))
      expect(atLimit._tag).toBe("Message")
      if (atLimit._tag === "Message") expect(Buffer.byteLength(atLimit.body)).toBe(HomeProtocol.maxMessageBytes)

      const over = yield* exchange("x".repeat(HomeProtocol.maxMessageBytes + 1))
      expect(over._tag).toBe("Close")
      if (over._tag === "Close") expect(over.code).toBe(1009)
    }).pipe(Effect.provide(server)))
})
