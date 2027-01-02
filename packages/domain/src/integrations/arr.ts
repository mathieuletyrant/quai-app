import { type GrabRelease as AskedGrab, type JournalMetadatum, type MediaFile, type Release, say } from "@quai/api"
import { Schema } from "effect"
import type { CallRequest } from "../home/HomeLink.ts"
import { movingAnswerKeptMs, type Read } from "../home/HomeReads.ts"
import { releaseFacts } from "../releases/ReleaseFacts.ts"

/**
 * What Radarr and Sonarr share: they run on the same framework, so their images, dates, queue,
 * release search and manual import differ only in the fields naming the media. Only the fields
 * Quai reads; Radarr v5/v6 and Sonarr v4.
 */

/** One of an *arr's images: only its kind and public URL. */
export const ArrImage = Schema.Struct({
  coverType: Schema.String,
  remoteUrl: Schema.optional(Schema.String)
})

const Images = Schema.optional(Schema.Array(ArrImage))

/** The poster's public URL (TMDB, TheTVDB). Never the service's own `url`: that one needs its key. */
export const posterOf = (images: ReadonlyArray<typeof ArrImage.Type> | undefined): string | undefined => {
  const remote = images?.find((image) => image.coverType === "poster")?.remoteUrl
  return remote !== undefined && /^https:\/\//.test(remote) ? remote : undefined
}

/** A title Radarr or Sonarr found by its name: only what its poster is picked by. */
export const LookupTitle = Schema.Struct({
  title: Schema.String,
  year: Schema.optional(Schema.Number),
  images: Images
})
export const LookupTitles = Schema.Array(LookupTitle)

/**
 * `GET /api/v3/movie/lookup` (Radarr) or `/api/v3/series/lookup` (Sonarr): titles by a name, or by
 * an id (Sonarr's `tvdb:371980`, `tmdb:95396`), found through their metadata (TMDB, TheTVDB), in
 * the library or not. Its failure is tolerated.
 */
export const lookupRead = <A>(
  kind: "movie" | "series",
  term: string,
  schema: Schema.Codec<A, unknown>
): Read<A> & { readonly service: "radarr" | "sonarr" } => ({
  service: kind === "movie" ? "radarr" : "sonarr",
  path: `/api/v3/${kind}/lookup?term=${encodeURIComponent(term)}`,
  schema,
  // It goes on to TMDB or TheTVDB: their being down isn't Radarr's or Sonarr's.
  tolerated: true
})

/**
 * What Radarr's or Sonarr's lookup says of a title, as the *Search* shows it: all but its ids and
 * where it stands.
 */
export const lookedUpTitle = (
  title: {
    readonly title: string
    readonly year?: number | undefined
    readonly images?: ReadonlyArray<typeof ArrImage.Type> | undefined
    readonly overview?: string | undefined
    readonly runtime?: number | undefined
    readonly genres?: ReadonlyArray<string> | undefined
  },
  rating: number | undefined
) => {
  const year = knownYear(title.year)
  const posterUrl = posterOf(title.images)
  const overview = title.overview?.trim()
  return {
    title: title.title,
    ...(year === undefined ? {} : { year }),
    ...(posterUrl === undefined ? {} : { posterUrl }),
    ...(overview === undefined || overview === "" ? {} : { overview }),
    ...(rating === undefined ? {} : { rating }),
    ...runtimeAndGenres(title)
  }
}

/** Radarr's and Sonarr's results in turn, a movie and a series, each in its service's order. */
export const inTurn = <A>(movies: ReadonlyArray<A>, series: ReadonlyArray<A>): ReadonlyArray<A> =>
  Array.from({ length: Math.max(movies.length, series.length) }, (_, index) => index).flatMap((index) => [
    ...movies.slice(index, index + 1),
    ...series.slice(index, index + 1)
  ])

/** `GET /api/v3/qualityprofile`: the profiles a title can be added with. */
export const QualityProfiles = Schema.Array(Schema.Struct({ id: Schema.Number, name: Schema.String }))

/** Radarr's and Sonarr's tags, as their Settings list them. */
export const Tags = Schema.Array(Schema.Struct({ id: Schema.Number, label: Schema.String }))

export const tagsRead = (
  service: "radarr" | "sonarr"
): Read<typeof Tags.Type> & { readonly service: "radarr" | "sonarr" } => ({
  service,
  path: "/api/v3/tag",
  schema: Tags
})

