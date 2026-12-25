import { Schema } from "effect"
import type { Read } from "../home/HomeReads.ts"

/**
 * Spotarr: the title behind a link (GLOSSARY: Spotted). It speaks Connect-RPC: every call is a POST
 * of JSON to one path per method, read like a GET by its path and body. It takes its API token.
 */
const service = "spotarr"

/** The path of one of its methods. */
export const rpcPath = (method: string) => `/api/spotarr.v1.SpotarrService/${method}`

/** `GetStatus`: its version. It needs the token, and says nothing secret. */
export const SpotarrStatus = Schema.Struct({ version: Schema.String })

export const spotarrStatusRead: Read<typeof SpotarrStatus.Type> & { readonly body: unknown } = {
  service,
  path: rpcPath("GetStatus"),
  body: {},
  schema: SpotarrStatus
}
