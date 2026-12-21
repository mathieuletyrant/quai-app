import type { RelayedAnswer, RelayedRequest } from "@quai/domain/home/ConsoleRelay.ts"
import { Effect } from "effect"
import { gzip } from "node:zlib"

/** Under it, a body isn't worth compressing: the base64 and the work cost more than they save. */
export const compressedFromBytes = 1024

const acceptsGzip = (request: RelayedRequest) =>
  (request.headers?.["accept-encoding"] ?? "").split(",").some((coding) => {
    const [name, ...parameters] = coding.split(";").map((part) => part.trim().toLowerCase())
    return name === "gzip" && !parameters.some((parameter) => /^q=0(\.0*)?$/.test(parameter))
  })

/**
 * The answer to one of the app's requests as it crosses the link to Quai Cloud: compressed when the
 * app accepts gzip and the body is worth it (a large library is a fifth of its size), so that the
 * link, then Quai Cloud, carry the fewest bytes. The Cloud passes them on without reading them.
 */
export const compressed = (request: RelayedRequest, answer: RelayedAnswer): Effect.Effect<RelayedAnswer> =>
  answer.encoding !== undefined || Buffer.byteLength(answer.body) < compressedFromBytes || !acceptsGzip(request)
    ? Effect.succeed(answer)
    : Effect.callback<RelayedAnswer>((resume) =>
      gzip(answer.body, (error, bytes) =>
        // Not compressed is still an answer.
        resume(
          Effect.succeed(error === null ? { ...answer, encoding: "gzip", body: bytes.toString("base64") } : answer)
        ))
    )