export const qualityProfilesRead = (
  service: "radarr" | "sonarr"
): Read<typeof QualityProfiles.Type> & { readonly service: "radarr" | "sonarr" } => ({
  service,
  path: "/api/v3/qualityprofile",
  schema: QualityProfiles
})

/**
 * The poster of the title a lookup found: the first one, or the first of the year asked; none
 * when no title of that year was found, rather than another title's.
 */
export const lookedUpPoster = (
  found: ReadonlyArray<typeof LookupTitle.Type>,
  year: number | undefined
): string | undefined =>
  posterOf((year === undefined ? found[0] : found.find((title) => knownYear(title.year) === year))?.images)

/** Epoch milliseconds of a date a service wrote; undefined for none, or one that isn't a date. */
export const epochMilliseconds = (iso: string | null | undefined): number | undefined => {
  const at = typeof iso === "string" ? Date.parse(iso) : Number.NaN
  return Number.isNaN(at) ? undefined : at
}

/** Epoch seconds of an *arr date; their "unknown" is year 1 (`0001-01-01T00:00:00Z`). */
export const epochSeconds = (iso: string | undefined): number | undefined => {
  const at = epochMilliseconds(iso)
  return at === undefined || at <= 0 ? undefined : Math.floor(at / 1000)
}

/** A year the *arr knows: they write 0 when they don't. */
export const knownYear = (year: number | undefined) => year !== undefined && year > 0 ? Math.trunc(year) : undefined

/** An average vote, rounded to a tenth; none while nobody voted (TMDB, Radarr and Sonarr say 0). */
export const ratingOf = (average: number | null | undefined, votes?: number | null) =>
  average === undefined || average === null || average <= 0 || votes === 0
    ? undefined
    : Math.round(average * 10) / 10

/** A rating as an *arr lists it: Radarr one per site (TMDB, IMDb…), Sonarr a single one, unnamed. */
export const ArrRating = Schema.Struct({
  value: Schema.optional(Schema.NullOr(Schema.Number)),
  votes: Schema.optional(Schema.NullOr(Schema.Number))
})

const StatusMessage = Schema.Struct({
  title: Schema.optional(Schema.NullOr(Schema.String)),
  messages: Schema.optional(Schema.NullOr(Schema.Array(Schema.String)))
})

/** One row of `GET /api/v3/queue`, with `includeMovie` (Radarr) or `includeSeries` + `includeEpisode` (Sonarr). */
export const QueueRecord = Schema.Struct({
  id: Schema.Number,
  title: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  /** ok, warning, error. */
  trackedDownloadStatus: Schema.optional(Schema.String),
  /** downloading, importBlocked, importPending, importing, imported, failedPending, failed, ignored. */
  trackedDownloadState: Schema.optional(Schema.String),
  statusMessages: Schema.optional(Schema.NullOr(Schema.Array(StatusMessage))),
  downloadId: Schema.optional(Schema.NullOr(Schema.String)),
  downloadClient: Schema.optional(Schema.NullOr(Schema.String)),
  added: Schema.optional(Schema.String),
  /** Bytes, the whole download's and what's left of it. */
  size: Schema.optional(Schema.Number),
  sizeleft: Schema.optional(Schema.Number),
  // Radarr
  movieId: Schema.optional(Schema.NullOr(Schema.Number)),
  movie: Schema.optional(Schema.Struct({
    title: Schema.String,
    year: Schema.optional(Schema.Number),
    hasFile: Schema.optional(Schema.Boolean),
    images: Images
  })),
  // Sonarr
  seriesId: Schema.optional(Schema.NullOr(Schema.Number)),
  episodeId: Schema.optional(Schema.NullOr(Schema.Number)),
  seasonNumber: Schema.optional(Schema.NullOr(Schema.Number)),
  series: Schema.optional(Schema.Struct({
    title: Schema.String,
    year: Schema.optional(Schema.Number),
    images: Images
  })),
  episode: Schema.optional(Schema.Struct({
    seasonNumber: Schema.Number,
    episodeNumber: Schema.Number,
    hasFile: Schema.optional(Schema.Boolean)
  }))
})
export type QueueRecord = typeof QueueRecord.Type

export const QueuePage = Schema.Struct({ records: Schema.Array(QueueRecord) })

