import { type HomeOffline, LibraryFailed, say, type TitleTorrents } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { type DiskFile, HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import type { ArrFile, ArrImports } from "../integrations/arr.ts"
import { namesToldApart, seedingClientsOf, spaceClientsOf } from "../integrations/downloadClients.ts"
import type { HeldTitle } from "../integrations/libraryService.ts"
import { libraryServiceOf } from "../integrations/libraryServices.ts"
import { type RadarrMovie, radarrMovieRead } from "../integrations/radarr.ts"
import { sonarrOneSeriesRead, type SonarrSeries } from "../integrations/sonarr.ts"
import { nothingOnDisk, type OnDisk } from "../storage/Copies.ts"
import {
  answeredTorrents,
  type Finished,
  FinishedTorrents,
  silentAmong,
  silentClients
} from "../storage/FinishedTorrents.ts"
import * as LibraryId from "./LibraryId.ts"
import { importsByTorrent, libraryHoldings, titleTorrents } from "./TitleTorrents.ts"

export type TitleError = HomeOffline | LibraryFailed | HttpApiError.NotFound

export const serviceName = { radarr: "Radarr", sonarr: "Sonarr", bazarr: "Bazarr" } as const

/** The movie or the series an id names: a season, or no title's id, isn't found. */
export const wholeTitle = (libraryId: LibraryId.LibraryId) => {
  const parsed = LibraryId.parse(libraryId)
  return parsed === undefined || parsed.season !== undefined
    ? Effect.fail(new HttpApiError.NotFound())
    : Effect.succeed(parsed)
}

/** A title's torrents, and what they were told by. */
export interface Seeded extends TitleTorrents {
  /** The title's files of now. */
  readonly files: ReadonlyArray<ArrFile>
  readonly history: ArrImports
  /** Those files on the disk, by their id; missing for one Quai Home can't see (a library it isn't given). */
  readonly library: ReadonlyMap<number, DiskFile>
  /** Every download client's finished torrents. */
  readonly finished: Finished
  /** Those torrents' files on the disk; none read when nothing of the title could tie one to it. */
  readonly onDisk: OnDisk
}

/** One title of the library, read from Radarr or Sonarr: what its page shows and what Delete takes. */
export class TitleReads extends Context.Service<TitleReads, {
  /** A read that must answer: a service silent is said in words. */
  readonly required: <A>(
    read: Read<A> & { readonly service: keyof typeof serviceName }
  ) => Effect.Effect<A, HomeOffline | LibraryFailed>
  /** Read alone, not found in the whole library: an action on one title costs its service one title. */
  readonly movieOf: (id: number) => Effect.Effect<RadarrMovie, TitleError>
  readonly seriesOf: (id: number) => Effect.Effect<SonarrSeries, TitleError>
  /** A movie or a series, in what its library service says of either. */
  readonly held: (title: Pick<LibraryId.Parsed, "kind" | "id">) => Effect.Effect<HeldTitle, TitleError>
  /** The title's torrents (GLOSSARY) on the home's own disks, read in every client that has some. A season isn't found. */
  readonly seeded: (libraryId: LibraryId.LibraryId) => Effect.Effect<Seeded, TitleError>
  /**
   * The title's torrents as its page lists them: `seeded`'s, then those of the clients whose files are on
   * another server (GLOSSARY), which no count of space reads. Those are told by the imports alone.
   */
  readonly torrents: (libraryId: LibraryId.LibraryId) => Effect.Effect<TitleTorrents, TitleError>
}>()("quai/TitleReads") {
  static readonly layer = Layer.effect(
    TitleReads,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const finishedTorrents = yield* FinishedTorrents
      const link = yield* HomeLink

      const required = <A>(read: Read<A> & { readonly service: keyof typeof serviceName }) =>
        Effect.flatMap(
          reads.read(read),
          Option.match({
            onNone: () =>
              Effect.fail(
                new LibraryFailed({
                  message: say("titleReads.didntAnswer", { service: serviceName[read.service] })
                })
              ),
            onSome: Effect.succeed
          })
        )

      const found = <A>(value: A | null) =>
        value === null ? Effect.fail(new HttpApiError.NotFound()) : Effect.succeed(value)

      const movieOf = (id: number) => Effect.flatMap(required(radarrMovieRead(id)), found)

      const seriesOf = (id: number) => Effect.flatMap(required(sonarrOneSeriesRead(id)), found)

      const held = ({ id, kind }: Pick<LibraryId.Parsed, "kind" | "id">) =>
        Effect.flatMap(required(libraryServiceOf(kind).titleRead(id)), found)

      /** The title's files of now, and what they were imported from. */
      const filesOf = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          const library = libraryServiceOf(parsed.kind)
          yield* held(parsed)
          const [files, history] = yield* Effect.all([
            required(library.filesRead(parsed.id)),
            required(library.importsRead(parsed.id))
          ], { concurrency: "unbounded" })
          return { files, history }
        })

      /** The title's files Quai Home sees, at the path Radarr or Sonarr has them. */
      const libraryOnDisk = (files: ReadonlyArray<ArrFile>) =>
        Effect.gen(function*() {
          const placed = files.flatMap(({ id, path }) => path === undefined ? [] : [{ id, path }])
          if (placed.length === 0) return new Map<number, DiskFile>()
          const seen = yield* Effect.mapError(link.files(placed.map(({ path }) => path)), toOffline)
          return new Map(placed.flatMap(({ id }, index): ReadonlyArray<[number, DiskFile]> => {
            const file = seen[index]
            return file === undefined ? [] : [[id, file]]
          }))
        })

      const seeded = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const clients = spaceClientsOf(yield* reads.home)
          const [{ files, history }, finished] = yield* Effect.all([
            filesOf(libraryId),
            finishedTorrents.read(clients)
          ], { concurrency: "unbounded" })
          const library = yield* libraryOnDisk(files)
          const told = { files, library, history, finished, unavailable: [...silentClients(finished)] }
          const imports = importsByTorrent(files, history)
          // Nothing to find its torrents by: the disk isn't asked for theirs.
          if (imports.size === 0 && library.size === 0) return { ...told, torrents: [], onDisk: nothingOnDisk }
          const onDisk = yield* finishedTorrents.onDisk(finished)
          const torrents = titleTorrents({
            imports,
            library: libraryHoldings(files, library),
            torrents: answeredTorrents(finished),
            files: onDisk.files
          })
          return { ...told, torrents: [...torrents], onDisk }
        })

      const torrents = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const away = seedingClientsOf(yield* reads.home).filter((client) => client.filesOnAnotherServer)
          const [here, there] = yield* Effect.all([seeded(libraryId), finishedTorrents.read(away)], {
            concurrency: "unbounded"
          })
          const listed = new Set(here.torrents.map(({ torrent }) => torrent.hash))
          const others = titleTorrents({
            imports: importsByTorrent(here.files, here.history),
            library: new Map(),
            torrents: answeredTorrents(there),
            files: new Map()
          }).filter(({ torrent }) => !listed.has(torrent.hash))
          const finished = [...here.finished, ...there]
          const names = namesToldApart(silentAmong(finished))
          return {
            torrents: [...here.torrents, ...others],
            unavailable: silentClients(finished),
            ...(names === undefined ? {} : { unavailableNames: names })
          }
        })

      return { required, movieOf, seriesOf, held, seeded, torrents }
    })
  )
}
