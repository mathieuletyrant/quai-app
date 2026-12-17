import { DeviceAuth } from "@quai/api"
import { signatureHeadersOf } from "@quai/domain/home/RequestSignature.ts"
import { Clock, Effect } from "effect"
import { HttpClientRequest, UrlParams } from "effect/http"
import { HttpApiMiddleware } from "effect/http-api"
import type { KeyObject } from "node:crypto"

/** The body a request carries, as text: what its signature covers. */
const bodyOf = (request: HttpClientRequest.HttpClientRequest) =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""

let nonces = 0

/** How an iPhone signs: its clock, a nonce of its own, its key. `change` is what happens on the way. */
export interface Signing {
  readonly privateKey: KeyObject
  readonly clock?: number
  readonly nonce?: string
  readonly change?: (signed: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest
}

/** The iPhone's side: its token, and, with a key, the three headers that sign the request. */
export const iPhoneAuth = (token: string, signing?: Signing) =>
  HttpApiMiddleware.layerClient(DeviceAuth, ({ request, next }) =>
    Effect.gen(function*() {
      const authorized = HttpClientRequest.bearerToken(request, token)
      if (signing === undefined) return yield* next(authorized)
      const query = UrlParams.toString(request.urlParams)
      const headers = signatureHeadersOf(signing.privateKey, {
        method: request.method,
        path: query === "" ? request.url : `${request.url}?${query}`,
        body: bodyOf(request),
        time: signing.clock ?? (yield* Clock.currentTimeMillis),
        nonce: signing.nonce ?? `n${++nonces}`
      })
      const signed = HttpClientRequest.setHeaders(authorized, headers)
      return yield* next(signing.change?.(signed) ?? signed)
    }))
