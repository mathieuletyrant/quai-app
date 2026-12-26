import {
  CantDelete,
  type CurrentDevice,
  type DeleteTitle as Choice,
  type DownloadClientService,
  journalSourceNames,
  LibraryFailed,
  say,
  sayCount,
  type TitleDeleted,
  type TitleDeletion,
  type TitleTorrent
} from "@quai/api"
import { Clock, Context, Effect, Layer, Result } from "effect"
import { HttpApiError } from "effect/http-api"
import { Activities } from "../flows/Activities.ts"
import { movieKey, seriesKey } from "../flows/Events.ts"
import { type CopiesLeft, copiesLeftWords } from "../gone/Gone.ts"
import { HomeChanges } from "../home/HomeChanges.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { type ArrFile, isStillDownloading } from "../integrations/arr.ts"
import type { FreeingClient } from "../integrations/downloadClients.ts"
import { libraryServiceOf } from "../integrations/libraryServices.ts"
import { Seerr } from "../integrations/seerr.ts"
import { episodesRead } from "../integrations/sonarr.ts"
import { Journal } from "../journal/Journal.ts"
import { Notifier } from "../push/Notifier.ts"
import { DiskReadings } from "../storage/DiskReadings.ts"
import { holdsOf } from "../storage/MediaDisks.ts"
import { ownersOf, removersOf, removeWithFiles } from "../storage/TorrentRemoval.ts"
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
        message: say({
          en: "This iPhone was paired before its requests were signed. Pair it again to delete from it.",
          fr:
            "Cet iPhone a été associé avant que ses requêtes soient signées. Associez-le de nouveau pour supprimer depuis celui-ci."
        })
      })
    )

const torrentsText = (count: number) =>
  sayCount(count, { en: [`${count} torrent`, `${count} torrents`], fr: [`${count} torrent`, `${count} torrents`] })