/** The queue's largest page: one read covers any home's queue. */
export const queuePageSize = 500

/** The history's `eventType` rows since `ms` (epoch milliseconds), the whole library's. */
const historySincePath = (ms: number, eventType: string) =>
  `/api/v3/history/since?date=${encodeURIComponent(new Date(ms).toISOString())}&eventType=${eventType}`

/** The grabs since `ms` (epoch milliseconds). */
export const grabsSincePath = (ms: number) => historySincePath(ms, "grabbed")

/** How far back the grabs are read: a grab older than this, still without a file, doesn't count. */
export const grabLookbackMs = 30 * 24 * 3600_000

/**
 * Each title's latest grab (epoch seconds, 0 for a date the *arr doesn't know), by the id `idOf`
 * reads: a movie's, an episode's. Made once, so the rules look a title up instead of scanning the grabs.
 */
export const latestGrabs = <G extends { readonly date: string; readonly eventType?: string | undefined }>(
  grabs: ReadonlyArray<G>,
  idOf: (grab: G) => number
): ReadonlyMap<number, number> => {
  const latest = new Map<number, number>()
  for (const grab of grabs) {
    if ((grab.eventType ?? "grabbed") !== "grabbed") continue
    const at = epochSeconds(grab.date) ?? 0
    const id = idOf(grab)
    if (at > (latest.get(id) ?? -Infinity)) latest.set(id, at)
  }
  return latest
}

/** Whether a title was grabbed at `since` or after. */
export const grabbedSince = (latest: ReadonlyMap<number, number>, id: number, since: number) =>
  (latest.get(id) ?? -Infinity) >= since

/** What a Live Activity says while Radarr or Sonarr waits for someone to import the download. */
export const importBlockedDetail = say("arr.importBlocked")

/**
 * A finished download the *arr won't import on its own: blocked (a sample, not an upgrade, no
 * match), or waiting for a manual import with a warning ("name doesn't match any episode").
 */
export const isImportBlocked = (record: QueueRecord) => {
  const state = record.trackedDownloadState
  return state === "importBlocked" || state === "importFailed" ||
    (state === "importPending" && record.trackedDownloadStatus === "warning")
}

/** Whether its files are still to come: the *arr keeps a row a while once it is imported. */
export const isStillDownloading = (record: QueueRecord) => record.trackedDownloadState !== "imported"

/** The *arr's messages, flattened: each entry is titled with a file name, or is the message itself. */
export const queueMessages = (record: QueueRecord): ReadonlyArray<string> => {
  const lines = (record.statusMessages ?? []).flatMap((message) => {
    const messages = (message.messages ?? []).filter((text) => text !== "")
    return messages.length > 0
      ? messages
      : message.title !== undefined && message.title !== null && message.title !== ""
      ? [message.title]
      : []
  })
  return [...new Set(lines)]
}

/** One release of `GET /api/v3/release` (an interactive search). */
export const ReleaseRecord = Schema.Struct({
  guid: Schema.String,
  indexerId: Schema.Number,
  indexer: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  size: Schema.optional(Schema.Number),
  protocol: Schema.optional(Schema.String),
  seeders: Schema.optional(Schema.NullOr(Schema.Number)),
  leechers: Schema.optional(Schema.NullOr(Schema.Number)),
  quality: Schema.optional(
    Schema.Struct({ quality: Schema.optional(Schema.Struct({ name: Schema.optional(Schema.String) })) })
  ),
  languages: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) })))),
  ageHours: Schema.optional(Schema.Number),
  age: Schema.optional(Schema.Number),
  customFormatScore: Schema.optional(Schema.Number),
  customFormats: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) })))),
  /** The rank of its quality: the higher, the better. */
  qualityWeight: Schema.optional(Schema.Number),
  /** Its place in the order the *arr would pick from: 0 is the one it prefers. */
  releaseWeight: Schema.optional(Schema.Number),
  /** Its page on the indexer's site; some trackers put the account's key in it. */
  infoUrl: Schema.optional(Schema.NullOr(Schema.String)),
  releaseGroup: Schema.optional(Schema.NullOr(Schema.String)),
  /** Radarr only. */
  edition: Schema.optional(Schema.NullOr(Schema.String)),
  /** Freeleech, internal…: names from Radarr, their sum from Sonarr. */
  indexerFlags: Schema.optional(Schema.NullOr(Schema.Union([Schema.Number, Schema.Array(Schema.String)]))),
  rejected: Schema.optional(Schema.Boolean),
  rejections: Schema.optional(
    Schema.NullOr(
      Schema.Array(Schema.Union([Schema.String, Schema.Struct({ reason: Schema.optional(Schema.String) })]))
    )
  ),
  /** Sonarr: the episodes the release covers. */
  mappedEpisodeInfo: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.optional(Schema.Number) }))))
})
export type ReleaseRecord = typeof ReleaseRecord.Type
export const ReleaseRecords = Schema.Array(ReleaseRecord)

