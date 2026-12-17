import { type HomeOffline, LibraryFailed, type TitleTorrents } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import type { ArrFile, ArrImports } from "../integrations/arr.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"
import { movieFilesRead, movieImportsRead, type RadarrMovie, radarrMoviesRead } from "../integrations/radarr.ts"
import { episodeFilesRead, seriesImportsRead, type SonarrSeries, sonarrSeriesRead } from "../integrations/sonarr.ts"
import type { SeededFile } from "../storage/Copies.ts"
import { type Finished, readFinished } from "../storage/FinishedTorrents.ts"
import { SeededFiles } from "../storage/SeededFiles.ts"
import * as LibraryId from "./LibraryId.ts"
import { importsByTorrent, titleTorrents } from "./TitleTorrents.ts"

export type TitleError = HomeOffline | LibraryFailed | HttpApiError.NotFound

export const serviceName = { radarr: "Radarr", sonarr: "Sonarr" } as const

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
  /** Every download client's finished torrents. */
  readonly finished: Finished
  /** Those torrents' files on the disk, by lowercase hash; none read when the title was imported from no torrent. */
  readonly onDisk: ReadonlyMap<string, ReadonlyArray<SeededFile>>
}

/** One title of the library, read from Radarr or Sonarr: what its page shows and what Delete takes. */
export class TitleReads extends Context.Service<TitleReads, {
  /** A read that must answer: Radarr or Sonarr silent is said in words. */
  readonly required: <A>(
    read: Read<A> & { readonly service: "radarr" | "sonarr" }
  ) => Effect.Effect<A, HomeOffline | LibraryFailed>
  readonly movieOf: (id: number) => Effect.Effect<RadarrMovie, TitleError>
  readonly seriesOf: (id: number) => Effect.Effect<SonarrSeries, TitleError>
  /** The title's torrents (GLOSSARY), read in every download client reached. A season isn't found. */
  readonly seeded: (libraryId: LibraryId.LibraryId) => Effect.Effect<Seeded, TitleError>
}>()("quai/TitleReads") {
  static readonly layer = Layer.effect(
    TitleReads,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const seededFiles = yield* SeededFiles

      const required = <A>(read: Read<A> & { readonly service: "radarr" | "sonarr" }) =>
        Effect.flatMap(
          reads.read(read),
          Option.match({
            onNone: () => Effect.fail(new LibraryFailed({ message: `${serviceName[read.service]} didn't answer` })),
            onSome: Effect.succeed
          })
        )

      const found = <A>(value: A | undefined) =>
        value === undefined ? Effect.fail(new HttpApiError.NotFound()) : Effect.succeed(value)

      const movieOf = (id: number) =>
        Effect.flatMap(required(radarrMoviesRead), (movies) => found(movies.find((movie) => movie.id === id)))

      const seriesOf = (id: number) =>
        Effect.flatMap(required(sonarrSeriesRead), (series) => found(series.find((show) => show.id === id)))

      /** The title's files of now, and what they were imported from. */
      const filesOf = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const parsed = yield* wholeTitle(libraryId)
          const isMovie = parsed.kind === "movie"
          yield* (isMovie ? Effect.asVoid(movieOf(parsed.id)) : Effect.asVoid(seriesOf(parsed.id)))
          const [files, history] = yield* Effect.all([
            required(isMovie ? movieFilesRead(parsed.id) : episodeFilesRead(parsed.id)),
            required(isMovie ? movieImportsRead(parsed.id) : seriesImportsRead(parsed.id))
          ], { concurrency: "unbounded" })
          return { files, history }
        })

      const seeded = (libraryId: LibraryId.LibraryId) =>
        Effect.gen(function*() {
          const clients = downloadClientsOf(yield* reads.services)
          const [{ files, history }, finished] = yield* Effect.all([
            filesOf(libraryId),
            readFinished(reads, clients)
          ], { concurrency: "unbounded" })
          const unavailable = finished.flatMap(({ client, torrents }) =>
            Option.isNone(torrents) ? [client.service] : []
          )
          const answered = finished.flatMap(({ client, torrents }) =>
            Option.isNone(torrents) ? [] : [{ client, torrents: torrents.value }]
          )
          const told = { files, history, finished, unavailable }
          const imports = importsByTorrent(files, history)
          // Nothing to find cross-seeds of: the disk isn't asked.
          if (imports.size === 0) return { ...told, torrents: [], onDisk: new Map<string, ReadonlyArray<SeededFile>>() }
          const onDisk = yield* seededFiles.onDisk(answered)
          const torrents = titleTorrents({ imports, torrents: answered.flatMap((of) => of.torrents), files: onDisk })
          return { ...told, torrents: [...torrents], onDisk }
        })

      return { required, movieOf, seriesOf, seeded }
    })
  )
}
