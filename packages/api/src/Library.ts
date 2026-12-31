import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { DeviceAuth, HomeRequired } from "./Devices.ts"
import { GrabRelease, Releases } from "./Releases.ts"
import { SeedingTorrent } from "./SeedingTorrent.ts"
import { DownloadClientService, Service } from "./Service.ts"
import { CollectionRef, SeasonChoice, TitleKind } from "./Title.ts"

/**
 * Where a title stands:
 * - `available`: on disk (a series: some episodes have their file, and none Sonarr still looks for);
 * - `downloading`: a running activity follows its torrent;
 * - `wanted`: what Radarr and Sonarr list in Wanted → Missing: a movie monitored, out (Radarr's
 *   `isAvailable`) and without its file; a series monitored with monitored aired episodes still
 *   without a file;
 * - `notAvailable`: monitored, nothing to look for yet: a movie Radarr lists "Not Available"
 *   (not out), a series with nothing on disk and no monitored episode aired;
 * - `notMonitored`: without a file, and Radarr or Sonarr isn't looking for it (often watched,
 *   then deleted).
 */
export const LibraryStatus = Schema.Literals(["available", "downloading", "wanted", "notAvailable", "notMonitored"])
  .annotate({ identifier: "LibraryStatus" })
export type LibraryStatus = typeof LibraryStatus.Type

/** A series' episodes: those with a file, out of Sonarr's count of the ones it expects or holds. */
export const EpisodeCount = Schema.Struct({
  /** On disk. */
  have: Schema.Int,
  /** Sonarr's `episodeCount`: the monitored episodes that aired, plus every episode with a file. */
  total: Schema.Int
}).annotate({ identifier: "EpisodeCount" })

/**
 * One title of the library, as the app's Library shows it: only what its poster, its card, the sorts
 * and the search read, so a large library stays light. What only its page says is `TitleDetail`'s.
 */
export const LibraryItem = Schema.Struct({
  /** `movie:<radarr id>` or `series:<sonarr id>`: unique in the list. */
  id: Schema.String,
  kind: TitleKind,
  title: Schema.String,
  year: Schema.optionalKey(Schema.Int),
  /** The title's TMDB id, when Radarr or Sonarr knows it: how a search result finds it in the library. */
  tmdbId: Schema.optionalKey(Schema.Int),
  /** A series' TVDB id: Sonarr's own, the one it always knows (its TMDB id may be 0). */
  tvdbId: Schema.optionalKey(Schema.Int),
  /** The poster's public URL (TMDB, TheTVDB), as Radarr or Sonarr list it. Never a URL that needs a key. */
  posterUrl: Schema.optionalKey(Schema.String),
  status: LibraryStatus,
  /** While downloading, when known: 0 to 1. */
  progress: Schema.optionalKey(Schema.Finite),
  /** Epoch seconds the title was added to Radarr or Sonarr. */
  addedAt: Schema.optionalKey(Schema.Finite),
  /** A movie's release day ("2026-11-17"): its first home release, digital or on disc, as Radarr dates it. */
  releaseDay: Schema.optionalKey(Schema.String),
  sizeBytes: Schema.Finite,
  /** Only from a Quai Home older than `TitleDetail`'s: a title's overview is its page's, not its row's. */
  overview: Schema.optionalKey(Schema.String),
  /** A movie's file quality, as Radarr names it: "Bluray-1080p", "WEBRip-2160p". */
  quality: Schema.optionalKey(Schema.String),
  /** A movie's length, or a series' episode length, in minutes. */
  runtimeMinutes: Schema.optionalKey(Schema.Int),
  /** As Radarr or Sonarr list them: "Comedy", "Science Fiction". */
  genres: Schema.optionalKey(Schema.Array(Schema.String)),
  episodes: Schema.optionalKey(EpisodeCount),
  /** Out of 10: a movie's, TMDB's average as Radarr lists it; a series', Sonarr's only one. Absent while nobody voted. */
  rating: Schema.optionalKey(Schema.Finite),
  /**
   * The title's page in Radarr or Sonarr, at each address Quai Home gave: at home first, then from
   * outside. Absent when it gave none.
   */
  webUrls: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "LibraryItem" })
export type LibraryItem = typeof LibraryItem.Type