const reasonsOf = (rejections: ReadonlyArray<string | { readonly reason?: string | undefined }> | null | undefined) =>
  (rejections ?? []).map((rejection) => typeof rejection === "string" ? rejection : rejection.reason ?? "").filter((
    reason
  ) => reason !== "")

const namesOf = (named: ReadonlyArray<{ readonly name?: string | undefined }> | null | undefined) =>
  (named ?? []).flatMap(({ name }) => name === undefined ? [] : [name])

const toRelease = (record: ReleaseRecord): Release => {
  const rejections = reasonsOf(record.rejections)
  return {
    guid: record.guid,
    indexerId: record.indexerId,
    indexer: record.indexer ?? "",
    title: record.title ?? "",
    sizeBytes: record.size ?? 0,
    protocol: record.protocol ?? "unknown",
    ...(record.seeders === undefined || record.seeders === null ? {} : { seeders: Math.trunc(record.seeders) }),
    ...(record.leechers === undefined || record.leechers === null ? {} : { leechers: Math.trunc(record.leechers) }),
    quality: record.quality?.quality?.name ?? "Unknown",
    ...(record.qualityWeight === undefined ? {} : { qualityWeight: Math.trunc(record.qualityWeight) }),
    languages: namesOf(record.languages),
    ageHours: record.ageHours ?? (record.age ?? 0) * 24,
    ...(record.customFormatScore === undefined ? {} : { customFormatScore: Math.trunc(record.customFormatScore) }),
    ...(record.customFormats === undefined ? {} : { customFormats: namesOf(record.customFormats) }),
    ...releaseFacts(record),
    rejected: record.rejected ?? rejections.length > 0,
    rejections
  }
}

/** Accepted ones first, then as the *arr ranks them; the best seeded, then the newest, where it doesn't say. */
export const toReleases = (records: ReadonlyArray<ReleaseRecord>): ReadonlyArray<Release> =>
  records.map((record) => ({ release: toRelease(record), rank: record.releaseWeight ?? 0 })).sort((left, right) =>
    Number(left.release.rejected) - Number(right.release.rejected) || left.rank - right.rank ||
    (right.release.seeders ?? -1) - (left.release.seeders ?? -1) || left.release.ageHours - right.release.ageHours
  ).map(({ release }) => release)

/** One file of `GET /api/v3/manualimport?downloadId=`, as the *arr matched it. */
export const ManualImportRow = Schema.Struct({
  path: Schema.optional(Schema.String),
  relativePath: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  size: Schema.optional(Schema.Number),
  quality: Schema.optional(Schema.Unknown),
  languages: Schema.optional(Schema.Unknown),
  releaseGroup: Schema.optional(Schema.NullOr(Schema.String)),
  indexerFlags: Schema.optional(Schema.Number),
  movie: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Number, hasFile: Schema.optional(Schema.Boolean) }))),
  series: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Number }))),
  seasonNumber: Schema.optional(Schema.NullOr(Schema.Number)),
  episodes: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({
    id: Schema.Number,
    seasonNumber: Schema.Number,
    episodeNumber: Schema.Number,
    hasFile: Schema.optional(Schema.Boolean)
  })))),
  rejections: Schema.optional(
    Schema.NullOr(
      Schema.Array(Schema.Union([Schema.String, Schema.Struct({ reason: Schema.optional(Schema.String) })]))
    )
  )
})
export type ManualImportRow = typeof ManualImportRow.Type
export const ManualImportRows = Schema.Array(ManualImportRow)

/** How a file is named to the user and in `ImportDownload`: its path inside the download. */
export const fileOf = (row: ManualImportRow) => row.relativePath ?? row.name ?? row.path?.split("/").pop() ?? ""

export const rejectionsOf = (row: ManualImportRow) => reasonsOf(row.rejections)

