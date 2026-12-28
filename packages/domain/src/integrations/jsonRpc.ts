import type { HomeProtocol } from "@quai/api"
import type { Schema } from "effect"
import type { Read } from "../home/HomeReads.ts"

/**
 * JSON-RPC, as Deluge's Web UI and NZBGet speak it: every question a POST to one path, `method`
 * with its `params` in the body. Always with its parameters, even none: a body of text alone would
 * go as a form. Its `id` comes back in the answer, as it was sent.
 */
export const jsonRpcBody = (method: string, params: ReadonlyArray<unknown> = [], id: string | number = 1) => ({
  method,
  params,
  id
})

/** A service's reads by JSON-RPC, at its path. Each service reads its own answer: their envelopes differ. */
export const jsonRpcRead =
  (service: HomeProtocol.HomeService, path: string) =>
  <A>(method: string, params: ReadonlyArray<unknown>, schema: Schema.Codec<A, unknown>): Read<A> => ({
    service,
    path,
    body: jsonRpcBody(method, params),
    schema
  })
