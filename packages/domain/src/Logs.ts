import { type HomeLogLine, inLanguage, inLanguageDeep, isSaid } from "@quai/api"
import { Cause, Console, Layer, Logger } from "effect"

/** How many lines Quai Home keeps for a report: enough for the hours before a bug, a few MB at most. */
export const keptLogLines = 2000

/** A line longer than this (a service's whole answer in a cause) is cut: the report stays readable. */
export const maxLogLineLength = 8000

/** What stands where a secret was. */
export const redacted = "<redacted>"

/** A part of a message as text: a string as it is, an error with its stack, anything else as JSON. */
const partText = (part: unknown): string => {
  if (typeof part === "string") return part
  if (part instanceof Error) return part.stack ?? `${part.name}: ${part.message}`
  try {
    return JSON.stringify(part) ?? String(part)
  } catch {
    return String(part)
  }
}

/**
 * A logged part as the logs print it: in English. A text of Quai Home's is in every language until it leaves
 * for someone (`say`), and a log line can hold one: an error's message, a journal line. Anything else is as it was.
 */
export const englishPart = (part: unknown): unknown => {
  if (typeof part === "string") return inLanguage(part, "en")
  if (!isSaid(partText(part)) && !partText(part).includes("\\u0001")) return part
  return part instanceof Error ? inLanguage(partText(part), "en") : inLanguageDeep(part, "en")
}

const printed = (print: (...parts: Array<unknown>) => void) => (...parts: ReadonlyArray<unknown>) =>
  print(...parts.map(englishPart))

/** What Quai Home prints (`docker logs`), every line in English: Effect's loggers print through this console. */
export const EnglishLogs = Layer.succeed(Console.Console, {
  ...globalThis.console,
  debug: printed(globalThis.console.debug),
  error: printed(globalThis.console.error),
  info: printed(globalThis.console.info),
  log: printed(globalThis.console.log),
  warn: printed(globalThis.console.warn)
})

/** A logged message (Effect passes its parts as an array) and its cause, as one text. */
export const logText = (message: unknown, cause: Cause.Cause<unknown>): string => {
  const parts = Array.isArray(message) ? message : [message]
  const text = parts.map((part) => partText(englishPart(part))).join(" ")
  const full = cause.reasons.length > 0 ? `${text}\n${inLanguage(Cause.pretty(cause), "en")}` : text
  return full.length > maxLogLineLength ? `${full.slice(0, maxLogLineLength)}…` : full
}

/**
 * A logger that keeps the last `keep` lines in memory, oldest first, beside the console's: what
 * Quai Home printed lately, for a report. Lost when Quai Home restarts (`docker logs` still has them).
 */
export const recordLogs = (keep: number = keptLogLines) => {
  const lines: Array<HomeLogLine> = []
  const logger = Logger.make(({ cause, date, logLevel, message }) => {
    lines.push({ at: date.getTime(), level: logLevel, text: logText(message, cause) })
    if (lines.length > keep) lines.splice(0, lines.length - keep)
  })
  return { logger, lines: (): ReadonlyArray<HomeLogLine> => [...lines] }
}

// A secret in an address's query (a webhook's token, an *arr's `apikey`, Plex's token).
const secretParameter = /([?&](?:token|api_?key|x-plex-token|password|secret)=)[^&\s"'<>]+/gi
// A login in an address: `http://user:password@host`, up to its last `@`: a password may hold one.
const loginInAddress = /(\/\/)[^/\s:@]+:[^/\s]+@/g
// An Authorization header's value, or a header that carries a key.
const tokenHeader = /((?:Bearer|MediaBrowser Token=)\s*"?)[\w.~+/=-]+/gi
const keyHeader = /((?:x-api-key|x-plex-token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi

/**
 * The text with its secrets taken out: each of `secrets` (the keys and passwords Quai Home holds),
 * wherever it is, and what has the shape of one (a token in an address, a login, an auth header).
 * A secret shorter than 4 characters is left: it would take out parts of words.
 */
export const redact = (text: string, secrets: ReadonlyArray<string>): string => {
  const known = [...new Set(secrets)].filter((secret) => secret.length >= 4).sort((left, right) =>
    right.length - left.length
  )
  const withoutKnown = known.reduce((current, secret) => current.split(secret).join(redacted), text)
  return withoutKnown
    .replace(secretParameter, `$1${redacted}`)
    .replace(loginInAddress, `$1${redacted}@`)
    .replace(tokenHeader, `$1${redacted}`)
    .replace(keyHeader, `$1${redacted}`)
}

// An address up to the next space, without the punctuation that closes the sentence around it.
const address = /\b(?:https?:\/\/|magnet:)\S*[^\s\]).,;:'"]/gi

/**
 * A service's own words, each address in them down to its host: an indexer's error quotes the address it asked,
 * with the account's key on the tracker anywhere in it, in its path too.
 */
export const withoutAddresses = (text: string): string =>
  redact(text, []).replace(address, (found) => URL.parse(found)?.host || found.slice(0, found.indexOf(":")))
