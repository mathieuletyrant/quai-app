import type { DiskHolds, GrabRelease, LibraryService, TitleKind } from "@quai/api"
import type { CallRequest } from "../home/HomeLink.ts"
import type { Read } from "../home/HomeReads.ts"
import type { AddedTitle } from "../library/AddTitle.ts"
import type { Edited } from "../library/EditTitle.ts"
import type { LibraryId } from "../library/LibraryId.ts"
import type {
  ArrFiles,
  ArrImports,
  DiskSpaces,
  QualityProfiles,
  QueuePage,
  QueueRecord,
  RootFolders,
  Tags
} from "./arr.ts"

/** A title as its library service lists it, in what every one of them says: its id, and how it was added. */
export interface HeldTitle extends Edited, AddedTitle {
  /** The service's own id of it. */
  readonly id: number
}

/** What Edit changes of a title: each left as it is when absent. */
export interface TitleEdit {
  readonly qualityProfileId?: number
  readonly rootFolderPath?: string
  /** All it keeps. */
  readonly tags?: ReadonlyArray<number>
  /** A series'; a movie has none. */
  readonly seriesType?: string
}

/**
 * A library service (GLOSSARY): everything Quai reads of one and asks of it that every one of them
 * answers, each in its own API and in the same words. Radarr holds the movies, Sonarr the series.
 * No module outside `integrations/` writes one of its paths: a service's next API is another of
 * these. What only one of them has (a series' seasons and episodes) stays in its own module there.
 */
export interface LibraryServiceApi<S extends LibraryService = LibraryService, T extends HeldTitle = HeldTitle> {
  readonly service: S
  /** The kind of title it holds. */
  readonly kind: TitleKind
  /** What its disk marks say it holds. */
  readonly holds: DiskHolds
  /** A title's library id, from the service's id of it. */
  readonly libraryId: (id: number) => LibraryId
  /** Every title it holds. */
  readonly titlesRead: Read<ReadonlyArray<T>> & { readonly service: S }
  /** One title, as the list has it; null when the service holds none of this id. */
  readonly titleRead: (id: number) => Read<T | null> & { readonly service: S }
  /** A title's files of now. */
  readonly filesRead: (id: number) => Read<typeof ArrFiles.Type> & { readonly service: S }
  /** What a title's files were imported from. */
  readonly importsRead: (id: number) => Read<ArrImports> & { readonly service: S }
  /** The queue's rows: which download is whose, and how far it is. */
  readonly queueRowsRead: Read<typeof QueuePage.Type> & { readonly service: S }
  /** The title a queue row downloads for, by the service's id of it. */
  readonly queuedTitle: (row: QueueRecord) => number | undefined
  /** Every mount the service sees, the same disk often several times. */
  readonly mountsRead: Read<DiskSpaces> & { readonly service: S }
  /** What a title can be added or edited with. */
  readonly qualityProfilesRead: Read<typeof QualityProfiles.Type> & { readonly service: S }
  readonly rootFoldersRead: Read<RootFolders> & { readonly service: S }
  readonly tagsRead: Read<typeof Tags.Type> & { readonly service: S }
  /** The service adds the title its own lookup found, with what it is added with: the lookup's answer and those, as its site sends them. */
  readonly add: (body: unknown) => CallRequest
  /** The service deletes the title, with its files or leaving them on disk; it may be added again (no exclusion). */
  readonly delete: (id: number, options: { readonly files: boolean }) => CallRequest
  /** The service changes the title's profile, root folder, tags or type; a new root folder moves its files. */
  readonly edit: (id: number, edit: TitleEdit) => CallRequest
  /** One of the service's own commands (a search), by its name and what it takes. */
  readonly command: (body: unknown) => CallRequest
  /** The releases the indexers have now for what `query` names (`movieId=5`, `episodeId=9`): it asks every indexer. */
  readonly releasesCall: (query: string) => CallRequest
  /** The service grabs the release picked, and sends it to the download client. */
  readonly grab: (release: GrabRelease) => CallRequest
  /**
   * The files of a download, as the service's manual import matches them now. `hints`: what narrows
   * the match to the title (`&seriesId=5`), as its query goes on.
   */
  readonly manualImportCall: (downloadId: string, hints: string) => CallRequest
  /** The service takes a download out of its queue and of its client, blocklisted or not, and searches no other. */
  readonly unqueue: (queueId: number, options: { readonly blocklist: boolean }) => CallRequest
}
