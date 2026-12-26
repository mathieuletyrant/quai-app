import { type ConnectionSettings, inLanguage, say } from "@quai/api"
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
 * Checks access headers given one by one: a name HTTP takes and neither Quai nor HTTP owns, once, with a
 * value a header can carry. What can't be used comes back as a sentence that names the entry, never a value: a said
 * text, for the console.
 */
export const checkAccessHeaders = (
  entries: ReadonlyArray<{ readonly name: string; readonly value: string }>
): ReadonlyArray<AccessHeader> | string => {
  const headers: Array<AccessHeader> = []
  const seen = new Set<string>()
  for (const [index, entry] of entries.entries()) {
    const name = entry.name.trim()
    const value = entry.value.trim()
    if (!tokenPattern.test(name)) {
      return say({
        en: `entry ${index + 1} has no valid header name`,
        fr: `l'entrée ${index + 1} n'a pas de nom d'en-tête valide`
      })
    }
    if (reserved.has(name.toLowerCase())) {
      return say({
        en: `${name} can't be set: Quai or HTTP itself sets it`,
        fr: `${name} ne peut pas être défini\u00a0: Quai ou HTTP lui-même le définit`
      })
    }
    if (seen.has(name.toLowerCase())) return say({ en: `${name} is given twice`, fr: `${name} est donné deux fois` })
    if (!valuePattern.test(value)) {
      return say({
        en: `${name} has an empty value or one with characters a header can't carry`,
        fr: `${name} a une valeur vide ou qui contient des caractères qu'un en-tête ne peut pas porter`
      })
    }
    seen.add(name.toLowerCase())
    headers.push({ name, value: Redacted.make(value) })
  }
  return headers
}

/**
 * Reads access headers written in one line: `Name: value` pairs separated by `;` or line breaks, e.g.
 * `CF-Access-Client-Id: abc.access; CF-Access-Client-Secret: def`. A value can't hold a `;`.
 */
export const readAccessHeaders = (text: string): ReadonlyArray<AccessHeader> | string => {
  const entries = text.split(/[;\r\n]/).map((entry) => entry.trim()).filter((entry) => entry !== "")
  const pairs: Array<{ readonly name: string; readonly value: string }> = []
  for (const [index, entry] of entries.entries()) {
    const colon = entry.indexOf(":")
    if (colon === -1) {
      return say({
        en: `entry ${index + 1} isn't "Name: value"`,
        fr: `l'entrée ${index + 1} n'est pas «\u00a0Name: value\u00a0»`
      })
    }
    pairs.push({ name: entry.slice(0, colon), value: entry.slice(colon + 1) })
  }
  return checkAccessHeaders(pairs)
}

/**
 * The access headers an environment variable holds. `variable` is where they are set (Quai Cloud's, or a
 * service's `QUAI_<SERVICE>_HEADERS` on Quai Home): what can't be read fails with its name, in English: Quai Home and
 * Quai Cloud print it when they start, where no one's language is known.
 */
export const parseAccessHeaders = (
  text: string,
  variable = "QUAI_CLOUD_PUBLIC_HEADERS"
): Effect.Effect<ReadonlyArray<AccessHeader>, InvalidAccessHeaders> => {
  const read = readAccessHeaders(text)
  return typeof read === "string"
    ? Effect.fail(new InvalidAccessHeaders({ message: `${variable}: ${inLanguage(read, "en")}` }))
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