/** The quality's name in a manual import row (`{ quality: { name } }`), when it has one. */
export const qualityName = (quality: unknown): string | undefined => {
  if (typeof quality !== "object" || quality === null || !("quality" in quality)) return undefined
  const inner = quality.quality
  return typeof inner === "object" && inner !== null && "name" in inner && typeof inner.name === "string"
    ? inner.name
    : undefined
}

/** A title's length and genres, for its library row: only what Radarr or Sonarr know. */
export const runtimeAndGenres = (
  title: { readonly runtime?: number | undefined; readonly genres?: ReadonlyArray<string> | undefined }
): { readonly runtimeMinutes?: number; readonly genres?: ReadonlyArray<string> } => {
  const runtimeMinutes = title.runtime !== undefined && title.runtime > 0 ? Math.round(title.runtime) : undefined
  const genres = title.genres?.filter((genre) => genre.trim() !== "") ?? []
  return {
    ...(runtimeMinutes === undefined ? {} : { runtimeMinutes }),
    ...(genres.length === 0 ? {} : { genres })
  }
}

// The *arrs read languages off the file with MediaInfo, as ISO 639-2 codes joined by "/"
// ("eng/fre"), the bibliographic ones ("fre", "ger") as often as the terminology ones ("fra").
const iso639_1: Readonly<Record<string, string>> = {
  ara: "ar",
  chi: "zh",
  zho: "zh",
  cze: "cs",
  ces: "cs",
  dan: "da",
  dut: "nl",
  nld: "nl",
  eng: "en",
  fin: "fi",
  fre: "fr",
  fra: "fr",
  ger: "de",
  deu: "de",
  gre: "el",
  ell: "el",
  heb: "he",
  hin: "hi",
  hun: "hu",
  ice: "is",
  isl: "is",
  ita: "it",
  jpn: "ja",
  kor: "ko",
  nor: "no",
  nob: "nb",
  nno: "nn",
  per: "fa",
  fas: "fa",
  pol: "pl",
  por: "pt",
  rum: "ro",
  ron: "ro",
  rus: "ru",
  slo: "sk",
  slk: "sk",
  spa: "es",
  swe: "sv",
  tha: "th",
  tur: "tr",
  ukr: "uk",
  vie: "vi"
}

/**
 * A file's languages, in its order and once each: ISO 639-1 when the language has one ("fr"),
 * else the code as the file gives it. "und" (undetermined) says nothing and is left out.
 */
export const fileLanguages = (text: string | undefined): ReadonlyArray<string> => {
  const codes = (text ?? "").split("/").map((code) => code.trim().toLowerCase()).filter((code) =>
    code !== "" && code !== "und"
  )
  return [...new Set(codes.map((code) => iso639_1[code] ?? code))]
}

/** A file of Radarr's `/api/v3/moviefile` or Sonarr's `/api/v3/episodefile`: only what a title's page shows. */
export const ArrFile = Schema.Struct({
  id: Schema.Number,
  /** Sonarr's only. */
  seasonNumber: Schema.optional(Schema.Number),
  size: Schema.optional(Schema.Number),
  /** Where the service has it: the same path in Quai Home when the library is inside the downloads it sees. */
  path: Schema.optional(Schema.String),
  quality: Schema.optional(Schema.Unknown),
  mediaInfo: Schema.optional(Schema.NullOr(Schema.Struct({
    audioLanguages: Schema.optional(Schema.String),
    subtitles: Schema.optional(Schema.String),
    videoCodec: Schema.optional(Schema.String)
  })))
})
export type ArrFile = typeof ArrFile.Type
export const ArrFiles = Schema.Array(ArrFile)

/**
 * The imports of a title's history (Radarr's `/api/v3/history/movie`, Sonarr's `/api/v3/history/series`):
 * which download each file came from. Its whole history, unlike the grabs since a date.
 */
const importFields = {
  eventType: Schema.optional(Schema.String),
  /** The download's id: a torrent's hash. None for a file imported by hand. */
  downloadId: Schema.optional(Schema.NullOr(Schema.String)),
  data: Schema.optional(Schema.NullOr(Schema.Struct({
    /** The file it made in the library: a file replaced since has another id. */
    fileId: Schema.optional(Schema.NullOr(Schema.String)),
    /** The download's own file, where Radarr or Sonarr saw it. */
    droppedPath: Schema.optional(Schema.NullOr(Schema.String))
  })))
}
export const ArrImports = Schema.Array(Schema.Struct(importFields))
export type ArrImports = typeof ArrImports.Type