/** The disk the media lives on, as Radarr (or Sonarr) sees it. */
export const DiskSpace = Schema.Struct({
  freeBytes: Schema.Finite,
  totalBytes: Schema.Finite
}).annotate({ identifier: "DiskSpace" })
export type DiskSpace = typeof DiskSpace.Type

export const LibraryService = Service.pick(["radarr", "sonarr"]).annotate({ identifier: "LibraryService" })
export type LibraryService = typeof LibraryService.Type

export const Library = Schema.Struct({
  /** Newest first. */
  items: Schema.Array(LibraryItem),
  disk: Schema.optionalKey(DiskSpace),
  /** Services Quai Home reaches that couldn't be read this time: their titles are missing. */
  unavailable: Schema.Array(LibraryService),
  /**
   * What names this answer: the same library read again has the same. Sent back as `unless`, the
   * library that hasn't changed isn't sent again. Absent from a Quai Home older than it.
   */
  version: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "Library" })
export type Library = typeof Library.Type

/**
 * A media file as Radarr or Sonarr read it off the disk. Languages are ISO 639-1 codes ("fr",
 * "en") when the language has one, else as the file names them.
 */
export const MediaFile = Schema.Struct({
  /** Its name, without its folders. Only to an app that reads it (`appReads.titleFiles`). */
  name: Schema.optionalKey(Schema.String),
  /** "Bluray-1080p". */
  quality: Schema.optionalKey(Schema.String),
  /** "x265", "h264". */
  videoCodec: Schema.optionalKey(Schema.String),
  /** The audio tracks' languages, in the file's order. */
  audioLanguages: Schema.Array(Schema.String),
  /** The subtitles inside the file; those beside it are in the title's subtitles (`TitleSubtitles`). */
  subtitleLanguages: Schema.Array(Schema.String),
  sizeBytes: Schema.Finite
}).annotate({ identifier: "MediaFile" })
export type MediaFile = typeof MediaFile.Type

/** An episode of a season: one missing, or the next to air. */
export const EpisodeRow = Schema.Struct({
  season: Schema.Int,
  /** Its number in the season. */
  episode: Schema.Int,
  title: Schema.optionalKey(Schema.String),
  /** Epoch seconds it airs, or aired. */
  airsAt: Schema.optionalKey(Schema.Finite)
}).annotate({ identifier: "EpisodeRow" })
export type EpisodeRow = typeof EpisodeRow.Type

/** An episode as its season lists it: whether its file is on disk, and whether Sonarr monitors it. */
export const SeasonEpisode = Schema.Struct({
  ...EpisodeRow.fields,
  onDisk: Schema.Boolean,
  /** Sonarr won't download an episode it doesn't monitor (a series added for its next seasons leaves those aired so). */
  monitored: Schema.Boolean,
  /** Its file, once on disk: a file of two episodes is each one's. Absent from a Quai Home older than it. */
  file: Schema.optionalKey(MediaFile),
  /** `series:<id>:s<n>:e<n>`: what an interactive search takes for it. Absent from a Quai Home older than it. */
  id: Schema.optionalKey(Schema.String)
}).annotate({ identifier: "SeasonEpisode" })
export type SeasonEpisode = typeof SeasonEpisode.Type

/** One season of a series, as Sonarr holds it. */
export const SeasonDetail = Schema.Struct({
  /** `series:<id>:s<n>`: what Search now takes for this season. */
  id: Schema.String,
  /** 0 is the specials. */
  number: Schema.Int,
  monitored: Schema.Boolean,
  /** Episodes on disk. */
  have: Schema.Int,
  /** Every episode of the season, aired or not. */
  total: Schema.Int,
  sizeBytes: Schema.Finite,
  /** Monitored episodes that aired without their file: what Sonarr's Wanted lists, oldest first. */
  missing: Schema.Array(EpisodeRow),
  /** Every episode of the season, by number. Absent from a Quai Home older than it. */
  episodes: Schema.optionalKey(Schema.Array(SeasonEpisode)),
  /** The qualities of its files, the most common first. */
  qualities: Schema.Array(Schema.String),
  /** The audio languages every file of the season has. */
  audioLanguages: Schema.Array(Schema.String),
  /** The subtitle languages every file of the season has inside it. */
  subtitleLanguages: Schema.Array(Schema.String),
  /**
   * Whether Delete takes this season alone: it has a file, and no episode Sonarr monitors is still to
   * air (stopping its monitoring would cut them). Absent from a Quai Home older than it.
   */
  deletable: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether Monitor takes this season alone: Sonarr doesn't monitor it, and an episode that aired has
   * no file. Absent from a Quai Home older than it.
   */
  monitorable: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "SeasonDetail" })
