import type {
  IdentificationEffort,
  IdentificationState,
  SearchResult,
  Share,
  ShareWithoutTitle,
  SpottedTitle,
  TitleKind
} from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import type { InLibrary } from "../library/Held.ts"

/**
 * Spotarr: the title behind a link (GLOSSARY: Spotted). It speaks Connect-RPC: every call is a POST
 * of JSON to one path per method, read like a GET by its path and body. It takes its API token.
 */
export const spotarrService = "spotarr"

/**
 * How long Spotarr's answer about the Shares serves whoever reads it again: an Identification is
 * followed every few seconds, and what is read must be what Spotarr says now.
 */
export const spottedKeptMs = 2_000

/** The path of one of its methods. */
export const rpcPath = (method: string) => `/api/spotarr.v1.SpotarrService/${method}`

/** `GetStatus`: its version. It needs the token, and says nothing secret. */
export const SpotarrStatus = Schema.Struct({ version: Schema.String })

export const spotarrStatusRead: Read<typeof SpotarrStatus.Type> & { readonly body: unknown } = {
  service: spotarrService,
  path: rpcPath("GetStatus"),
  body: {},
  schema: SpotarrStatus
}

/** A timestamp as Spotarr writes it (RFC 3339), in epoch seconds; 0 for one Quai can't read. */
const secondsOf = (timestamp: string | undefined) => {
  const at = timestamp === undefined ? Number.NaN : Date.parse(timestamp)
  return Number.isNaN(at) ? 0 : Math.floor(at / 1000)
}

/** Its enums come as their names: `IDENTIFICATION_STATUS_NO_MATCH`. */
const identificationStates: Record<string, IdentificationState> = {
  IDENTIFICATION_STATUS_QUEUED: "queued",
  IDENTIFICATION_STATUS_PROCESSING: "processing",
  IDENTIFICATION_STATUS_READY: "ready",
  IDENTIFICATION_STATUS_NO_MATCH: "noMatch",
  IDENTIFICATION_STATUS_FAILED: "failed"
}

/** A state it would add later reads as failed: nothing was spotted, and its page says what Spotarr says. */
const stateOf = (status: string | undefined): IdentificationState => identificationStates[status ?? ""] ?? "failed"

const kindOf = (type: string | undefined): TitleKind | undefined =>
  type === "MEDIA_TYPE_MOVIE" ? "movie" : type === "MEDIA_TYPE_TV" ? "series" : undefined

/** What a Candidate says of its title, in a list or on its Share's page. */
const CandidateTitle = {
  tmdbId: Schema.Number,
  type: Schema.optional(Schema.String),
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  posterUrl: Schema.optional(Schema.String),
  tmdbRating: Schema.optional(Schema.Number),
  genres: Schema.optional(Schema.Array(Schema.String)),
  confidence: Schema.optional(Schema.Number)
}

/** `ListCandidates` (Spotarr 0.20): its whole history, each title once, then the Shares that have none. */
export const SpotarrCandidates = Schema.Struct({
  candidates: Schema.optional(Schema.Array(Schema.Struct({
    ...CandidateTitle,
    shareId: Schema.String,
    source: Schema.optional(Schema.String),
    shareCreatedAt: Schema.optional(Schema.String)
  }))),
  sharesWithoutCandidate: Schema.optional(Schema.Array(Schema.Struct({
    id: Schema.String,
    createdAt: Schema.optional(Schema.String),
    source: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String)
  })))
})
export type SpotarrCandidates = typeof SpotarrCandidates.Type

export const candidatesRead: Read<SpotarrCandidates> = {
  service: spotarrService,
  path: rpcPath("ListCandidates"),
  body: {},
  schema: SpotarrCandidates,
  keptMs: spottedKeptMs
}

/** A Share as `GetShare`, `CreateShare` and `RetryIdentification` answer it. */
export const SpotarrShare = Schema.Struct({
  share: Schema.Struct({
    id: Schema.String,
    createdAt: Schema.optional(Schema.String),
    input: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
    source: Schema.optional(Schema.String),
    identification: Schema.optional(Schema.Struct({
      status: Schema.optional(Schema.String),
      method: Schema.optional(Schema.String),
      durationMs: Schema.optional(Schema.Number),
      clues: Schema.optional(Schema.Struct({
        caption: Schema.optional(Schema.String),
        author: Schema.optional(Schema.String),
        subtitles: Schema.optional(Schema.String)
      })),
      reasoning: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
      effort: Schema.optional(Schema.String),
      hint: Schema.optional(Schema.String)
    })),
    candidates: Schema.optional(
      Schema.Array(Schema.Struct({ ...CandidateTitle, overview: Schema.optional(Schema.String) }))
    )
  })
})
export type SpotarrShare = typeof SpotarrShare.Type

