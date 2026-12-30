import { type EpisodeRow, say, type SeasonDetail, type TitleDetail } from "@quai/api"
import { type ArrFile, epochSeconds, mediaFile } from "../integrations/arr.ts"
import type { RadarrMovie } from "../integrations/radarr.ts"
import type { SonarrEpisode, SonarrSeries } from "../integrations/sonarr.ts"
import * as LibraryId from "./LibraryId.ts"

/**
 * What a title's page shows beyond its library row, worked out from Radarr's or Sonarr's answers:
 * a movie's file, a series' seasons with what each misses, and whether Search now and an interactive
 * search have something to look for. Search now never looks for a file already on disk: upgrades are Radarr's and
 * Sonarr's own decision, with their profiles. An interactive search can replace one, by the release picked.
 */

/**
 * Without its file: what an interactive search may look for, monitored or not, out or not. Radarr's `isAvailable`
 * is its guess from TMDB's dates, wrong for a movie TMDB gives no digital date: the indexers say what there is.
 */
export const movieWanted = (movie: RadarrMovie) => movie.hasFile !== true

/** Wanted, out (Radarr's `isAvailable`) and monitored: what Radarr's Wanted lists, and what Search now looks for. */
export const movieSearchable = (movie: RadarrMovie) =>
  movieWanted(movie) && movie.isAvailable !== false && movie.monitored !== false

/** What the title is about, when Radarr or Sonarr say it. */
const overviewOf = ({ overview }: { readonly overview?: string | undefined }) =>
  overview === undefined || overview === "" ? {} : { overview }

/** The collection Radarr says the movie is part of; none without its name or its id. */
const collectionOf = ({ collection }: RadarrMovie) => {
  const { title, tmdbId } = collection ?? {}
  return title === undefined || title === null || title === "" || tmdbId === undefined || tmdbId <= 0
    ? {}
    : { collection: { id: tmdbId, name: title } }
}

export const movieDetail = (movie: RadarrMovie, files: ReadonlyArray<ArrFile>): TitleDetail => {
  const file = movie.hasFile === true ? files[0] : undefined
  return {
    id: LibraryId.movie(movie.id),
    ...overviewOf(movie),
    ...(file === undefined ? {} : { file: mediaFile(file) }),
    ...collectionOf(movie),
    searchable: movieSearchable(movie),
    monitored: movie.monitored !== false,
    // Not monitored too: the release picked is grabbed, the movie left as it is. Not out too.
    interactiveSearch: movieWanted(movie),
    replaceable: movie.hasFile === true
  }
}

const airsAt = (episode: SonarrEpisode) => epochSeconds(episode.airDateUtc)

const row = (episode: SonarrEpisode): EpisodeRow => {
  const at = airsAt(episode)
  return {
    season: episode.seasonNumber,
    episode: episode.episodeNumber,
    ...(episode.title === undefined || episode.title === "" ? {} : { title: episode.title }),
    ...(at === undefined ? {} : { airsAt: at })
  }
}

/**
 * Monitored, aired by `nowSeconds` and without its file: what Sonarr's Wanted → Missing lists, and
 * the only episodes the searches look for. An episode with no air date hasn't aired.
 */
export const missingEpisodes = (
  episodes: ReadonlyArray<SonarrEpisode>,
  nowSeconds: number
): ReadonlyArray<SonarrEpisode> =>
  episodes.filter((episode) => {
    const at = airsAt(episode)
    return episode.hasFile !== true && episode.monitored !== false && at !== undefined && at <= nowSeconds
  }).sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber)

/** A season's name: the specials are Sonarr's season 0. */
export const seasonName = (number: number) =>
  number === 0
    ? say("titleDetail.specials")
    : say("titleDetail.season", { number })

/**
 * Whether Sonarr still has an episode of these to download as it airs: monitored, without its file,
 * and not aired by `nowSeconds`. Stopping their season's monitoring would cut them.
 */
export const awaitsEpisodes = (episodes: ReadonlyArray<SonarrEpisode>, nowSeconds: number) =>
  episodes.some((episode) =>
    episode.hasFile !== true && episode.monitored !== false && (airsAt(episode) ?? Infinity) > nowSeconds
  )

/** Whether an episode of these aired by `nowSeconds` without a file: what monitoring their season would look for. */
const missesAired = (episodes: ReadonlyArray<SonarrEpisode>, nowSeconds: number) =>
  episodes.some((episode) => episode.hasFile !== true && (airsAt(episode) ?? Infinity) <= nowSeconds)

/** The first episode to air after `nowSeconds`, monitored or not. */
const nextEpisode = (episodes: ReadonlyArray<SonarrEpisode>, nowSeconds: number) =>
  episodes
    .filter((episode) => (airsAt(episode) ?? 0) > nowSeconds)
    .sort((left, right) => airsAt(left)! - airsAt(right)!)[0]

/** Each name by how many files have it, the most common first. */
const byCount = (names: ReadonlyArray<string>) => {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map((
    [name]
  ) => name)
}

