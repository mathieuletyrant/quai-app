import { appReadsHeader, CurrentDevice, DeviceAuth, InvalidSignature, RequestSignature } from "@quai/api"
import { Clock, Effect, Layer, Option, Redacted } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiError } from "effect/http-api"
import { Devices } from "../home/Devices.ts"
import { answerKeptMs, AnswersKeptFor, HomeReads, ReadSince, screenAnswerKeptMs } from "../home/HomeReads.ts"
import { makeNonces, problemMessages, signatureProblem } from "../home/RequestSignature.ts"
import { AppReads, appReadsOf } from "./AppReads.ts"

/** The request's body as it was sent, to check its signature; none for a GET. */
const bodyOf = (request: HttpServerRequest.HttpServerRequest) =>
  request.method === "GET" || request.method === "HEAD"
    ? Effect.succeed("")
    : Effect.orElseSucceed(request.text, () => "")

/** A pull, as every list's route says it in its query: `read=now`. */
export const isPull = (url: string) => {
  const query = url.indexOf("?")
  return query !== -1 && new URLSearchParams(url.slice(query + 1)).get("read") === "now"
}

/**
 * Checks the iPhone's token against the paired iPhones of the home (a hash, never the token), and,
 * for an iPhone paired with a device key, that it signed this request, now, and for the first time:
 * what carries the request, Quai Cloud, can't make one or play one again. An iPhone paired
 * without a key is known by its token alone, until it is paired again.
 */
export const DeviceAuthLive = Layer.effect(
  DeviceAuth,
  Effect.gen(function*() {
    const devices = yield* Devices
    const reads = yield* HomeReads
    const nonces = makeNonces()
    const signed = (deviceKey: string) =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const problem = signatureProblem(
          deviceKey,
          {
            method: request.method,
            path: request.url,
            body: yield* bodyOf(request),
            time: request.headers[RequestSignature.signatureHeaders.time],
            nonce: request.headers[RequestSignature.signatureHeaders.nonce],
            signature: request.headers[RequestSignature.signatureHeaders.signature]
          },
          yield* Clock.currentTimeMillis,
          nonces
        )
        if (problem !== undefined) {
          return yield* Effect.fail(new InvalidSignature({ message: problemMessages[problem] }))
        }
      })
    return {
      bearer: (httpEffect, { credential }) =>
        Effect.gen(function*() {
          const device = yield* devices.authenticate(Redacted.value(credential))
          if (Option.isNone(device)) return yield* Effect.fail(new HttpApiError.Unauthorized())
          if (device.value.deviceKey !== null) yield* signed(device.value.deviceKey)
          const request = yield* HttpServerRequest.HttpServerRequest
          const pulledAt = isPull(request.url) ? yield* reads.readSoFar : null
          return yield* httpEffect.pipe(
            Effect.provideService(CurrentDevice, {
              id: device.value.id,
              name: device.value.name,
              signs: device.value.deviceKey !== null
            }),
            Effect.provideService(AppReads, appReadsOf(request.headers[appReadsHeader])),
            // A screen may show what was read within the minute; what acts reads again.
            Effect.provideService(AnswersKeptFor, request.method === "GET" ? screenAnswerKeptMs : answerKeptMs),
            // A pull, whichever list it is for, reads the services anew: said once, here.
            Effect.provideService(ReadSince, pulledAt)
          )
        })
    }
  })
)