/** One Share, by its id; `"unknown"` when Spotarr has no such Share. Read, not written: it changes nothing. */
export const shareRead = (id: string): Read<SpotarrShare | "unknown"> => ({
  service: spotarrService,
  path: rpcPath("GetShare"),
  body: { id },
  schema: SpotarrShare,
  notFound: "unknown",
  keptMs: spottedKeptMs
})

export const createShareCall = (url: string): CallRequest => ({
  service: spotarrService,
  method: "POST",
  path: rpcPath("CreateShare"),
  body: { url }
})

export const retryCall = (
  id: string,
  retry: { readonly hint?: string | undefined; readonly effort?: IdentificationEffort | undefined }
): CallRequest => ({
  service: spotarrService,
  method: "POST",
  path: rpcPath("RetryIdentification"),
  body: {
    id,
    ...(retry.hint === undefined || retry.hint.trim() === "" ? {} : { hint: retry.hint.trim() }),
    ...(retry.effort === undefined ? {} : { effort: retry.effort })
  }
})

export const deleteShareCall = (id: string): CallRequest => ({
  service: spotarrService,
  method: "POST",
  path: rpcPath("DeleteShare"),
  body: { id }
})

/**
 * A Candidate as a title the app opens: in the library or not, by Quai's own library, whatever
 * Spotarr says of it. None for a type Quai doesn't know.
 */
const titleOf = (
  candidate: Schema.Struct.Type<typeof CandidateTitle> & { readonly overview?: string | undefined },
  inLibrary: InLibrary
): SearchResult | undefined => {
  const kind = kindOf(candidate.type)
  if (kind === undefined) return undefined
  const overview = candidate.overview?.trim()
  return {
    kind,
    tmdbId: candidate.tmdbId,
    title: candidate.title,
    ...(candidate.year === undefined ? {} : { year: candidate.year }),
    ...(candidate.posterUrl === undefined ? {} : { posterUrl: candidate.posterUrl }),
    ...(overview === undefined || overview === "" ? {} : { overview }),
    ...(candidate.tmdbRating === undefined ? {} : { rating: candidate.tmdbRating }),
    ...(candidate.genres === undefined || candidate.genres.length === 0 ? {} : { genres: candidate.genres }),
    state: inLibrary(kind, candidate.tmdbId) ? "available" : "requestable"
  }
}

const confidenceOf = (confidence: number | undefined) => confidence === undefined ? {} : { confidence }

/** The spotted titles and the Shares without one, as Spotarr lists them: its order is kept. */
export const spottedOf = (
  answer: SpotarrCandidates,
  inLibrary: InLibrary
): { readonly items: ReadonlyArray<SpottedTitle>; readonly shares: ReadonlyArray<ShareWithoutTitle> } => ({
  items: (answer.candidates ?? []).flatMap((candidate) => {
    const title = titleOf(candidate, inLibrary)
    return title === undefined ? [] : [{
      title,
      shareId: candidate.shareId,
      source: candidate.source ?? "",
      spottedAt: secondsOf(candidate.shareCreatedAt),
      ...confidenceOf(candidate.confidence)
    }]
  }),
  shares: (answer.sharesWithoutCandidate ?? []).map((share) => ({
    id: share.id,
    source: share.source ?? "",
    sharedAt: secondsOf(share.createdAt),
    identification: stateOf(share.status)
  }))
})

const methods: Record<string, string> = { METHOD_LLM: "llm", METHOD_DIRECT_ID: "directId" }

const effortOf = (effort: string | undefined): IdentificationEffort | undefined =>
  effort === "low" || effort === "medium" || effort === "high" ? effort : undefined

const text = (value: string | undefined) => {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === "" ? undefined : trimmed
}

/** Only the keys that have a value: the contract's optional keys are absent, never undefined. */
const present = <A extends Record<string, unknown>>(values: A) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as {
    [K in keyof A]?: Exclude<A[K], undefined>
  }

/** A Share for its page. */
export const shareOf = ({ share }: SpotarrShare, inLibrary: InLibrary): Share => {
  const identification = share.identification
  const method = methods[identification?.method ?? ""]
  return {
    id: share.id,
    source: share.source ?? "",
    sharedAt: secondsOf(share.createdAt),
    identification: stateOf(identification?.status),
    candidates: (share.candidates ?? []).flatMap((candidate) => {
      const title = titleOf(candidate, inLibrary)
      return title === undefined ? [] : [{ title, ...confidenceOf(candidate.confidence) }]
    }),
    clues: present({
      caption: text(identification?.clues?.caption),
      author: text(identification?.clues?.author),
      subtitles: text(identification?.clues?.subtitles)
    }),
    ...present({
      url: text(share.input?.url),
      reasoning: text(identification?.reasoning),
      method,
      effort: effortOf(identification?.effort),
      tookSeconds: identification?.durationMs === undefined ? undefined : identification.durationMs / 1000,
      hint: text(identification?.hint),
      error: text(identification?.error)
    })
  }
}