export type SeasonDetail = typeof SeasonDetail.Type

/** A quality profile of Radarr or Sonarr. */
export const QualityProfile = Schema.Struct({ id: Schema.Int, name: Schema.String }).annotate({
  identifier: "QualityProfile"
})

/** A tag of Radarr or Sonarr, as its Settings list it. */
export const Tag = Schema.Struct({ id: Schema.Int, label: Schema.String }).annotate({ identifier: "Tag" })

/**
 * How Sonarr numbers and searches a series' episodes, in its words: `standard` by season and
 * episode, `daily` by date, `anime` by absolute number.
 */
export const SeriesType = Schema.Literals(["standard", "daily", "anime"]).annotate({ identifier: "SeriesType" })
export type SeriesType = typeof SeriesType.Type

/**
 * What Edit (GLOSSARY) offers for a title, and where it stands: Radarr's or Sonarr's quality
 * profiles, root folders and tags, the title's own among them, and a series' type.
 */
export const EditChoices = Schema.Struct({
  profiles: Schema.Array(QualityProfile),
  folders: Schema.Array(Schema.String),
  /** The title's profile; absent when it is none of those listed. */
  qualityProfileId: Schema.optionalKey(Schema.Int),
  /** The root folder the title is in, as listed; absent when it is in none of them. */
  rootFolderPath: Schema.optionalKey(Schema.String),
  /** A series' type; absent for a movie, and for a type that is none of Sonarr's three. */
  seriesType: Schema.optionalKey(SeriesType),
  /** Every tag of the service, by label; none when it has none, or didn't list them. */
  tags: Schema.Array(Tag),
  /** The title's tags, among those listed. */
  tagIds: Schema.Array(Schema.Int)
}).annotate({ identifier: "EditChoices" })
export type EditChoices = typeof EditChoices.Type

/** What a title's page shows beyond its library row: its file, or its seasons. */
export const TitleDetail = Schema.Struct({
  id: Schema.String,
  /** What the title is about, as Radarr or Sonarr say it. Absent from a Quai Home older than it. */
  overview: Schema.optionalKey(Schema.String),
  /** A movie's file, once on disk. */
  file: Schema.optionalKey(MediaFile),
  /** The collection a movie is part of, as Radarr names it: known before its *Title info* is read from Seerr. */
  collection: Schema.optionalKey(CollectionRef),
  /** A series' seasons, the specials last. */
  seasons: Schema.optionalKey(Schema.Array(SeasonDetail)),
  /** A series' next episode to air. */
  next: Schema.optionalKey(EpisodeRow),
  /**
   * Whether Search now has something to look for: a movie monitored, out and without its file; a
   * series with a monitored aired episode missing. Never a title already on disk: no upgrade.
   */
  searchable: Schema.Boolean,
  /**
   * Whether Radarr monitors the movie, or Sonarr the series (its seasons apart): the Title page's
   * Monitor switch. Absent from a Quai Home older than it.
   */
  monitored: Schema.optionalKey(Schema.Boolean),
  /**
   * A series: whether Sonarr monitors its next seasons, each as it is announced: the Title page's
   * Next seasons switch. Absent for a movie, and from a Quai Home older than it.
   */
  nextSeasons: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether an interactive search can be run for it, or for a season or an episode it misses: as
   * `searchable`, and for a movie without its file that Radarr doesn't monitor or that isn't out (its
   * grab leaves it as it is). Absent from a Quai Home older than it.
   */
  interactiveSearch: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether it has a file an interactive search can replace: the movie's, or an episode's. Only to an app
   * that reads it (`appReads.titleFiles`); absent from a Quai Home older than it.
   */
  replaceable: Schema.optionalKey(Schema.Boolean),
  /**
   * What Edit offers for it: the Title page's Quality profile, Folder, Series type and Tags. Absent when
   * Radarr or Sonarr didn't list its profiles and folders, and from a Quai Home older than it.
   */
  edit: Schema.optionalKey(EditChoices)
}).annotate({ identifier: "TitleDetail" })
export type TitleDetail = typeof TitleDetail.Type

