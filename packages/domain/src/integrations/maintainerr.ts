import type { HomeOffline } from "@quai/api"
import { Effect, Option, Schema } from "effect"
import type { Planned } from "../fixes/PlannedDeletion.ts"
import type { HomeReads, Read } from "../home/HomeReads.ts"
import { epochSeconds } from "./arr.ts"

/**
 * Maintainerr (github.com/maintainerr/maintainerr): rules that put what a media server (Plex,
 * Jellyfin, Emby) holds into collections, each taking an action on its media after a number of days.
 * Its API, `/api`, takes no key; it is its own web app's, with no promise to stay as it is: every
 * field Quai doesn't need is left unread. Read against 3.34.0.
 *
 * Its planned deletions (`plannedDeletions`) are made here, in the shape every service's are read in
 * (`fixes/PlannedDeletion.ts`): the media of the collections that delete, but those it excludes.
 */

/** Every collection, with its action and its delay. */
export const collectionsPath = "/api/collections"

/** How many media, or exclusions, of a collection are read: more than a collection waits with. */
const pageSize = 500

/** A collection's media, the soonest to go first, each with what the media server says of it. */
export const mediaPath = (collectionId: number) => `/api/collections/media/${collectionId}/content/1?size=${pageSize}`

/** What a collection leaves alone: the exclusions of its rule group, and those of every rule. */
export const exclusionsPath = (collectionId: number) =>
  `/api/collections/exclusions/${collectionId}/content/1?size=${pageSize}`

/** Excludes a media (POST), or takes its exclusion back. */
export const exclusionPath = "/api/rules/exclusion"

/**
 * What a collection does to its media once their delay is over (`ServarrAction`, a number). The ones
 * that take files off the disk: delete, unmonitor and delete (all, or the existing ones), delete and
 * the show with it once empty. The others (unmonitor, do nothing, another quality profile) leave
 * them.
 */
const deletingActions = new Set([0, 1, 2, 5])

/** `Collection` (collections/entities/collection.entities.ts), only the fields Quai reads. */
const Collection = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  /** What its media are: "movie", "show", "season", "episode". */
  type: Schema.String,
  isActive: Schema.Boolean,
  arrAction: Schema.Number,
  /** None: its media wait for good. */
  deleteAfterDays: Schema.optional(Schema.NullOr(Schema.Number))
})
export type Collection = typeof Collection.Type

export const Collections = Schema.Array(Collection)

/** `GET /app/status`, read for its version alone. Its API takes no key. */
const Status = Schema.Struct({ version: Schema.String })
export const statusRead: Read<typeof Status.Type> = {
  service: "maintainerr",
  path: "/api/app/status",
  schema: Status,
  tolerated: true
}

export const collectionsRead: Read<typeof Collections.Type> = {
  service: "maintainerr",
  path: collectionsPath,
  schema: Collections
}

/** `CollectionMedia`, with the media server's item (`MediaItemWithParent`): only the fields Quai reads. */
const Media = Schema.Struct({
  /** Maintainerr's id of this media in this collection. */
  id: Schema.Number,
  collectionId: Schema.Number,
  /** The media server's id of it: a Plex rating key, a Jellyfin or Emby id. */
  mediaServerId: Schema.String,
  /** The title's TMDB id: a season's or an episode's is its series'. */
  tmdbId: Schema.optional(Schema.NullOr(Schema.Number)),
  /** The day it entered the collection, at midnight UTC: its delay counts from then. */
  addDate: Schema.String,
  sizeBytes: Schema.optional(Schema.NullOr(Schema.Number)),
  /** None when the media server no longer has it. */
  mediaData: Schema.optional(Schema.NullOr(Schema.Struct({
    title: Schema.String,
    year: Schema.optional(Schema.NullOr(Schema.Number)),
    /** A season's number, an episode's number in its season. */
    index: Schema.optional(Schema.NullOr(Schema.Number)),
    /** An episode's season number. */
    parentIndex: Schema.optional(Schema.NullOr(Schema.Number)),
    /** A season's series, an episode's season. */
    parentId: Schema.optional(Schema.NullOr(Schema.String)),
    /** An episode's series. */
    grandparentId: Schema.optional(Schema.NullOr(Schema.String)),
    /** The series' title, of a season or an episode. */
    grandparentTitle: Schema.optional(Schema.NullOr(Schema.String))
  })))
})
export type Media = typeof Media.Type

export const MediaPage = Schema.Struct({ items: Schema.Array(Media) })

export const mediaRead = (collectionId: number): Read<typeof MediaPage.Type> => ({
  service: "maintainerr",
  path: mediaPath(collectionId),
  schema: MediaPage
})

/** `Exclusion` (rules/entities/exclusion.entities.ts), only the fields Quai reads. */
const Exclusion = Schema.Struct({ mediaServerId: Schema.String })

export const ExclusionPage = Schema.Struct({ items: Schema.Array(Exclusion) })

export const exclusionsRead = (collectionId: number): Read<typeof ExclusionPage.Type> => ({
  service: "maintainerr",
  path: exclusionsPath(collectionId),
  schema: ExclusionPage
})

/** A collection that deletes its media on its own, after a delay: active, a deleting action, a number of days. */
export const deletes = (collection: Collection): collection is Collection & { readonly deleteAfterDays: number } =>
  collection.isActive && deletingActions.has(collection.arrAction) &&
  collection.deleteAfterDays !== undefined && collection.deleteAfterDays !== null

/**
 * Whether Maintainerr leaves a media alone: it is excluded, or the season or series it is part of is.
 * An excluded media stays in its collection until the rules run again, and isn't deleted meanwhile.
 */
