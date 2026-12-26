import { say, sayNumber, type TrackerId } from "@quai/api"
import { Option, Schema } from "effect"

/** What a tracker says of the home's account: its ratio, and what it counts up and down when it says. */
export interface TrackerAccount {
  readonly ratio: number
  /** Bytes. */
  readonly uploadedBytes?: number
  readonly downloadedBytes?: number
  /** GLOSSARY: Freeleech. Absent when the tracker doesn't say. */
  readonly freeleech?: boolean
  /** The ratio under which the tracker warns the account, when it says one: Low ratio's threshold until the home sets one. */
  readonly warning?: number
  /** GLOSSARY: Bonus points: the account's balance, when the tracker says it. */
  readonly bonusPoints?: number
  /** What its seeds earn an hour, when the tracker says it (V3X). */
  readonly bonusPointsPerHour?: number
  /** How many torrents the account seeds, as the tracker counts them. */
  readonly seeding?: number
}

/**
 * One tracker Quai reads a ratio from (GLOSSARY: Tracker). Adding a tracker is writing its adapter
 * and listing it in `trackerAdapters` (`All.ts`), with a test on a recorded answer: the console,
 * Quai Home and the app follow. A UNIT3D site is one `unit3d(…)` line.
 */
export interface TrackerAdapter {
  /** Stable, in the API and the home's documents: `c411`. */
  readonly id: TrackerId
  /** "The Old School". */
  readonly name: string
  /**
   * The only place Quai Home sends the account's key: `origin` + `path`, never a host the domain
   * names, so the key can't go anywhere else.
   */
  readonly origin: string
  /** The GET that answers the account, with the key as `Authorization: Bearer`. */
  readonly path: string
  /** Prowlarr's definitions of it (an indexer's `definitionName`): how its indexer is recognized. */
  readonly definitions: ReadonlyArray<string>
  /** Where the user finds the key, in the console's words: a said text, the site's own menus named in each language. */
  readonly keyHint: string
  /** The account, from the answer's JSON; None when it isn't an answer Quai can read. */
  readonly account: (json: unknown) => Option.Option<TrackerAccount>
}

const units: Record<string, number> = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  pb: 1e15,
  kib: 2 ** 10,
  mib: 2 ** 20,
  gib: 2 ** 30,
  tib: 2 ** 40,
  pib: 2 ** 50
}

/** A decimal written either way: "1.87", "1,87". */
const decimalOf = (text: string): number | undefined => {
  const value = Number(text.trim().replace(",", "."))
  return text.trim() !== "" && Number.isFinite(value) ? value : undefined
}

/** A size as trackers write it: bytes as a number, or "297.27 GiB", "1.2 TB". */
export const bytesOf = (value: unknown): number | undefined => {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : undefined
  if (typeof value !== "string") return undefined
  const match = /^\s*([\d.,]+)\s*([kmgtp]?i?b)?\s*$/i.exec(value)
  if (match === null) return undefined
  const amount = decimalOf(match[1]!)
  const unit = units[(match[2] ?? "b").toLowerCase()]
  return amount === undefined || unit === undefined ? undefined : Math.round(amount * unit)
}

/** A count or an amount as trackers write it: a number, or text ("4315.38", "12,5"); none below zero. */
export const numberOf = (value: unknown): number | undefined => {
  const number = typeof value === "number" ? value : typeof value === "string" ? decimalOf(value) : undefined
  return number !== undefined && Number.isFinite(number) && number >= 0 ? number : undefined
}

/** A ratio as trackers write it: a number, or "1.87". "∞" and "Inf" (nothing downloaded) are no ratio. */
export const ratioOf = numberOf

/** What a tracker says of its bonus points and seeds, those it says: the rest is left out. */
export const bonusPointsAndSeedingOf = (said: {
  readonly bonusPoints?: unknown
  readonly bonusPointsPerHour?: unknown
  readonly seeding?: unknown
}): Pick<TrackerAccount, "bonusPoints" | "bonusPointsPerHour" | "seeding"> => {
  const bonusPoints = numberOf(said.bonusPoints)
  const bonusPointsPerHour = numberOf(said.bonusPointsPerHour)
  const seeding = numberOf(said.seeding)
  return {
    ...(bonusPoints === undefined ? {} : { bonusPoints }),
    ...(bonusPointsPerHour === undefined ? {} : { bonusPointsPerHour }),
    ...(seeding === undefined ? {} : { seeding })
  }
}

/** The ratio from what was counted: none while nothing was downloaded. */
export const ratioFrom = (uploadedBytes: number, downloadedBytes: number): number | undefined =>
  downloadedBytes > 0 ? uploadedBytes / downloadedBytes : undefined

/** An account with its counts, when they are there. */
export const accountOf = (
  ratio: number | undefined,
  uploadedBytes: number | undefined,
  downloadedBytes: number | undefined
): Option.Option<TrackerAccount> =>
  ratio === undefined ? Option.none() : Option.some({
    ratio,
    ...(uploadedBytes === undefined ? {} : { uploadedBytes }),
    ...(downloadedBytes === undefined ? {} : { downloadedBytes })
  })

/** The answer decoded with `schema`, then made an account. */
export const decodedAccount =
  <A>(schema: Schema.Codec<A, unknown>, toAccount: (decoded: A) => Option.Option<TrackerAccount>) =>
  (json: unknown): Option.Option<TrackerAccount> => Option.flatMap(Schema.decodeUnknownOption(schema)(json), toAccount)

/** What a read of the account gave: the account, or why not, in words. */
export type TrackerRead =
  | { readonly _tag: "Read"; readonly account: TrackerAccount }
  | { readonly _tag: "NotRead"; readonly reason: string; readonly refused: false }
  /** The key refused: `reason` is what the app knows it by, `status` what the tracker answered. */
  | { readonly _tag: "NotRead"; readonly reason: string; readonly refused: true; readonly status: number }

/** A key refused, as the journal and the console say it, in every language. */
export const keyRefused = (status: number): string => say("trackerAdapter.keyRefused", { status })

const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/** What the tracker's answer means: its account, its key refused, or another failure. */
export const trackerRead = (adapter: TrackerAdapter, status: number, body: string): TrackerRead => {
  if (status === 401 || status === 403) {
    // English alone: the app knows a key refused by these words, and says it in its own language.
    return { _tag: "NotRead", reason: `Key refused (HTTP ${status})`, refused: true, status }
  }
  if (status < 200 || status >= 300) {
    return {
      _tag: "NotRead",
      reason: say("trackerAdapter.answeredStatus", { name: adapter.name, status }),
      refused: false
    }
  }
  return Option.match(Option.flatMap(parseJson(body), adapter.account), {
    onNone: () => ({
      _tag: "NotRead",
      reason: say("trackerAdapter.unreadable", { name: adapter.name }),
      refused: false
    }),
    onSome: (account) => ({ _tag: "Read", account })
  })
}

/** A ratio as Quai shows it: two decimals, "1.87" in English, "1,87" in French. */
export const shownRatio = (ratio: number) => sayNumber(ratio, 2)
