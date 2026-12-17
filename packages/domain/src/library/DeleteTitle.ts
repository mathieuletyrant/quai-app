import {
  CantDelete,
  type CurrentDevice,
  type DeleteTitle as Choice,
  type DownloadClientService,
  journalSourceNames,
  LibraryFailed,
  type TitleDeleted,
  type TitleDeletion
} from "@quai/api"
import { Clock, Context, Effect, Layer, Result } from "effect"
import { type CopiesLeft, copiesLeftWords } from "../gone/Gone.ts"
import { HomeChanges } from "../home/HomeChanges.ts"
import { type CallRequest, type DiskFile, HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import type { ArrFile } from "../integrations/arr.ts"
import type { FreeingClient } from "../integrations/downloadClients.ts"
import { deleteMovie, radarrQueueRowsRead } from "../integrations/radarr.ts"
import { Seerr } from "../integrations/seerr.ts"
import { deleteSeries, sonarrQueueRowsRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { DiskReadings } from "../storage/DiskReadings.ts"
import { ownersOf, removersOf, removeWithFiles } from "../storage/TorrentRemoval.ts"
import type * as LibraryId from "./LibraryId.ts"
import { deletionSpace, hasNextSeasons, keepForNextSeasons } from "./TitleDeletion.ts"
import { serviceName, type TitleError, TitleReads, wholeTitle } from "./TitleReads.ts"

/**
 * Deleting a whole series' files takes Sonarr a while on a slow disk. Under what the Cloud waits for
 * the whole request (`appRequestTimeoutSeconds`), so the torrents and Seerr have their time too.
 */
const filesTimeoutMs = 40_000

/** The iPhone that asks. */
type Asking = Pick<CurrentDevice["Service"], "name" | "signs">

/**
 * Only for an iPhone that signs its requests: Quai Cloud, which carries them, could make one for an
 * iPhone known by its token alone.
 */
const signing = (device: Asking) =>
  device.signs
    ? Effect.void
    : Effect.fail(
      new CantDelete({
        message: "This iPhone was paired before its requests were signed. Pair it again to delete from it."
      })
    )

const torrentsText = (count: number) => `${count} torrent${count === 1 ? "" : "s"}`

/**
 * Delete (GLOSSARY): a title out of the library with its files, by someone, after a confirmation
 * that says what goes. Radarr or Sonarr first: refused there, nothing else goes. Then the torrents
 * the confirmation showed, when they were to go too, and Seerr's requests: what doesn't follow is said.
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
      const changes = yield* HomeChanges
      const link = yield* HomeLink

      /** The movie or the series, as Delete needs it. */
      const titleOf = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const { id, kind } = yield* wholeTitle(libraryId)
          if (kind === "movie") {
            const { title, tmdbId } = yield* titles.movieOf(id)
            return { id, kind, service: "radarr" as const, title, tmdbId, nextSeasons: false }
          }
          const { status, title, tmdbId } = yield* titles.seriesOf(id)
          return { id, kind, service: "sonarr" as const, title, tmdbId, nextSeasons: hasNextSeasons(status) }
        })

      /** Refused while Radarr or Sonarr has a download of it: its import would come after. */
      const notDownloading = (title: Effect.Success<ReturnType<typeof titleOf>>) =>
        Effect.gen(function*() {
          const queue = yield* titles.required(title.kind === "movie" ? radarrQueueRowsRead : sonarrQueueRowsRead)
          const queued = queue.records.some((row) =>
            (title.kind === "movie" ? row.movieId : row.seriesId) === title.id &&
            row.trackedDownloadState !== "imported"
          )
          if (queued) {
            return yield* new CantDelete({
              message: `${
                serviceName[title.service]
              } still has a download of it in its queue: wait for it, or remove it first`
            })
          }
        })

      /** The title's files on the disk, by their id: those Quai Home sees, at the path Radarr or Sonarr has them. */
      const onDisk = (files: ReadonlyArray<ArrFile>) =>
        Effect.gen(function*() {
          const placed = files.flatMap(({ id, path }) => path === undefined ? [] : [{ id, path }])
          if (placed.length === 0) return new Map<number, DiskFile>()
          const seen = yield* Effect.mapError(link.files(placed.map(({ path }) => path)), toOffline)
          return new Map(placed.flatMap(({ id }, index): ReadonlyArray<[number, DiskFile]> => {
            const file = seen[index]
            return file === undefined ? [] : [[id, file]]
          }))
        })

      const workedOut = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const title = yield* titleOf(libraryId)
          const [seeded] = yield* Effect.all([titles.seeded(libraryId), notDownloading(title)], {
            concurrency: "unbounded"
          })
          const owners = ownersOf(seeded.finished)
          const space = deletionSpace({
            ...seeded,
            library: yield* onDisk(seeded.files),
            torrents: seeded.torrents.map(({ torrent }) => torrent.hash),
            allAnswered: seeded.unavailable.length === 0
          })
          const copyElsewhere = space?.copyElsewhere === true
          const deletion: TitleDeletion = {
            title: title.title,
            kind: title.kind,
            sizeBytes: seeded.files.reduce((total, file) => total + (file.size ?? 0), 0),
            torrents: seeded.torrents,
            torrentsCanGo: seeded.torrents.length > 0 &&
              seeded.torrents.every(({ torrent }) => removersOf(owners, torrent.hash) !== undefined),
            ...(space === undefined
              ? {}
              : { spaceBack: { leaveSeeding: space.leaveSeeding, withTorrents: space.withTorrents } }),
            othersMaySeed: (space === undefined || copyElsewhere) && seeded.files.length > 0 &&
              seeded.finished.length > 0,
            nextSeasons: title.nextSeasons,
            seerr: (yield* reads.services).includes("seerr")
          }
          return { title, deletion, files: seeded.files, owners, copyElsewhere }
        })

      type WorkedOut = Effect.Success<ReturnType<typeof workedOut>>

      /** The torrents to delete: those chosen that are the title's still. One that isn't stays. */
      const torrentsToGo = ({ deletion }: WorkedOut, choice: Choice) => {
        const chosen = new Set(choice.torrents.map((hash) => hash.toLowerCase()))
        return deletion.torrents.map(({ torrent }) => torrent.hash).filter((hash) => chosen.has(hash.toLowerCase()))
      }

      /** Why the choice doesn't fit the title. */
      const misfit = ({ deletion }: WorkedOut, choice: Choice) => {
        if (choice.keepForNextSeasons && !deletion.nextSeasons) {
          return deletion.kind === "movie" ? "A movie has no seasons" : "It's over: no season will come"
        }
        if (choice.torrents.length > 0 && deletion.torrents.length > 0 && !deletion.torrentsCanGo) {
          return "Its download client can't delete a torrent's files"
        }
        return undefined
      }

      /** Out of Radarr or Sonarr, with its files; or only its files, for its next seasons. */
      const fromLibrary = ({ files, title }: WorkedOut, keep: boolean, device: string) => {
        const calls: ReadonlyArray<CallRequest> = keep
          ? keepForNextSeasons(title.id, files)
          : [(title.kind === "movie" ? deleteMovie : deleteSeries)(title.id, { files: true })]
        return journal.outcome(
          {
            level: "info",
            source: title.service,
            kind: "library.delete",
            title: title.title,
            text: keep
              ? `Deleted the files of ${title.title}, kept for its next seasons, from ${device}`
              : `Deleted ${title.title} with its files from ${device}`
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
      const following = <E extends { readonly message: string }>(still: string, effect: Effect.Effect<unknown, E>) =>
        effect.pipe(Effect.as([]), Effect.catch((error) => Effect.succeed([`${still}: ${error.message}`])))

      /** Each client's torrents, out with their files. Gives those that went, and what is still there. */
      const removeTorrents = ({ owners, title }: WorkedOut, hashes: ReadonlyArray<string>) =>
        Effect.gen(function*() {
          const byClient = new Map<FreeingClient, Array<string>>()
          for (const hash of hashes) {
            for (const client of removersOf(owners, hash) ?? []) {
              byClient.set(client, [...(byClient.get(client) ?? []), hash])
            }
          }
          return yield* Effect.forEach(byClient, ([client, theirs]) => {
            const name = journalSourceNames[client.service satisfies DownloadClientService]
            return following(
              `${name} still has ${torrentsText(theirs.length)}`,
              journal.outcome(
                {
                  level: "info",
                  source: client.service,
                  kind: "library.delete",
                  title: title.title,
                  text: `Removed ${torrentsText(theirs.length)} with their files: ${title.title}`
                },
                removeWithFiles(reads, client, theirs, (message) => new LibraryFailed({ message }))
              )
            )
          })
        })

      const fromSeerr = ({ deletion, title }: WorkedOut) =>
        Effect.gen(function*() {
          if (!deletion.seerr) return
          if (title.tmdbId === undefined || title.tmdbId <= 0) {
            return yield* new LibraryFailed({ message: `${serviceName[title.service]} doesn't know its TMDB id` })
          }
          const held = yield* Effect.result(seerr.heldAs(title.kind, title.tmdbId))
          // Nothing to say of a title Seerr never had.
          if (Result.isSuccess(held) && held.success === undefined) return
          yield* journal.outcome(
            {
              level: "info",
              source: "seerr",
              kind: "library.delete",
              title: title.title,
              text: `Removed with its requests: ${title.title}`
            },
            Effect.flatMap(Effect.fromResult(held), (id) => id === undefined ? Effect.void : seerr.drop(id))
          )
        })

      /** The copies that keep its files, when Quai is sure; `torrents`: those of the title that still seed it. */
      const copiesLeft = ({ copyElsewhere }: WorkedOut, torrents: number | undefined): CopiesLeft | undefined => {
        if (torrents !== undefined && torrents > 0) return { torrents }
        return copyElsewhere ? { elsewhere: true } : undefined
      }

      /** Its gone mark, on the disks that hold its kind. */
      const mark = ({ deletion, title }: WorkedOut, left: CopiesLeft | undefined, spaceBack: number | undefined) =>
        Effect.gen(function*() {
          if (deletion.sizeBytes === 0) return
          const back = spaceBack !== undefined && spaceBack > 0
          yield* diskReadings.gone({
            service: title.service,
            at: yield* Clock.currentTimeMillis,
            title: title.title,
            detail: `Deleted${back ? "" : copiesLeftWords(left)}`,
            ...(back ? { bytes: spaceBack } : {}),
            holds: title.kind === "movie" ? "movies" : "shows"
          })
        })

      /** The space surely back, `gone` of its torrents gone with it; undefined: which of them went isn't sure. */
      const spaceBackOf = ({ deletion: { spaceBack, torrents } }: WorkedOut, gone: number | undefined) => {
        if (spaceBack === undefined || gone === 0) return spaceBack?.leaveSeeding
        if (gone === torrents.length) return spaceBack.withTorrents
        // Some gone, not all: what the library alone held is back, and maybe more. Nothing isn't said.
        return spaceBack.leaveSeeding > 0 ? spaceBack.leaveSeeding : undefined
      }

      return {
        deletion: (device, libraryId) =>
          Effect.andThen(signing(device), Effect.map(workedOut(libraryId), (found) => found.deletion)),
        delete: (device, libraryId, choice) =>
          changes.changing(
            "titleDeleted",
            Effect.gen(function*() {
              yield* signing(device)
              const found = yield* workedOut(libraryId)
              const wrong = misfit(found, choice)
              if (wrong !== undefined) return yield* new CantDelete({ message: wrong })
              const hashes = torrentsToGo(found, choice)
              yield* fromLibrary(found, choice.keepForNextSeasons, device.name)
              const torrentsStill = (yield* removeTorrents(found, hashes)).flat()
              // Kept for its next seasons, it stays in Seerr, which sees its files gone at its own check.
              const seerrStill = choice.keepForNextSeasons
                ? []
                : yield* following("Seerr still has its requests", fromSeerr(found))
              // A client refused: which of its torrents went isn't sure.
              const gone = torrentsStill.length === 0 ? hashes.length : undefined
              const spaceBack = spaceBackOf(found, gone)
              const left = copiesLeft(found, gone === undefined ? undefined : found.deletion.torrents.length - gone)
              yield* mark(found, left, spaceBack)
              return {
                ...(spaceBack === undefined ? {} : { spaceBack }),
                notFollowed: [...torrentsStill, ...seerrStill]
              }
            })
          )
      } satisfies DeleteTitle["Service"]
    })
  ).pipe(Layer.provide(TitleReads.layer))
}