/** The history's event for a download's file imported. */
export const importedEvent = "downloadFolderImported"

/** The whole library's imports since a date: each with the movie, or the series and the episode, it was for. */
export const LibraryImports = Schema.Array(Schema.Struct({
  ...importFields,
  date: Schema.String,
  movieId: Schema.optional(Schema.Number),
  seriesId: Schema.optional(Schema.Number),
  episodeId: Schema.optional(Schema.Number),
  /** Sonarr's only: an import says its season nowhere else. */
  episode: Schema.optional(Schema.NullOr(Schema.Struct({
    seasonNumber: Schema.Number,
    episodeNumber: Schema.optional(Schema.Number)
  })))
}))
export type LibraryImports = typeof LibraryImports.Type

/** Every file Radarr or Sonarr imported since `ms`, in one call: what Upcoming ties each torrent to its title by. */
export const libraryImportsRead = <S extends "radarr" | "sonarr">(
  service: S,
  ms: number
): Read<LibraryImports> & { readonly service: S } => ({
  service,
  path: historySincePath(ms, importedEvent) + (service === "sonarr" ? "&includeEpisode=true" : ""),
  schema: LibraryImports
})

/** The library's files deleted since a date, each with the movie or the episode it was for, and why it went. */
export const DeletedFiles = Schema.Array(Schema.Struct({
  date: Schema.String,
  movieId: Schema.optional(Schema.Number),
  episodeId: Schema.optional(Schema.Number),
  /** `Upgrade`: another file replaces it. Others: `Manual`, `MissingFromDisk`. */
  data: Schema.optional(Schema.NullOr(Schema.Struct({ reason: Schema.optional(Schema.NullOr(Schema.String)) })))
}))
export type DeletedFiles = typeof DeletedFiles.Type

const fileDeletedEvent = { radarr: "movieFileDeleted", sonarr: "episodeFileDeleted" } as const

/** Every file Radarr or Sonarr deleted since `ms`: what tells a file that replaced another from one the title didn't have. */
export const deletedFilesRead = <S extends "radarr" | "sonarr">(
  service: S,
  ms: number
): Read<DeletedFiles> & { readonly service: S } => ({
  service,
  path: historySincePath(ms, fileDeletedEvent[service]),
  schema: DeletedFiles
})

/** A file as a title's page shows it. */
export const mediaFile = (file: ArrFile): MediaFile => {
  const quality = qualityName(file.quality)
  const videoCodec = file.mediaInfo?.videoCodec?.trim()
  // Radarr or Sonarr on Windows too.
  const name = file.path?.split(/[\\/]/).pop()
  return {
    ...(name === undefined || name === "" ? {} : { name }),
    ...(quality === undefined ? {} : { quality }),
    ...(videoCodec === undefined || videoCodec === "" ? {} : { videoCodec }),
    audioLanguages: fileLanguages(file.mediaInfo?.audioLanguages),
    subtitleLanguages: fileLanguages(file.mediaInfo?.subtitles),
    sizeBytes: file.size ?? 0
  }
}

/** The parts of a row `ManualImport` takes back as they were read: inventing a quality imports a file as what it isn't. */
export const echoed = (row: ManualImportRow) => ({
  ...(row.quality === undefined ? {} : { quality: row.quality }),
  ...(row.languages === undefined ? {} : { languages: row.languages }),
  ...(typeof row.releaseGroup === "string" ? { releaseGroup: row.releaseGroup } : {}),
  ...(row.indexerFlags === undefined ? {} : { indexerFlags: row.indexerFlags })
})

/** `GET /api/v3/config/mediamanagement`: whether imports are hardlinks (the same files) or copies. */
export const MediaManagement = Schema.Struct({ copyUsingHardlinks: Schema.Boolean })

export const mediaManagementRead = <S extends "radarr" | "sonarr">(
  service: S
): Read<typeof MediaManagement.Type> & { readonly service: S } => ({
  service,
  path: "/api/v3/config/mediamanagement",
  schema: MediaManagement
})

/**
 * The one season a release name covers ("S02", "S02E05"). Undefined when it names none or several
 * ("S01-S03", "S01.S02", "Complete"): the release is the whole series, as far as Quai can tell.
 */
