import type { Apns, ApnsError, ApnsRequest } from "@quai/domain/push/Apns.ts"
import { Effect } from "effect"
import * as http2 from "node:http2"
import type { AddressInfo } from "node:net"

export interface ApnsHit {
  readonly path: string
  readonly headers: http2.IncomingHttpHeaders
  readonly body: any
}

/**
 * A local cleartext HTTP/2 server that answers like APNs, its channel management included, and
 * records every request. Tokens starting with "dead" get 410 Unregistered; tokens starting with
 * "silent" never get an answer. Channels it opens are `ch-1`, `ch-2`…; a broadcast or a close on a
 * channel it doesn't hold open gets 400 ChannelNotRegistered. `connections` counts the HTTP/2
 * sessions clients opened.
 */
export const fakeApns = Effect.acquireRelease(
  Effect.callback<{
    url: string
    hits: Array<ApnsHit>
    connections: () => number
    /** The channels open now. */
    channels: Set<string>
    server: http2.Http2Server
  }>(
    (resume) => {
      const hits: Array<ApnsHit> = []
      const channels = new Set<string>()
      let opened = 0
      let connections = 0
      const server = http2.createServer()
      server.on("session", () => connections++)
      server.on("stream", (stream: http2.ServerHttp2Stream, headers) => {
        let body = ""
        stream.setEncoding("utf8")
        stream.on("data", (chunk: string) => (body += chunk))
        stream.on("end", () => {
          const path = String(headers[":path"])
          hits.push({ path, headers, body: body === "" ? null : JSON.parse(body) })
          if (path.includes("/silent")) return
          const channel = String(headers["apns-channel-id"] ?? "")
          if (path.endsWith("/channels") && headers[":method"] === "POST") {
            const id = `ch-${++opened}`
            channels.add(id)
            stream.respond({ ":status": 201, "apns-channel-id": id })
            stream.end()
          } else if ((path.endsWith("/channels") || path.includes("/broadcasts/")) && !channels.has(channel)) {
            stream.respond({ ":status": 400 })
            stream.end(JSON.stringify({ reason: "ChannelNotRegistered" }))
          } else if (path.endsWith("/channels")) {
            channels.delete(channel)
            stream.respond({ ":status": 204 })
            stream.end()
          } else if (path.includes("/dead")) {
            stream.respond({ ":status": 410 })
            stream.end(JSON.stringify({ reason: "Unregistered", timestamp: 0 }))
          } else {
            stream.respond({ ":status": 200, "apns-id": "x" })
            stream.end()
          }
        })
      })
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo
        resume(
          Effect.succeed({ url: `http://127.0.0.1:${port}`, hits, connections: () => connections, channels, server })
        )
      })
    }
  ),
  ({ server }) => Effect.callback<void>((resume) => void server.close(() => resume(Effect.void)))
)

/**
 * An APNs in memory, for tests that look at notifications: each push lands in `sent`, `refuse`
 * answers for Apple (a reason, and the push fails with it). Live Activities' channels open as
 * `ch-1`, `ch-2`…; broadcasts and closes are taken and forgotten.
 */
export const memoryApns = (
  sent: Array<ApnsRequest>,
  refuse: (request: ApnsRequest) => ApnsError | undefined = () => undefined
): Apns["Service"] => {
  let opened = 0
  return {
    configured: Effect.succeed(true),
    settings: { configured: true, topic: "com.mathieuletyrant.quai" },
    send: (request) =>
      Effect.suspend(() => {
        // Apple shows a push as it is sent: its texts are in the iPhone's language by now, never in both.
        if (JSON.stringify(request.body).includes("\\u0001")) throw new Error("a push left in two languages")
        sent.push(request)
        const refusal = refuse(request)
        return refusal === undefined ? Effect.void : Effect.fail(refusal)
      }),
    broadcast: () => Effect.void,
    openChannel: () => Effect.sync(() => `ch-${++opened}`),
    closeChannel: () => Effect.void
  }
}
