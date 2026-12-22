import type { ConnectionSettings } from "@quai/api"
import { Context, Data, Effect, Option, Redacted } from "effect"

/** A header a reverse proxy requires, in front of Quai Cloud or of a service: the value is a secret. */
export interface AccessHeader {
  readonly name: string
  readonly value: Redacted.Redacted<string>
}

/** Access headers that can't be used: the message names their variable and the entry, never a value. */
export class InvalidAccessHeaders extends Data.TaggedError("InvalidAccessHeaders")<{
  readonly message: string
}> {}

/** RFC 7230 `token`: what a header name may be made of. */
const tokenPattern = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
/** Visible ASCII, spaces and tabs: no line breaks, nothing a proxy would refuse. */
const valuePattern = /^[\t\x20-\x7E]+$/

/**
 * Headers the app or the HTTP stack owns, or that would break the request: the device token is
 * `Authorization: Bearer`, URLSession refuses the reserved ones, and hop-by-hop headers never
 * reach the proxy as sent.
 */
const reserved = new Set([
  "authorization",
  "proxy-authorization",
  "proxy-authenticate",
  "www-authenticate",
  "host",
  "content-type",
  "content-length",
  "cookie",
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "expect"
])

/**
 * Reads access headers as typed: `Name: value` pairs separated by `;` or line breaks, e.g.
 * `CF-Access-Client-Id: abc.access; CF-Access-Client-Secret: def`. A value can't hold a `;`.
 * What can't be read comes back as a sentence that names the entry, never a value.
 */
export const readAccessHeaders = (text: string): ReadonlyArray<AccessHeader> | string => {
  const entries = text.split(/[;\r\n]/).map((entry) => entry.trim()).filter((entry) => entry !== "")
  const headers: Array<AccessHeader> = []
  const seen = new Set<string>()
  for (const [index, entry] of entries.entries()) {
    const colon = entry.indexOf(":")
    if (colon === -1) return `entry ${index + 1} isn't "Name: value"`
    const name = entry.slice(0, colon).trim()
    const value = entry.slice(colon + 1).trim()
    if (!tokenPattern.test(name)) return `entry ${index + 1} has no valid header name`
    if (reserved.has(name.toLowerCase())) return `${name} can't be set: Quai or HTTP itself sets it`
    if (seen.has(name.toLowerCase())) return `${name} is given twice`
    if (!valuePattern.test(value)) return `${name} has an empty value or one with characters a header can't carry`
    seen.add(name.toLowerCase())
    headers.push({ name, value: Redacted.make(value) })
  }
  return headers
}

/**
 * The access headers an environment variable holds. `variable` is where they are set (Quai Cloud's, or a
 * service's `QUAI_<SERVICE>_HEADERS` on Quai Home): what can't be read fails with its name.
 */
export const parseAccessHeaders = (
  text: string,
  variable = "QUAI_CLOUD_PUBLIC_HEADERS"
): Effect.Effect<ReadonlyArray<AccessHeader>, InvalidAccessHeaders> => {
  const read = readAccessHeaders(text)
  return typeof read === "string"
    ? Effect.fail(new InvalidAccessHeaders({ message: `${variable}: ${read}` }))
    : Effect.succeed(read)
}

/**
 * How the app reaches Quai Cloud from outside: its public URL, and the access headers a reverse
 * proxy in front of it requires. Both go into the pairing QR code. Quai Cloud reads them from its
 * environment (`PublicAccessLive`). Quai Home's console has its own, `QUAI_CONSOLE_PUBLIC_URL`, set on Quai Home.
 */
export class PublicAccess extends Context.Service<PublicAccess, {
  readonly url: Option.Option<string>
  readonly headers: ReadonlyArray<AccessHeader>
  /** What the console shows: the header names, never their values. */
  readonly settings: ConnectionSettings
}>()("quai/PublicAccess") {
  static readonly make = (url: Option.Option<string>, headers: ReadonlyArray<AccessHeader>) => ({
    url,
    headers,
    settings: {
      ...Option.match(url, { onNone: () => ({}), onSome: (publicUrl) => ({ publicUrl }) }),
      accessHeaderNames: headers.map((header) => header.name)
    }
  })
}