/** One of a title's torrents (GLOSSARY), and the seasons whose files it seeds. */
export const TitleTorrent = Schema.Struct({
  torrent: SeedingTorrent,
  /** A series' seasons it holds files of, by number; empty for a movie. Several: a pack. */
  seasons: Schema.Array(Schema.Int)
}).annotate({ identifier: "TitleTorrent" })
export type TitleTorrent = typeof TitleTorrent.Type

/** A Monitor switch of the Title page (the title's, a season's, an episode's, its next seasons'), turned on or off. */
export const SetMonitored = Schema.Struct({
  monitored: Schema.Boolean
}).annotate({ identifier: "SetMonitored" })
export type SetMonitored = typeof SetMonitored.Type

/**
 * Edit (GLOSSARY): what to change of a title in Radarr or Sonarr, each left as it is when absent. A
 * new `rootFolderPath` moves the title's files there. `seriesType` is a series' alone. `tags` are
 * all the title keeps: one it has and that isn't named goes.
 */
export const EditTitle = Schema.Struct({
  qualityProfileId: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  rootFolderPath: Schema.optionalKey(Schema.String),
  seriesType: Schema.optionalKey(SeriesType),
  tags: Schema.optionalKey(Schema.Array(Schema.Int.check(Schema.isGreaterThan(0))))
}).annotate({ identifier: "EditTitle" })
export type EditTitle = typeof EditTitle.Type

/** A series' episodes that arrived together, last. */
export const DownloadedEpisodes = Schema.Struct({
  count: Schema.Int,
  /** Which one, when it came alone and Sonarr says it. */
  only: Schema.optionalKey(Schema.Struct({ season: Schema.Int, episode: Schema.Int }))
}).annotate({ identifier: "DownloadedEpisodes" })
export type DownloadedEpisodes = typeof DownloadedEpisodes.Type

/** A title whose file arrived lately: its row in the `Library`, by its id, says the rest. */
export const DownloadedTitle = Schema.Struct({
  /** Its library id: `movie:<id>` or `series:<id>`. */
  id: Schema.String,
  /** Epoch seconds its last file arrived. */
  at: Schema.Finite,
  /** A series' only. */
  episodes: Schema.optionalKey(DownloadedEpisodes)
}).annotate({ identifier: "DownloadedTitle" })
export type DownloadedTitle = typeof DownloadedTitle.Type

/**
 * Downloaded (GLOSSARY, the tile): the titles whose files Radarr or Sonarr imported in the last 30 days, each
 * once. Not those that only got another file in place of the one they had. One deleted since may be there.
 */
export const Downloaded = Schema.Struct({
  /** Last arrived first. */
  items: Schema.Array(DownloadedTitle),
  /** Services Quai Home reaches that couldn't be read this time: their titles are missing. */
  unavailable: Schema.Array(LibraryService)
}).annotate({ identifier: "Downloaded" })
export type Downloaded = typeof Downloaded.Type

/** The torrents seeding the files a title has in the library now: only those Quai is sure of. */
export const TitleTorrents = Schema.Struct({
  /** The ones Radarr or Sonarr imported from first, then their cross-seeds. */
  torrents: Schema.Array(TitleTorrent),
  /** The download clients that didn't answer: their torrents are missing. */
  unavailable: Schema.Array(DownloadClientService),
  /** The names of those that didn't answer, when one of them is an instance with its own (GLOSSARY: Instance). */
  unavailableNames: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "TitleTorrents" })
export type TitleTorrents = typeof TitleTorrents.Type

/** Subtitles Bazarr looks for and hasn't found: a language of its profile that a file on disk has none in. */
export const MissingSubtitles = Schema.Struct({
  /** An ISO 639-1 code ("fr"), or a BCP 47 one where that says too little ("pt-BR"). */
  language: Schema.String,
  /** Only for what is said in another language than the film's. */
  forced: Schema.Boolean,
  hearingImpaired: Schema.Boolean,
  /** The season's episodes without them, by number; empty for a movie. */
  episodes: Schema.Array(Schema.Int)
}).annotate({ identifier: "MissingSubtitles" })
export type MissingSubtitles = typeof MissingSubtitles.Type