export const isExcluded = (media: Media, excluded: ReadonlySet<string>): boolean =>
  [media.mediaServerId, media.mediaData?.parentId, media.mediaData?.grandparentId].some((id) =>
    typeof id === "string" && excluded.has(id)
  )

const twoDigits = (value: number) => String(value).padStart(2, "0")

/** The movie's or the series' title: a season or an episode is found in the library by its series'. */
const titleOf = (type: string, data: NonNullable<Media["mediaData"]>): string =>
  type === "season" || type === "episode" ? data.grandparentTitle ?? data.title : data.title

/** "Severance S01", "Severance S01E02": a season or an episode after its series' title; none for a whole title. */
const shownAsOf = (type: string, data: NonNullable<Media["mediaData"]>): string | undefined => {
  const series = titleOf(type, data)
  const number = data.index ?? undefined
  if (type === "season" && number !== undefined) return `${series} S${twoDigits(number)}`
  const season = data.parentIndex ?? undefined
  if (type === "episode" && number !== undefined && season !== undefined) {
    return `${series} S${twoDigits(season)}E${twoDigits(number)}`
  }
  return undefined
}

/** How much of its title a media is: a movie's or a show's whole, a season, or less (an episode). */
const scopeOf = (type: string, data: NonNullable<Media["mediaData"]>): Pick<Planned, "scope" | "seasonNumber"> => {
  if (type === "movie" || type === "show") return { scope: "whole" }
  const seasonNumber = data.index ?? undefined
  return type === "season" && seasonNumber !== undefined ? { scope: "season", seasonNumber } : { scope: "part" }
}

const dayInSeconds = 86_400

/**
 * A collection's media as a planned deletion: Maintainerr deletes it at the first run of its
 * collection handler once the collection's days have passed since the media entered it. Quai doesn't
 * read that handler's schedule (it comes with every key Maintainerr holds), so `deletesAt` is the
 * earliest it goes, never `exact`. None for a media the media server no longer has: nothing names it.
 */
export const plannedOf = (
  collection: Collection & { readonly deleteAfterDays: number },
  media: Media
): Planned | undefined => {
  const data = media.mediaData ?? undefined
  const since = epochSeconds(media.addDate)
  if (data === undefined || since === undefined) return undefined
  const whole = collection.type === "movie" || collection.type === "show"
  const shownAs = shownAsOf(collection.type, data)
  return {
    service: "maintainerr",
    id: media.id,
    mediaServerId: media.mediaServerId,
    title: titleOf(collection.type, data),
    ...(shownAs === undefined ? {} : { shownAs }),
    // A season's year is its own, not its series': only a whole title's helps to find it.
    year: whole ? data.year ?? undefined : undefined,
    tmdbId: media.tmdbId ?? undefined,
    media: collection.type === "movie" ? "movie" : "series",
    ...scopeOf(collection.type, data),
    sizeBytes: media.sizeBytes ?? undefined,
    // Maintainerr says no more of why than the collection its rules put it in.
    reason: collection.title,
    since,
    deletesAt: since + collection.deleteAfterDays * dayInSeconds,
    exact: false,
    operation: "delete"
  }
}

/** What Maintainerr answered of one collection that deletes. */
export interface CollectionReading {
  readonly collection: Collection & { readonly deleteAfterDays: number }
  readonly media: ReadonlyArray<Media>
  /** The media server's ids of what it excludes from this collection. */
  readonly excluded: ReadonlySet<string>
}

/** Every planned deletion: the media of the collections that delete, but those excluded. Soonest first. */
export const plannedDeletions = (readings: ReadonlyArray<CollectionReading>): ReadonlyArray<Planned> =>
  readings
    .flatMap(({ collection, excluded, media }) =>
      media.flatMap((entry) => {
        if (isExcluded(entry, excluded)) return []
        const planned = plannedOf(collection, entry)
        return planned === undefined ? [] : [planned]
      })
    )
    .sort((left, right) => left.deletesAt - right.deletesAt)

/**
 * Maintainerr's planned deletions, read: its collections, then the media and the exclusions of each
 * one that deletes. None when it didn't answer one of them: a collection half read would say a kept
 * title goes.
 */
export const plannedDeletionsRead = (
  reads: HomeReads["Service"]
): Effect.Effect<Option.Option<ReadonlyArray<Planned>>, HomeOffline> =>
  Effect.gen(function*() {
    const collections = yield* reads.read(collectionsRead)
    if (Option.isNone(collections)) return Option.none()
    const readings = yield* Effect.forEach(collections.value.filter(deletes), (collection) =>
      Effect.map(
        Effect.all([reads.read(mediaRead(collection.id)), reads.read(exclusionsRead(collection.id))], {
          concurrency: "unbounded"
        }),
        ([media, exclusions]) =>
          Option.map(Option.all([media, exclusions]), ([page, excluded]): CollectionReading => ({
            collection,
            media: page.items,
            excluded: new Set(excluded.items.map((exclusion) => exclusion.mediaServerId))
          }))
      ), { concurrency: "unbounded" })
    return Option.map(Option.all(readings), plannedDeletions)
  })

/** What excluding a media asks: for every rule, so no collection takes it again. */
export const exclusionBody = (mediaServerId: string) => ({ mediaId: mediaServerId })

/**
 * Maintainerr answers 201 to an exclusion it didn't make (a media its media server doesn't know:
 * `{"code":0,"result":"Failed - no metadata"}`): only `code` 1 says it did.
 */
const ExclusionAnswer = Schema.fromJsonString(Schema.Struct({ code: Schema.Number }))

/** Whether Maintainerr's answer to an exclusion says it made it. */
export const excludedBy = (body: string): boolean =>
  Option.match(Schema.decodeUnknownOption(ExclusionAnswer)(body), {
    onNone: () => false,
    onSome: (answer) => answer.code === 1
  })
