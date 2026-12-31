import {
  CantDelete,
  type DeleteTitle as Choice,
  LibraryFailed,
  type LibraryService,
  say,
  sayCount,
  type TitleDeleted,
  type TitleDeletion,
  type TitleKind,
  type TitleTorrent
} from "@quai/api"
import { Clock, Context, Effect, Layer, Result } from "effect"
import { HttpApiError } from "effect/http-api"
import { Activities } from "../flows/Activities.ts"
import { movieKey, seriesKey } from "../flows/Events.ts"
import { type CopiesLeft, copiesLeftWords } from "../gone/Gone.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { type Asking, signing } from "../home/Signing.ts"
import { type ArrFile, isStillDownloading } from "../integrations/arr.ts"
import { libraryServiceOf } from "../integrations/libraryServices.ts"
import { Seerr } from "../integrations/seerr.ts"
import { episodesRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { Notifier } from "../push/Notifier.ts"
import { DiskReadings } from "../storage/DiskReadings.ts"
import { holdsOf } from "../storage/MediaDisks.ts"
import { Owners, removeWithFiles } from "../storage/TorrentRemoval.ts"
import * as LibraryId from "./LibraryId.ts"
import { deleteSeason, deletionSpace, hasNextSeasons, keepForNextSeasons, seasonShare } from "./TitleDeletion.ts"
import { awaitsEpisodes, seasonName } from "./TitleDetail.ts"
import { serviceName, type TitleError, TitleReads } from "./TitleReads.ts"

/**
 * Deleting a whole series' files takes Sonarr a while on a slow disk. Under what the Cloud waits for
 * the whole request (`appRequestTimeoutSeconds`), so the torrents and Seerr have their time too.
 */
const filesTimeoutMs = 40_000

/** What goes: the title's files and torrents, or one season's share of them. */
interface Going {
  readonly files: ReadonlyArray<ArrFile>
  readonly torrents: ReadonlyArray<TitleTorrent>
  /** A season's torrents that hold another season too; none to speak of for a whole title. */
  readonly staying?: ReadonlyArray<TitleTorrent>
}

/** What Delete is asked for: a movie, a series, or one season of it. */
interface TitleToDelete {
  /** Radarr's or Sonarr's id. */
  readonly id: number
  readonly kind: TitleKind
  readonly service: LibraryService
  readonly title: string
  /** What the journal and the disk mark call what goes: a season's says which. */
  readonly shownTitle: string
  readonly tmdbId: number | undefined
  /** What its activities are known by. */
  readonly key: string
  /** A whole series that may stay for its next seasons. */
  readonly nextSeasons: boolean
  /** Undefined for a whole title. */
  readonly season: number | undefined
}

/** A deletion worked out: what the app is told of it, and what carrying it out takes. */
interface WorkedOutDeletion {
  readonly title: TitleToDelete
  readonly deletion: TitleDeletion
  readonly files: ReadonlyArray<ArrFile>
  readonly owners: Owners
  /** A copy of its files is neither the library's nor one of its torrents'. */
  readonly copyElsewhere: boolean
}

/** Delete, refused to an iPhone that doesn't sign its requests. */
const signingToDelete = (device: Asking) =>
  signing(device, () => new CantDelete({ message: say("deleteTitle.pairAgain") }))

/**
 * Delete (GLOSSARY): a title out of the library with its files, by someone, after a confirmation
 * that says what goes. Radarr or Sonarr first: refused there, nothing else goes. Then its activities
 * (a search that won't find it any more), the torrents the confirmation showed, when they were to go
 * too, and Seerr's requests, unless it is kept in Seerr: what doesn't follow is said. One season of a series (`series:<id>:s<n>`)
 * goes the same way, its series staying where it is: only the season's files and the torrents that
 * hold no other season.
 */
export class DeleteTitle extends Context.Service<DeleteTitle, {
  /** What deleting it would take. `CantDelete` while it downloads, or for an iPhone that doesn't sign. */
  readonly deletion: (
    device: Asking,
    libraryId: LibraryId.LibraryId
  ) => Effect.Effect<TitleDeletion, TitleError | CantDelete>
  readonly delete: (
    device: Asking,
    libraryId: LibraryId.LibraryId,
    choice: Choice
  ) => Effect.Effect<TitleDeleted, TitleError | CantDelete>
}>()("quai/DeleteTitle") {
  static readonly layer = Layer.effect(
    DeleteTitle,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const titles = yield* TitleReads
      const seerr = yield* Seerr
      const journal = yield* Journal
      const diskReadings = yield* DiskReadings
      const activities = yield* Activities
      const notifier = yield* Notifier

      /** The movie, the series or the one season of it, as Delete needs it. An episode isn't found. */
      const titleOf = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*(): Effect.fn.Return<TitleToDelete, TitleError> {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined || parsed.episode !== undefined) return yield* new HttpApiError.NotFound()
          const { id, kind, season } = parsed
          if (kind === "movie") {
            const { title, tmdbId } = yield* titles.movieOf(id)
            return {
              id,
              kind,
              service: "radarr",
              title,
              shownTitle: title,
              tmdbId,
              key: movieKey(tmdbId),
              nextSeasons: false,
              season: undefined
            }
          }
          const { status, title, tmdbId, tvdbId } = yield* titles.seriesOf(id)
          return {
            id,
            kind,
            service: "sonarr",
            title,
            shownTitle: season === undefined ? title : `${title} · ${seasonName(season)}`,
            tmdbId,
            key: seriesKey(tvdbId),
            nextSeasons: season === undefined && hasNextSeasons(status),
            season
          }
        })

      /** Refused while Radarr or Sonarr has a download of it: its import would come after. */
      const notDownloading = (title: TitleToDelete) =>
        Effect.gen(function*() {
          const library = libraryServiceOf(title.kind)
          const queue = yield* titles.required(library.queueRowsRead)
          const queued = queue.records.some((row) =>
            library.queuedTitle(row) === title.id && isStillDownloading(row) &&
            // A season's: another season's download isn't in its way.
            (title.season === undefined || row.seasonNumber === title.season)
          )
          if (queued) {
            return yield* new CantDelete({
              message: say("deleteTitle.queued", { service: serviceName[title.service] })
            })
          }
        })

      /**
       * A season goes only once nothing of it is still to come: Sonarr stops monitoring it, which would
       * cut the episodes it has yet to download as they air. One Sonarr doesn't know isn't found.
       */
      const seasonOver = (title: TitleToDelete) =>
        Effect.gen(function*() {
          if (title.season === undefined) return
          const allEpisodes = yield* titles.required(episodesRead(title.id))
          const episodes = allEpisodes.filter((episode) => episode.seasonNumber === title.season)
          if (episodes.length === 0) return yield* new HttpApiError.NotFound()
          if (awaitsEpisodes(episodes, Math.floor((yield* Clock.currentTimeMillis) / 1000))) {
            return yield* new CantDelete({
              message: say("deleteTitle.seasonNotOver", { season: seasonName(title.season) })
            })
          }
        })

      const workedOut = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*(): Effect.fn.Return<WorkedOutDeletion, TitleError | CantDelete> {
          const title = yield* titleOf(libraryId)
          const [seeded] = yield* Effect.all([
            titles.seeded(LibraryId.titleOf(libraryId)),
            notDownloading(title),
            seasonOver(title)
          ], { concurrency: "unbounded" })
          const going: Going = title.season === undefined ? seeded : seasonShare(seeded, title.season)
          if (title.season !== undefined && going.files.length === 0) {
            return yield* new CantDelete({
              message: say("deleteTitle.seasonNoFile", { season: seasonName(title.season) })
            })
          }
          const owners = new Owners(seeded.finishedTorrents)
          const space = deletionSpace({
            ...seeded,
            files: going.files,
            torrents: going.torrents.map(({ torrent }) => torrent.hash),
            allAnswered: seeded.unavailable.length === 0
          })
          const copyElsewhere = space?.copyElsewhere === true
          const deletion: TitleDeletion = {
            title: title.title,
            kind: title.kind,
            ...(title.season === undefined ? {} : { season: title.season }),
            sizeBytes: going.files.reduce((total, file) => total + (file.size ?? 0), 0),
            torrents: going.torrents,
            ...(going.staying === undefined ? {} : { staying: going.staying }),
            torrentsCanGo: going.torrents.length > 0 &&
              going.torrents.every(({ torrent }) => owners.removersOf(torrent.hash) !== undefined),
            ...(space === undefined
              ? {}
              : { spaceBack: { leaveSeeding: space.leaveSeeding, withTorrents: space.withTorrents } }),
            othersMaySeed: (space === undefined || copyElsewhere) && going.files.length > 0 &&
              seeded.finishedTorrents.answers.length > 0,
            nextSeasons: title.nextSeasons,
            // A season's series stays in Seerr.
            seerr: title.season === undefined && (yield* reads.services).includes("seerr")
          }
          return { title, deletion, files: going.files, owners, copyElsewhere }
        })

      /** Why the choice doesn't fit the title. */
      const misfit = ({ deletion }: WorkedOutDeletion, choice: Choice) => {
        if (choice.keepForNextSeasons && !deletion.nextSeasons) {
          if (deletion.kind === "movie") return say("deleteTitle.movieNoSeasons")
          return deletion.season === undefined ? say("deleteTitle.seriesOver") : say("deleteTitle.seasonSeriesStays")
        }
        if (choice.torrents.length > 0 && deletion.torrents.length > 0 && !deletion.torrentsCanGo) {
          return say("deleteTitle.torrentFilesStay")
        }
        // Seerr would see nothing go, and show it as requested for good.
        if (choice.keepInSeerr === true && deletion.seerr && deletion.sizeBytes === 0) {
          return say("deleteTitle.noFileToKeepInSeerr")
        }
        return undefined
      }

      /** What Radarr or Sonarr is asked, the files' deletion last. */
      const libraryCalls = ({ files, title }: WorkedOutDeletion, keep: boolean): ReadonlyArray<CallRequest> => {
        if (title.season !== undefined) return deleteSeason(title.id, title.season, files)
        if (keep) return keepForNextSeasons(title.id, files)
        return [libraryServiceOf(title.kind).delete(title.id, { files: true })]
      }

      /** Out of Radarr or Sonarr, with its files; or only its files, for its next seasons or of one season. */
      const fromLibrary = (workedOutDeletion: WorkedOutDeletion, keep: boolean, device: string) => {
        const { title } = workedOutDeletion
        const calls = libraryCalls(workedOutDeletion, keep)
        return journal.outcome(
          {
            level: "info",
            source: title.service,
            kind: "library.delete",
            title: title.title,
            text: keep
              ? say("deleteTitle.filesDeletedFrom", { title: title.title, device })
              : say("deleteTitle.deletedFrom", { title: title.shownTitle, device }),
            headline: title.shownTitle,
            subline: keep
              ? say("deleteTitle.filesDeleted")
              : say("deleteTitle.deletedWithFiles"),
            ...(keep
              ? {
                metadata: [{
                  label: say("deleteTitle.kept"),
                  value: say("deleteTitle.forNextSeasons")
                }]
              }
              : {})
          },
          Effect.forEach(
            calls,
            (call, index) =>
              reads.write(
                call,
                (message) => new LibraryFailed({ message }),
                // The last call is the one that deletes the files.
                index === calls.length - 1 ? { timeoutMs: filesTimeoutMs } : {}
              ),
            { discard: true }
          )
        )
      }

      /** What follows, done or said in words: the title has left already, so it never fails. */
      const following = <E extends { readonly message: string }>(
        stillThere: string,
        effect: Effect.Effect<unknown, E>
      ) =>
        effect.pipe(
          Effect.as([]),
          Effect.catch((error) =>
            Effect.succeed([say("deleteTitle.stillBecause", { still: stillThere, why: error.message })])
          )
        )

      /** Each client's torrents, out with their files. Gives those that went, and what is still there. */
      const removeTorrents = ({ owners, title }: WorkedOutDeletion, hashes: ReadonlyArray<string>) =>
        Effect.forEach(owners.removalsOf(hashes), ({ client, hashes: clientHashes }) =>
          following(
            say("deleteTitle.clientStillHas", {
              name: client.name,
              torrents: sayCount("deleteTitle.torrents", clientHashes.length)
            }),
            journal.outcome(
              {
                level: "info",
                source: client.service,
                kind: "library.delete",
                title: title.title,
                text: `${
                  sayCount("deleteTitle.torrentsRemovedOf", clientHashes.length, { title: title.shownTitle })
                }${client.journaled}`,
                headline: title.shownTitle,
                subline: `${sayCount("deleteTitle.torrentsRemoved", clientHashes.length)}${client.journaled}`
              },
              removeWithFiles(reads, client, clientHashes, (message) => new LibraryFailed({ message }))
            )
          ))

      const fromSeerr = ({ deletion, title }: WorkedOutDeletion) =>
        Effect.gen(function*() {
          if (!deletion.seerr) return
          if (title.tmdbId === undefined || title.tmdbId <= 0) {
            return yield* new LibraryFailed({
              message: say("deleteTitle.noTmdbId", { service: serviceName[title.service] })
            })
          }
          const seerrTitle = yield* Effect.result(seerr.heldAs(title.kind, title.tmdbId))
          // Nothing to say of a title Seerr never had.
          if (Result.isSuccess(seerrTitle) && seerrTitle.success === undefined) return
          yield* journal.outcome(
            {
              level: "info",
              source: "seerr",
              kind: "library.delete",
              title: title.title,
              text: say("deleteTitle.removedWithRequestsOf", { title: title.title }),
              headline: title.title,
              subline: say("deleteTitle.removedWithRequests")
            },
            Effect.flatMap(Effect.fromResult(seerrTitle), (id) => id === undefined ? Effect.void : seerr.drop(id))
          )
        })

      /**
       * Its gone mark, on the disks that hold its kind: the space back, else the copies that keep its files, when
       * Quai is sure. `torrentsGone`: how many of its torrents went, undefined when that isn't sure.
       */
      const mark = (
        { copyElsewhere, deletion, title }: WorkedOutDeletion,
        torrentsGone: number | undefined,
        spaceBack: number | undefined
      ) =>
        Effect.gen(function*() {
          if (deletion.sizeBytes === 0) return
          const spaceCameBack = spaceBack !== undefined && spaceBack > 0
          const torrentsSeeding = torrentsGone === undefined ? 0 : deletion.torrents.length - torrentsGone
          const copyLeft: CopiesLeft | undefined = copyElsewhere ? { elsewhere: true } : undefined
          const copiesLeft = torrentsSeeding > 0 ? { torrents: torrentsSeeding } : copyLeft
          yield* diskReadings.gone({
            service: title.service,
            at: yield* Clock.currentTimeMillis,
            title: title.shownTitle,
            detail: `${say("deleteTitle.deleted")}${spaceCameBack ? "" : copiesLeftWords(copiesLeft)}`,
            ...(spaceCameBack ? { bytes: spaceBack } : {}),
            holds: holdsOf[title.service]
          })
        })

      /** The space surely back, `gone` of its torrents gone with it; undefined: which of them went isn't sure. */
      const spaceBackOf = (
        { deletion: { spaceBack, torrents } }: WorkedOutDeletion,
        torrentsGone: number | undefined
      ) => {
        if (spaceBack === undefined || torrentsGone === 0) return spaceBack?.leaveSeeding
        if (torrentsGone === torrents.length) return spaceBack.withTorrents
        // Some gone, not all: what the library alone held is back, and maybe more. Nothing isn't said.
        return spaceBack.leaveSeeding > 0 ? spaceBack.leaveSeeding : undefined
      }

      return {
        deletion: (device, libraryId) =>
          Effect.andThen(signingToDelete(device), Effect.map(workedOut(libraryId), (found) => found.deletion)),
        delete: (device, libraryId, choice) =>
          Effect.gen(function*() {
            yield* signingToDelete(device)
            const workedOutDeletion = yield* workedOut(libraryId)
            const misfitReason = misfit(workedOutDeletion, choice)
            if (misfitReason !== undefined) return yield* new CantDelete({ message: misfitReason })
            const chosenHashes = new Set(choice.torrents.map((hash) => hash.toLowerCase()))
            // Those chosen that are the title's still: one that isn't stays.
            const hashes = workedOutDeletion.deletion.torrents.map(({ torrent }) => torrent.hash)
              .filter((hash) => chosenHashes.has(hash.toLowerCase()))
            yield* fromLibrary(workedOutDeletion, choice.keepForNextSeasons, device.name)
            const wholeTitle = workedOutDeletion.title.season === undefined
            // Kept for its next seasons too: what they followed is gone. A new season's grab starts its own.
            // A season's series goes on: its activities are another season's.
            if (wholeTitle) yield* activities.deleted(workedOutDeletion.title.key, notifier.send)
            const torrentsStill = (yield* removeTorrents(workedOutDeletion, hashes)).flat()
            // Kept for its next seasons, or less one season, it stays in Seerr, which sees its files
            // gone at its own check. So does one kept in Seerr, which then shows it as deleted.
            const seerrStill = choice.keepForNextSeasons || choice.keepInSeerr === true || !wholeTitle
              ? []
              : yield* following(
                say("deleteTitle.seerrStillHas"),
                fromSeerr(workedOutDeletion)
              )
            // A client refused: which of its torrents went isn't sure.
            const torrentsGone = torrentsStill.length === 0 ? hashes.length : undefined
            const spaceBack = spaceBackOf(workedOutDeletion, torrentsGone)
            yield* mark(workedOutDeletion, torrentsGone, spaceBack)
            return {
              ...(spaceBack === undefined ? {} : { spaceBack }),
              notFollowed: [...torrentsStill, ...seerrStill]
            }
          })
      } satisfies DeleteTitle["Service"]
    })
  ).pipe(Layer.provide(TitleReads.layer))
}