/** The languages an episode on disk has subtitles in, inside its file or beside it. */
export const EpisodeSubtitles = Schema.Struct({
  episode: Schema.Int,
  languages: Schema.Array(Schema.String),
  /** Those of them it has subtitles for the hearing impaired in. Absent from a Quai Home older than it. */
  hearingImpaired: Schema.optionalKey(Schema.Array(Schema.String))
}).annotate({ identifier: "EpisodeSubtitles" })
export type EpisodeSubtitles = typeof EpisodeSubtitles.Type

/** The subtitles of a movie, or of one season: of what is on disk. */
export const SubtitlesOnDisk = Schema.Struct({
  /** `movie:<id>` or `series:<id>:s<n>`: what Search subtitles takes. */
  id: Schema.String,
  /** The languages every file has subtitles in, inside it or beside it. */
  languages: Schema.Array(Schema.String),
  /** Those of them every file has subtitles for the hearing impaired in. Absent from a Quai Home older than it. */
  hearingImpaired: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Each of the season's episodes on disk, by number; empty for a movie. */
  episodes: Schema.Array(EpisodeSubtitles),
  missing: Schema.Array(MissingSubtitles)
}).annotate({ identifier: "SubtitlesOnDisk" })
export type SubtitlesOnDisk = typeof SubtitlesOnDisk.Type

/** A title's subtitles (GLOSSARY), with those Bazarr keeps beside its files. */
export const TitleSubtitles = Schema.Struct({
  /** The movie, or each season with an episode on disk; empty with nothing on disk. */
  items: Schema.Array(SubtitlesOnDisk)
}).annotate({ identifier: "TitleSubtitles" })
export type TitleSubtitles = typeof TitleSubtitles.Type

/**
 * What deleting a title, or one season of a series (GLOSSARY: delete), would take, for its
 * confirmation: nothing goes until `deleteLibraryTitle`.
 */
export const TitleDeletion = Schema.Struct({
  title: Schema.String,
  kind: TitleKind,
  /** The one season to delete, by number (0: the specials); absent for a whole title. */
  season: Schema.optionalKey(Schema.Int),
  /** Its files in the library; 0 without any. */
  sizeBytes: Schema.Finite,
  /**
   * The title's torrents, as its page shows them: the only ones that may go with it. A season's:
   * those that hold no other season.
   */
  torrents: Schema.Array(TitleTorrent),
  /** A season's torrents that hold another season too: they keep seeding, whatever is chosen. */
  staying: Schema.optionalKey(Schema.Array(TitleTorrent)),
  /** Whether they can go with their files: false when a download client holding one deletes no file. */
  torrentsCanGo: Schema.Boolean,
  /** The space surely back for each choice; absent when Quai can't be sure. */
  spaceBack: Schema.optionalKey(Schema.Struct({
    leaveSeeding: Schema.Finite,
    withTorrents: Schema.Finite
  })),
  /**
   * Quai can't rule out other torrents seeding its files: they would stay. So when the disk has a copy
   * that is none of the title's torrents': a torrent not finished, or of a client Quai doesn't reach,
   * may be what holds it.
   */
  othersMaySeed: Schema.Boolean,
  /** A whole series that isn't over: it can stay in Sonarr for its next seasons. */
  nextSeasons: Schema.Boolean,
  /** Whether Quai Home reaches a Seerr, which the title leaves too; never for a season, whose series stays there. */
  seerr: Schema.Boolean
}).annotate({ identifier: "TitleDeletion" })
export type TitleDeletion = typeof TitleDeletion.Type

/** How to delete a title, as its confirmation was answered. */
export const DeleteTitle = Schema.Struct({
  /**
   * The torrents to delete with it, by hash, among the title's: those the confirmation showed, so
   * none goes unseen. Empty: they are left seeding.
   */
  torrents: Schema.Array(Schema.String),
  /** A whole series: its files go, and it stays in Sonarr, which downloads only what airs from now on. */
  keepForNextSeasons: Schema.Boolean,
  /**
   * It stays in Seerr with its requests, which Seerr marks as deleted at its own check. Absent: it leaves Seerr too.
   * Temporary (docs/temporary-code.md): optional for an app from before, which doesn't say it.
   */
  keepInSeerr: Schema.optionalKey(Schema.Boolean)
}).annotate({ identifier: "DeleteTitle" })
export type DeleteTitle = typeof DeleteTitle.Type