export const seasonOfRelease = (name: string): number | undefined => {
  if (/(?:^|[^a-z0-9])s\d{1,2}\s*[-–]\s*s?\d{1,2}(?:[^a-z0-9]|$)/i.test(name)) return undefined
  const seasons = new Set(
    [...name.matchAll(/(?:^|[^a-z0-9])s(\d{1,2})(?:e\d{1,3})*(?=[^a-z0-9]|$)/gi)].map((match) => Number(match[1]))
  )
  return seasons.size === 1 ? [...seasons][0] : undefined
}

/** The release a Radarr or Sonarr grab webhook names: only what the journal shows of it. */
export const GrabRelease = Schema.Struct({
  indexer: Schema.optional(Schema.String),
  releaseTitle: Schema.optional(Schema.String),
  quality: Schema.optional(Schema.String)
})

/** A grab's metadata for the journal, as the webhook says it ("C411 (Prowlarr)"): what it leaves out, none. */
export const grabMetadata = (
  payload: { readonly release?: typeof GrabRelease.Type | undefined }
): { readonly metadata?: ReadonlyArray<JournalMetadatum> } => {
  const release = payload.release
  const metadata = [
    { label: say("arr.indexer"), value: release?.indexer },
    // The same word in French.
    { label: "Release", value: release?.releaseTitle },
    { label: say("arr.quality"), value: release?.quality }
  ].flatMap(({ label, value }) => value === undefined || value === "" ? [] : [{ label, value }])
  return metadata.length === 0 ? {} : { metadata }
}

/** `GET /api/v3/diskspace`: every mount the service sees, the same disk often several times. */
export const DiskSpaces = Schema.Array(Schema.Struct({
  path: Schema.String,
  freeSpace: Schema.Number,
  totalSpace: Schema.Number
}))
export type DiskSpaces = typeof DiskSpaces.Type

/** `GET /api/v3/rootfolder`: where the service keeps its titles. */
export const RootFolders = Schema.Array(Schema.Struct({
  path: Schema.String,
  freeSpace: Schema.optional(Schema.NullOr(Schema.Number))
}))
export type RootFolders = typeof RootFolders.Type

/**
 * What Radarr and Sonarr answer alike, at the same paths of their API v3: the part of a library
 * service's interface (`libraryService.ts`) neither writes for itself.
 */
export const arrLibrary = <S extends "radarr" | "sonarr">(service: S) => {
  type Of<A> = Read<A> & { readonly service: S }
  const queueRowsRead: Of<typeof QueuePage.Type> = {
    service,
    path: `/api/v3/queue?page=1&pageSize=${queuePageSize}`,
    schema: QueuePage,
    keptMs: movingAnswerKeptMs
  }
  const qualityProfiles: Of<typeof QualityProfiles.Type> = { ...qualityProfilesRead(service), service }
  const mountsRead: Of<DiskSpaces> = { service, path: "/api/v3/diskspace", schema: DiskSpaces }
  const rootFoldersRead: Of<RootFolders> = { service, path: "/api/v3/rootfolder", schema: RootFolders }
  const tags: Of<typeof Tags.Type> = { ...tagsRead(service), service }
  return {
    service,
    queueRowsRead,
    qualityProfilesRead: qualityProfiles,
    mountsRead,
    rootFoldersRead,
    tagsRead: tags,
    command: (body: unknown): CallRequest => ({ service, method: "POST", path: "/api/v3/command", body }),
    releasesCall: (query: string): CallRequest => ({ service, method: "GET", path: `/api/v3/release?${query}` }),
    grab: ({ guid, indexerId }: AskedGrab): CallRequest => ({
      service,
      method: "POST",
      path: "/api/v3/release",
      body: { guid, indexerId }
    }),
    manualImportCall: (downloadId: string, hints: string): CallRequest => ({
      service,
      method: "GET",
      path: `/api/v3/manualimport?downloadId=${encodeURIComponent(downloadId)}&filterExistingFiles=true${hints}`
    }),
    unqueue: (queueId: number, { blocklist }: { readonly blocklist: boolean }): CallRequest => ({
      service,
      method: "DELETE",
      path: `/api/v3/queue/${queueId}?removeFromClient=true&blocklist=${blocklist}&skipRedownload=true`
    })
  }
}