/** The languages every list has, in the first one's order: a season "in French" has French in every episode. */
export const inEvery = (lists: ReadonlyArray<ReadonlyArray<string>>) =>
  lists.length === 0 ? [] : lists[0]!.filter((language) => lists.every((list) => list.includes(language)))

/** One season's episodes and files, with what Sonarr says of it. */
interface SeasonInput {
  readonly seriesId: number
  readonly number: number
  readonly monitored: boolean
  readonly episodes: ReadonlyArray<SonarrEpisode>
  readonly files: ReadonlyArray<ArrFile>
}

const season = (
  { episodes, files, monitored, number, seriesId }: SeasonInput,
  nowSeconds: number
): SeasonDetail => {
  const media = files.map(mediaFile)
  const mediaById = new Map(files.map((file) => [file.id, mediaFile(file)]))
  const fileOf = (episode: SonarrEpisode) => {
    const file = episode.hasFile === true ? mediaById.get(episode.episodeFileId ?? 0) : undefined
    return file === undefined ? {} : { file }
  }
  return {
    id: LibraryId.season(seriesId, number),
    number,
    monitored,
    have: episodes.filter((episode) => episode.hasFile === true).length,
    total: episodes.length,
    sizeBytes: media.reduce((total, file) => total + file.sizeBytes, 0),
    missing: missingEpisodes(episodes, nowSeconds).map(row),
    episodes: [...episodes].sort((left, right) => left.episodeNumber - right.episodeNumber).map((episode) => ({
      ...row(episode),
      onDisk: episode.hasFile === true,
      monitored: episode.monitored !== false,
      ...fileOf(episode),
      id: LibraryId.episode(seriesId, number, episode.episodeNumber)
    })),
    qualities: byCount(media.flatMap((file) => file.quality === undefined ? [] : [file.quality])),
    audioLanguages: inEvery(media.map((file) => file.audioLanguages)),
    subtitleLanguages: inEvery(media.map((file) => file.subtitleLanguages)),
    deletable: files.length > 0 && !awaitsEpisodes(episodes, nowSeconds),
    monitorable: !monitored && missesAired(episodes, nowSeconds)
  }
}

/** The specials (season 0) after the others, as people look for them. */
const specialsLast = (left: number, right: number) => (left === 0 ? 1 : 0) - (right === 0 ? 1 : 0) || left - right

/**
 * A series' seasons: those Sonarr lists, and any its episodes name that it doesn't. A series Sonarr
 * doesn't monitor has nothing to search, whatever its episodes say.
 */
export const seriesDetail = (
  series: SonarrSeries,
  episodes: ReadonlyArray<SonarrEpisode>,
  files: ReadonlyArray<ArrFile>,
  nowSeconds: number
): TitleDetail => {
  const monitoredSeasons = new Map(
    (series.seasons ?? []).map((known) => [known.seasonNumber, known.monitored !== false])
  )
  const numbers = [...new Set([...monitoredSeasons.keys(), ...episodes.map((episode) => episode.seasonNumber)])]
    .sort(specialsLast)
  const seasons = numbers.map((number) =>
    season({
      seriesId: series.id,
      number,
      monitored: monitoredSeasons.get(number) ?? false,
      episodes: episodes.filter((episode) => episode.seasonNumber === number),
      files: files.filter((file) => file.seasonNumber === number)
    }, nowSeconds)
  )
  const next = nextEpisode(episodes, nowSeconds)
  const searchable = series.monitored !== false && seasons.some((known) => known.missing.length > 0)
  return {
    id: LibraryId.series(series.id),
    ...overviewOf(series),
    seasons,
    ...(next === undefined ? {} : { next: row(next) }),
    searchable,
    monitored: series.monitored !== false,
    nextSeasons: series.monitorNewItems === "all",
    interactiveSearch: searchable,
    replaceable: episodes.some((episode) => episode.hasFile === true)
  }
}

/**
 * The episodes the searches look for: the series' missing ones, one season's, or one alone. None
 * when Sonarr doesn't monitor the series.
 */
export const episodesToSearch = (
  series: SonarrSeries,
  episodes: ReadonlyArray<SonarrEpisode>,
  of: { readonly season?: number; readonly episode?: number },
  nowSeconds: number
): ReadonlyArray<SonarrEpisode> =>
  series.monitored === false ?
    [] :
    missingEpisodes(episodes, nowSeconds).filter((episode) =>
      (of.season === undefined || episode.seasonNumber === of.season) &&
      (of.episode === undefined || episode.episodeNumber === of.episode)
    )

/** The episodes one file holds, this one among them: replacing the file takes it from each. */
export const episodesOfItsFile = (
  episode: SonarrEpisode,
  episodes: ReadonlyArray<SonarrEpisode>
): ReadonlyArray<SonarrEpisode> => {
  const fileId = episode.episodeFileId ?? 0
  return fileId === 0 ? [episode] : episodes.filter((other) => other.episodeFileId === fileId)
}