/** A title deleted from Radarr or Sonarr, and what didn't follow. */
export const TitleDeleted = Schema.Struct({
  /** The space surely back; absent when Quai can't be sure. */
  spaceBack: Schema.optionalKey(Schema.Finite),
  /** What is still there, in words: "Seerr still has its requests: Seerr didn't answer". */
  notFollowed: Schema.Array(Schema.String)
}).annotate({ identifier: "TitleDeleted" })
export type TitleDeleted = typeof TitleDeleted.Type

/** The title can't be deleted, or not this way: it downloads, or the choice doesn't fit it. */
export class CantDelete extends Schema.TaggedError<CantDelete>()("CantDelete", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** A search has nothing to look for: the title, the season or the episode misses nothing Radarr or Sonarr wants. */
export class NothingToSearch extends Schema.TaggedError<NothingToSearch>()("NothingToSearch", {
  message: Schema.String
}, { httpApiStatus: 400 }) {}

/** Radarr or Sonarr didn't answer, or refused: in its words. */
export class LibraryFailed extends Schema.TaggedError<LibraryFailed>()("LibraryFailed", {
  message: Schema.String
}, { httpApiStatus: 502 }) {}

/**
 * How a title is added to Radarr or Sonarr:
 * - `now`: a movie, or the seasons chosen of a series, as `monitor` and `search` say. From an app
 *   older than them: monitored and searched for at once;
 * - `later`: an older app's word for not monitored and nothing searched (`monitor` false, `search`
 *   `none`);
 * - `nextSeasons` (a series): monitored, only the episodes yet to air, and every season that comes.
 */
export const AddMode = Schema.Literals(["now", "later", "nextSeasons"]).annotate({ identifier: "AddMode" })
export type AddMode = typeof AddMode.Type

/**
 * What is searched as a title is added:
 * - `now`: Radarr or Sonarr searches and grabs. Only for a monitored title: neither searches one
 *   it doesn't monitor;
 * - `interactive`: nothing; the app opens the title's releases, to pick one there. A series: only
 *   monitored, Sonarr's seasons are searched once it monitors them;
 * - `none`: nothing.
 */
export const AddSearch = Schema.Literals(["now", "interactive", "none"]).annotate({ identifier: "AddSearch" })
export type AddSearch = typeof AddSearch.Type

const positive = Schema.Int.check(Schema.isGreaterThan(0))

/**
 * A title added straight to Radarr or Sonarr: a movie by its TMDB id, a series by its TVDB id (or
 * its TMDB id, which Sonarr looks up). With the profile and folder chosen, else those of the title
 * last added there (`AddChoices`), its tags too unless `tags` names them (none: without any), and a
 * new series with its `seriesType`. Two settings apart, but for a series' next seasons: `monitor`
 * (monitored, else not: nothing downloads on its own, and its *Not monitored* fix is let go at
 * once) and `search`. A series names the seasons they are for (at least one, none when neither is
 * asked); one Sonarr already has gets them. From an older app, `mode` says both, and
 * `interactiveSearch` its `interactive` search.
 */
export const AddTitle = Schema.Struct({
  kind: TitleKind,
  tmdbId: Schema.optionalKey(positive),
  tvdbId: Schema.optionalKey(positive),
  mode: AddMode,
  monitor: Schema.optionalKey(Schema.Boolean),
  search: Schema.optionalKey(AddSearch),
  seasons: Schema.optionalKey(Schema.Array(positive)),
  interactiveSearch: Schema.optionalKey(Schema.Boolean),
  qualityProfileId: Schema.optionalKey(positive),
  rootFolderPath: Schema.optionalKey(Schema.String),
  /** A new series' type; absent, the one Sonarr's lookup gives it (`standard`). */
  seriesType: Schema.optionalKey(SeriesType),
  tags: Schema.optionalKey(Schema.Array(positive))
}).annotate({ identifier: "AddTitle" })
export type AddTitle = typeof AddTitle.Type

/**
 * What the add sheet offers for a title: Radarr's or Sonarr's quality profiles and root folders,
 * those of the title last added there chosen (the first ones while it holds none), and a series'
 * seasons as Sonarr lists them.
 */
export const AddChoices = Schema.Struct({
  profiles: Schema.Array(QualityProfile),
  folders: Schema.Array(Schema.String),
  qualityProfileId: Schema.Int,
  rootFolderPath: Schema.String,
  /** A series' seasons but the specials; none for a movie. */
  seasons: Schema.Array(SeasonChoice),
  /** This Quai Home adds a title now without searching for it (`AddTitle.interactiveSearch`). Absent from one older than it. */
  interactiveSearch: Schema.optionalKey(Schema.Boolean),
  /** This Quai Home takes `AddTitle.monitor` and `search`. Absent from one older than them. */
  monitor: Schema.optionalKey(Schema.Boolean),
  /** A series' type as Sonarr would add it. Absent for a movie, and from a Quai Home that doesn't take `AddTitle.seriesType`. */
  seriesType: Schema.optionalKey(SeriesType),
  /**
   * Every tag of the service, by label. Absent when it didn't list them (the title then gets those of
   * the title last added), and from a Quai Home that doesn't take `AddTitle.tags`.
   */
  tags: Schema.optionalKey(Schema.Array(Tag)),
  /** Those of the title last added, among them: chosen at first. Absent as `tags`. */
  tagIds: Schema.optionalKey(Schema.Array(Schema.Int))
}).annotate({ identifier: "AddChoices" })
export type AddChoices = typeof AddChoices.Type

/** The title added: its library id, to open its page. */
export const TitleAdded = Schema.Struct({ id: Schema.String }).annotate({ identifier: "TitleAdded" })
export type TitleAdded = typeof TitleAdded.Type

const id = { id: Schema.String }

/** The home's movies and series, for the app's Library tab. */
export class LibraryGroup extends HttpApiGroup.make("library")
  .add(
    // `unless`: the `version` of the library the app holds. Still the same: 304, and nothing is sent.
    // `read=now` (a pull to refresh): Radarr and Sonarr are read anew, not from their answers kept.
    HttpApiEndpoint.get("library", "/library", {
      query: { unless: Schema.optionalKey(Schema.String), read: Schema.optionalKey(Schema.Literal("now")) },
      success: [Library, HttpApiSchema.Empty(304)]
    })
      .annotate(OpenApi.Identifier, "getLibrary")
      .middleware(DeviceAuth),
    // Read apart from the library: a history takes longer than a list, and only a tile shows it.
    HttpApiEndpoint.get("downloaded", "/library/downloaded", { success: Downloaded })
      .annotate(OpenApi.Identifier, "getDownloaded")
      .middleware(DeviceAuth),
    // `id`: a library id, `movie:<id>` or `series:<id>`.
    HttpApiEndpoint.get("title", "/library/:id", {
      params: id,
      success: TitleDetail,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getTitle")
      .middleware(DeviceAuth),
    // Read apart from the title: the download clients and the disk take longer than Radarr or Sonarr.
    HttpApiEndpoint.get("torrents", "/library/:id/torrents", {
      params: id,
      success: TitleTorrents,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getTitleTorrents")
      .middleware(DeviceAuth),
    // Read apart from the title: Bazarr silent leaves the rest of the page as it is. Not found: no
    // such title, or a home without Bazarr.
    HttpApiEndpoint.get("subtitles", "/library/:id/subtitles", {
      params: id,
      success: TitleSubtitles,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getTitleSubtitles")
      .middleware(DeviceAuth),
    // Bazarr looks now for the subtitles a movie, or a season (`series:<id>:s<n>`), misses. It answers
    // once it is asked, not once they are found.
    HttpApiEndpoint.post("searchSubtitles", "/library/:id/search-subtitles", {
      params: id,
      error: [NothingToSearch, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "searchTitleSubtitles")
      .middleware(DeviceAuth),
    // Radarr or Sonarr searches the indexers now for what the title (or the season,
    // `series:<id>:s<n>`) misses, and grabs what it finds as it would on its own.
    HttpApiEndpoint.post("search", "/library/:id/search", {
      params: id,
      error: [NothingToSearch, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "searchTitle")
      .middleware(DeviceAuth),
    // An interactive search for what a movie, a season or an episode (`series:<id>:s<n>:e<n>`) misses,
    // or to replace the file a movie or an episode has: the releases the indexers have, to pick one. It can take
    // close to a minute. A whole series isn't found.
    HttpApiEndpoint.get("releases", "/library/:id/releases", {
      params: id,
      success: Releases,
      error: [NothingToSearch, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "searchTitleReleases")
      .middleware(DeviceAuth),
    // Grabs the release picked, while what it is for still misses its file, or to replace it when asked (`replace`).
    HttpApiEndpoint.post("grab", "/library/:id/grab", {
      params: id,
      payload: GrabRelease,
      error: [NothingToSearch, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "grabTitleRelease")
      .middleware(DeviceAuth),
    // What adding a title offers. Not found: no Radarr or Sonarr for its kind, or a title it doesn't know.
    HttpApiEndpoint.get("addChoices", "/library/add-choices", {
      query: {
        kind: TitleKind,
        tmdbId: Schema.optionalKey(Schema.FiniteFromString),
        tvdbId: Schema.optionalKey(Schema.FiniteFromString)
      },
      success: AddChoices,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "addChoices")
      .middleware(DeviceAuth),
    // Adds a title to Radarr or Sonarr, with Monitor and Search as asked, or a series for its next seasons. Not found:
    // no Radarr or Sonarr for its kind, or a title it doesn't know.
    HttpApiEndpoint.post("add", "/library", {
      payload: AddTitle,
      success: TitleAdded,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "addTitle")
      .middleware(DeviceAuth),
    // Monitor: a not monitored title monitored and searched for, a series' every season with
    // aired episodes missing; or one season Sonarr doesn't monitor (`series:<id>:s<n>`).
    HttpApiEndpoint.post("monitor", "/library/:id/monitor", {
      params: id,
      error: [NothingToSearch, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "monitorLibraryTitle")
      .middleware(DeviceAuth),
    // A Monitor switch of the Title page: Radarr monitors the movie or not; Sonarr the series (its
    // seasons as they are), one season with its episodes (`series:<id>:s<n>`) or one episode
    // (`series:<id>:s<n>:e<n>`). Nothing is searched; a whole title turned off has its Not monitored
    // fix let go at once.
    HttpApiEndpoint.put("setMonitored", "/library/:id/monitor", {
      params: id,
      payload: SetMonitored,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "setTitleMonitored")
      .middleware(DeviceAuth),
    // A series' Next seasons switch: Sonarr monitors the seasons to come, or not. The series and the
    // seasons it has stay as they are; nothing is searched.
    HttpApiEndpoint.put("setNextSeasons", "/library/:id/next-seasons", {
      params: id,
      payload: SetMonitored,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "setTitleNextSeasons")
      .middleware(DeviceAuth),
    // Edit: the title's quality profile, its root folder (its files moved there), its tags or a
    // series' type, changed in Radarr or Sonarr. Nothing is searched. A season isn't found.
    HttpApiEndpoint.put("edit", "/library/:id/edit", {
      params: id,
      payload: EditTitle,
      error: [LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "editTitle")
      .middleware(DeviceAuth),
    // What deleting it would take, for the confirmation: a title, or one season (`series:<id>:s<n>`).
    HttpApiEndpoint.get("deletion", "/library/:id/deletion", {
      params: id,
      success: TitleDeletion,
      error: [CantDelete, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "getTitleDeletion")
      .middleware(DeviceAuth),
    // Deletes it with its files: from Radarr or Sonarr first (refused there, nothing goes), then its
    // torrents, then Seerr. A season: its files go and Sonarr stops monitoring it; its series stays,
    // in Seerr too.
    HttpApiEndpoint.post("delete", "/library/:id/delete", {
      params: id,
      payload: DeleteTitle,
      success: TitleDeleted,
      error: [CantDelete, LibraryFailed, HttpApiError.NotFound]
    })
      .annotate(OpenApi.Identifier, "deleteLibraryTitle")
      .middleware(DeviceAuth)
  )
  .middleware(HomeRequired)
  .prefix("/api")
{}