/**
 * Delete (GLOSSARY): a title out of the library with its files, by someone, after a confirmation
 * that says what goes. Radarr or Sonarr first: refused there, nothing else goes. Then its activities
 * (a search that won't find it any more), the torrents the confirmation showed, when they were to go
 * too, and Seerr's requests: what doesn't follow is said. One season of a series (`series:<id>:s<n>`)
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
      const changes = yield* HomeChanges
      const activities = yield* Activities
      const notifier = yield* Notifier

      /** The movie, the series or the one season of it, as Delete needs it. An episode isn't found. */
      const titleOf = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = LibraryId.parse(libraryId)
          if (parsed === undefined || parsed.episode !== undefined) return yield* new HttpApiError.NotFound()
          const { id, kind, season } = parsed
          if (kind === "movie") {
            const { title, tmdbId } = yield* titles.movieOf(id)
            return {
              id,
              kind,
              service: "radarr" as const,
              title,
              named: title,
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
            service: "sonarr" as const,
            title,
            // What the journal and the disk mark call what goes.
            named: season === undefined ? title : `${title} · ${seasonName(season)}`,
            tmdbId,
            key: seriesKey(tvdbId),
            nextSeasons: season === undefined && hasNextSeasons(status),
            season
          }
        })

      type Title = Effect.Success<ReturnType<typeof titleOf>>

      /** Refused while Radarr or Sonarr has a download of it: its import would come after. */
      const notDownloading = (title: Title) =>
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
              message: say({
                en: `${
                  serviceName[title.service]
                } still has a download of it in its queue: wait for it, or remove it first`,
                fr: `${
                  serviceName[title.service]
                } a encore un téléchargement de ce titre dans sa file\u00a0: attendez-le, ou retirez-le d'abord`
              })
            })
          }
        })

      /**
       * A season goes only once nothing of it is still to come: Sonarr stops monitoring it, which would
       * cut the episodes it has yet to download as they air. One Sonarr doesn't know isn't found.
       */
      const seasonOver = (title: Title) =>
        Effect.gen(function*() {
          if (title.season === undefined) return
          const all = yield* titles.required(episodesRead(title.id))
          const episodes = all.filter((episode) => episode.seasonNumber === title.season)
          if (episodes.length === 0) return yield* new HttpApiError.NotFound()
          if (awaitsEpisodes(episodes, Math.floor((yield* Clock.currentTimeMillis) / 1000))) {
            return yield* new CantDelete({
              message: say({
                en: `${seasonName(title.season)} isn't over: Sonarr would stop downloading its episodes to air`,
                fr: `${
                  seasonName(title.season)
                }\u00a0: tout n'est pas encore diffusé, Sonarr cesserait de télécharger ses épisodes à venir`
              })
            })
          }
        })

      const workedOut = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const title = yield* titleOf(libraryId)
          const [seeded] = yield* Effect.all([
            titles.seeded(LibraryId.titleOf(libraryId)),
            notDownloading(title),
            seasonOver(title)
          ], { concurrency: "unbounded" })
          const going: Going = title.season === undefined ? seeded : seasonShare(seeded, title.season)
          if (title.season !== undefined && going.files.length === 0) {
            return yield* new CantDelete({
              message: say({
                en: `${seasonName(title.season)} has no file on disk`,
                fr: `${seasonName(title.season)}\u00a0: aucun fichier sur le disque`
              })
            })
          }
          const owners = ownersOf(seeded.finished)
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
              going.torrents.every(({ torrent }) => removersOf(owners, torrent.hash) !== undefined),
            ...(space === undefined
              ? {}
              : { spaceBack: { leaveSeeding: space.leaveSeeding, withTorrents: space.withTorrents } }),
            othersMaySeed: (space === undefined || copyElsewhere) && going.files.length > 0 &&
              seeded.finished.length > 0,
            nextSeasons: title.nextSeasons,
            // A season's series stays in Seerr.
            seerr: title.season === undefined && (yield* reads.services).includes("seerr")
          }
          return { title, deletion, files: going.files, owners, copyElsewhere }
        })

      type WorkedOut = Effect.Success<ReturnType<typeof workedOut>>

      /** The torrents to delete: those chosen that are the title's still. One that isn't stays. */
      const torrentsToGo = ({ deletion }: WorkedOut, choice: Choice) => {
        const chosen = new Set(choice.torrents.map((hash) => hash.toLowerCase()))
        return deletion.torrents.map(({ torrent }) => torrent.hash).filter((hash) => chosen.has(hash.toLowerCase()))
      }

      /** Why it can't stay for its next seasons. */
      const noNextSeasons = ({ kind, season }: TitleDeletion) => {
        if (kind === "movie") return say({ en: "A movie has no seasons", fr: "Un film n'a pas de saisons" })
        return season === undefined
          ? say({ en: "It's over: no season will come", fr: "Elle est terminée\u00a0: aucune saison ne viendra" })
          : say({
            en: "A season's series stays in Sonarr as it is",
            fr: "La série d'une saison reste dans Sonarr telle qu'elle est"
          })
      }

      /** Why the choice doesn't fit the title. */
      const misfit = ({ deletion }: WorkedOut, choice: Choice) => {
        if (choice.keepForNextSeasons && !deletion.nextSeasons) return noNextSeasons(deletion)
        if (choice.torrents.length > 0 && deletion.torrents.length > 0 && !deletion.torrentsCanGo) {
          return say({
            en: "Its download client can't delete a torrent's files",
            fr: "Son client de téléchargement ne peut pas supprimer les fichiers d'un torrent"
          })
        }
        return undefined
      }

      /** What Radarr or Sonarr is asked, the files' deletion last. */
      const libraryCalls = ({ files, title }: WorkedOut, keep: boolean): ReadonlyArray<CallRequest> => {
        if (title.season !== undefined) return deleteSeason(title.id, title.season, files)
        if (keep) return keepForNextSeasons(title.id, files)
        return [libraryServiceOf(title.kind).delete(title.id, { files: true })]
      }

      /** Out of Radarr or Sonarr, with its files; or only its files, for its next seasons or of one season. */
      const fromLibrary = (found: WorkedOut, keep: boolean, device: string) => {
        const { title } = found
        const calls = libraryCalls(found, keep)
        return journal.outcome(
          {
            level: "info",
            source: title.service,
            kind: "library.delete",
            title: title.title,
            text: keep
              ? say({
                en: `Deleted the files of ${title.title}, kept for its next seasons, from ${device}`,
                fr: `Fichiers supprimés depuis ${device}, gardé pour ses prochaines saisons\u00a0: ${title.title}`
              })
              : say({
                en: `Deleted ${title.named} with its files from ${device}`,
                fr: `Supprimé avec ses fichiers depuis ${device}\u00a0: ${title.named}`
              }),
            headline: title.named,
            subline: keep
              ? say({ en: "Files deleted", fr: "Fichiers supprimés" })
              : say({ en: "Deleted with its files", fr: "Supprimé avec ses fichiers" }),
            ...(keep
              ? {
                metadata: [{
                  label: say({ en: "Kept", fr: "Gardé" }),
                  value: say({ en: "For its next seasons", fr: "Pour ses prochaines saisons" })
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
      const following = <E extends { readonly message: string }>(still: string, effect: Effect.Effect<unknown, E>) =>
        effect.pipe(
          Effect.as([]),
          Effect.catch((error) =>
            Effect.succeed([say({ en: `${still}: ${error.message}`, fr: `${still}\u00a0: ${error.message}` })])
          )
        )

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
              say({
                en: `${name} still has ${torrentsText(theirs.length)}`,
                fr: `${name} a encore ${torrentsText(theirs.length)}`
              }),
              journal.outcome(
                {
                  level: "info",
                  source: client.service,
                  kind: "library.delete",
                  title: title.title,
                  text: sayCount(theirs.length, {
                    en: [
                      `Removed 1 torrent with their files: ${title.named}`,
                      `Removed ${theirs.length} torrents with their files: ${title.named}`
                    ],
                    fr: [
                      `${theirs.length} torrent retiré avec ses fichiers\u00a0: ${title.named}`,
                      `${theirs.length} torrents retirés avec leurs fichiers\u00a0: ${title.named}`
                    ]
                  }),
                  headline: title.named,
                  subline: sayCount(theirs.length, {
                    en: ["Removed 1 torrent", `Removed ${theirs.length} torrents`],
                    fr: [`${theirs.length} torrent retiré`, `${theirs.length} torrents retirés`]
                  })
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
            return yield* new LibraryFailed({
              message: say({
                en: `${serviceName[title.service]} doesn't know its TMDB id`,
                fr: `${serviceName[title.service]} ne connaît pas son id TMDB`
              })
            })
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
              text: say({
                en: `Removed with its requests: ${title.title}`,
                fr: `Retiré avec ses demandes\u00a0: ${title.title}`
              }),
              headline: title.title,
              subline: say({ en: "Removed with its requests", fr: "Retiré avec ses demandes" })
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
            title: title.named,
            detail: `${say({ en: "Deleted", fr: "Supprimé" })}${back ? "" : copiesLeftWords(left)}`,
            ...(back ? { bytes: spaceBack } : {}),
            holds: holdsOf[title.service]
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
              const whole = found.title.season === undefined
              // Kept for its next seasons too: what they followed is gone. A new season's grab starts its own.
              // A season's series goes on: its activities are another season's.
              if (whole) yield* activities.deleted(found.title.key, notifier.send)
              const torrentsStill = (yield* removeTorrents(found, hashes)).flat()
              // Kept for its next seasons, or less one season, it stays in Seerr, which sees its files
              // gone at its own check.
              const seerrStill = choice.keepForNextSeasons || !whole
                ? []
                : yield* following(
                  say({ en: "Seerr still has its requests", fr: "Seerr a encore ses demandes" }),
                  fromSeerr(found)
                )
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
