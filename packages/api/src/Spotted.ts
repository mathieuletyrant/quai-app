import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { LibraryService } from "./Library.ts"
import { RequestsStatus, SearchResult } from "./Requests.ts"

/** Where an Identification (GLOSSARY) stands, in Spotarr's words. */
export const IdentificationState = Schema.Literals(["queued", "processing", "ready", "noMatch", "failed"]).annotate({
  identifier: "IdentificationState"
})
export type IdentificationState = typeof IdentificationState.Type

/** How hard Spotarr tries on an Identification. */
export const IdentificationEffort = Schema.Literals(["low", "medium", "high"]).annotate({
  identifier: "IdentificationEffort"
})
export type IdentificationEffort = typeof IdentificationEffort.Type

/**
 * A spotted title (GLOSSARY): a Candidate as Quai shows it, once, with the latest Share that found
 * it. Its `title.state` is `available` when Radarr or Sonarr holds it, else `requestable`, and
 * nothing else: what Seerr or Spotarr say of it isn't read.
 */
export const SpottedTitle = Schema.Struct({
  title: SearchResult,
  /** The Share that found it: the latest one. */
  shareId: Schema.String,
  /** Where that Share's link comes from: "instagram.com". */
  source: Schema.String,
  /** When that Share was sent, epoch seconds. */
  spottedAt: Schema.Finite,
  /** How sure Spotarr is, 0 to 1; none when Spotarr gave none. */
  confidence: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "SpottedTitle" })
export type SpottedTitle = typeof SpottedTitle.Type

/** A Share that has no Candidate: its Identification is on its way, found nothing or failed. */
export const ShareWithoutTitle = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  /** Epoch seconds. */
  sharedAt: Schema.Finite,
  identification: IdentificationState
}).annotate({ identifier: "ShareWithoutTitle" })
export type ShareWithoutTitle = typeof ShareWithoutTitle.Type

/**
 * Spotted: the home's whole history in Spotarr, the same for every iPhone. `status` as the
 * requests' (`unavailable`: Spotarr didn't answer, nothing is listed; `notConfigured`: Quai Home
 * has no Spotarr).
 */
export const Spotted = Schema.Struct({
  /** The latest Share first, then each Share's own order, the most likely first. */
  items: Schema.Array(SpottedTitle),
  /** The Shares without a title, the latest first. */
  shares: Schema.Array(ShareWithoutTitle),
  status: RequestsStatus,
  /** Radarr or Sonarr, when it couldn't be read this time: its titles read as not in library, known or not. */
  unavailable: Schema.Array(LibraryService),
  /** `unavailable`: since when Spotarr hasn't answered, epoch seconds, while its Service down alert is on. */
  unavailableSince: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "Spotted" })
export type Spotted = typeof Spotted.Type

/** A Candidate (GLOSSARY) on its Share's page. */
export const Candidate = Schema.Struct({
  title: SearchResult,
  /** 0 to 1; none when Spotarr gave none. */
  confidence: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "Candidate" })
export type Candidate = typeof Candidate.Type

/** The Clues (GLOSSARY) Spotarr read in a link. */
export const Clues = Schema.Struct({
  caption: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.String),
  subtitles: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "Clues" })
export type Clues = typeof Clues.Type

/** A Share (GLOSSARY) in full, for its page. */
export const Share = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  /** The link shared; none for a Share made in Spotarr from a text or a picture. */
  url: Schema.optionalKey(Schema.String),
  /** Epoch seconds. */
  sharedAt: Schema.Finite,
  identification: IdentificationState,
  /** The most likely first. */
  candidates: Schema.Array(Candidate),
  clues: Clues,
  /** Why Spotarr proposes these Candidates, in its words. */
  reasoning: Schema.optionalKey(Schema.String),
  /** How it identified: `llm`, or `directId` when the link names the title itself. Spotarr's own list. */
  method: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(IdentificationEffort),
  /** How long the Identification took. */
  tookSeconds: Schema.optionalKey(Schema.Finite),
  /** The Hint (GLOSSARY) given with the retry that started this Identification. */
  hint: Schema.optionalKey(Schema.String),
  /** `failed`: why, in Spotarr's words. */
  error: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "Share" })
export type Share = typeof Share.Type

/** The longest link Spotarr takes, in characters. */
export const shareLinkMaxLength = 2000

/** The longest Hint Spotarr takes, in characters. */
export const hintMaxLength = 500

/**
 * A link sent to Spotarr: a web link (http or https) and nothing else. Spotarr fetches what it is given, so a file,
 * another scheme or a bare word never reaches it.
 */
export const NewShare = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(shareLinkMaxLength), Schema.isPattern(/^\s*https?:\/\/\S+\s*$/i))
}).annotate({ identifier: "NewShare" })
export type NewShare = typeof NewShare.Type

/** A retry: its Hint and its effort, each when given. */
export const RetryIdentification = Schema.Struct({
  hint: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(hintMaxLength))),
  effort: Schema.optionalKey(IdentificationEffort)
}).annotate({ identifier: "RetryIdentification" })
export type RetryIdentification = typeof RetryIdentification.Type

/** Spotarr refused or didn't answer: why, in its words when it gave some. */
export class SpottedFailed extends Schema.TaggedError<SpottedFailed>()("SpottedFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

const id = { id: Schema.String }

/**
 * Spotarr for the app: what it spotted, a Share's page, a link sent, an Identification started
 * again, a Share deleted. Read when the app asks, never on Quai Home's own. Quai never asks Spotarr
 * to add a title. Not found: no such Share, or a home without Spotarr.
 */
export class SpottedGroup extends HttpApiGroup.make("spotted")
  .add(
    HttpApiEndpoint.get("list", "/spotted", { success: Spotted }).annotate(OpenApi.Identifier, "listSpotted"),
    HttpApiEndpoint.get("share", "/spotted/:id", {
      params: id,
      success: Share,
      error: [SpottedFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getShare"),
    HttpApiEndpoint.post("send", "/spotted", {
      payload: NewShare,
      success: Share,
      error: [SpottedFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "sendShare"),
    HttpApiEndpoint.post("retry", "/spotted/:id/retry", {
      params: id,
      payload: RetryIdentification,
      success: Share,
      error: [SpottedFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "retryIdentification"),
    HttpApiEndpoint.delete("remove", "/spotted/:id", {
      params: id,
      error: [SpottedFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "deleteShare")
  )
  .middleware(DeviceAuth)
  .middleware(HomeRequired)
  .prefix("/api")
{}
