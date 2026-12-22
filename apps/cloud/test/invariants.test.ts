/**
 * The rules Quai's pure computations hold on any input, checked on generated ones: the invariants
 * the code relies on without saying, and the bugs fixed once, each as the rule the fix restored
 * (its commit named). A counterexample prints the input, shrunk, and the seed to replay it.
 */
import { describe, expect, it } from "@effect/vitest"
import { unmonitoredCandidate } from "@quai/domain/fixes/series.ts"
import { lookupIds, type MediaLookup } from "@quai/domain/flows/Events.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { epochSeconds, seasonOfRelease } from "@quai/domain/integrations/arr.ts"
import { titlesOf } from "@quai/domain/integrations/jellyfin.ts"
import { matchTitle } from "@quai/domain/integrations/mediaServer.ts"
import { episodeCode } from "@quai/domain/integrations/sonarr.ts"
import * as LibraryId from "@quai/domain/library/LibraryId.ts"
import {
  activityItems,
  type DayInputs,
  dayReleases,
  maxItems,
  rangeReleases
} from "@quai/domain/releases/ReleaseDays.ts"
import { byDate, dueAt, episodeRange, mondayOf, releaseItems } from "@quai/domain/upcoming/Rows.ts"
import { ShownSpaceBack } from "@quai/domain/upcoming/ShownSpaceBack.ts"
import {
  covers,
  spaceBack,
  type SpaceBackInput,
  surelyLast,
  torrentGoing,
  type TorrentInput
} from "@quai/domain/upcoming/SpaceBack.ts"
import { Effect, Layer, Schema } from "effect"

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))
const runs = (count: number) => ({ arbitrary: { runs: count } })
const dayMs = 24 * 3600_000
const dayNamed = (index: number) => new Date(index * dayMs).toISOString().slice(0, 10)

describe("a library id", () => {
  const Id = between(0, 1_000_000)
  const Season = between(0, 99)

  it.prop("reads back as it was made", { id: Id, season: Season, number: Season }, ({ id, number, season }) => {
    expect(LibraryId.parse(LibraryId.movie(id))).toEqual({ kind: "movie", id })
    expect(LibraryId.parse(LibraryId.series(id))).toEqual({ kind: "series", id })
    expect(LibraryId.parse(LibraryId.season(id, season))).toEqual({ kind: "series", id, season })
    expect(LibraryId.parse(LibraryId.episode(id, season, number))).toEqual({
      kind: "series",
      id,
      season,
      episode: number
    })
  })

  it.prop("anything it didn't make is no id, and is its own title", { text: Schema.String }, ({ text }) => {
    const parsed = LibraryId.parse(text)
    if (parsed === undefined) {
      expect(LibraryId.titleOf(text)).toBe(text)
      return
    }
    const remade = parsed.kind === "movie"
      ? LibraryId.movie(parsed.id)
      : parsed.season === undefined
      ? LibraryId.series(parsed.id)
      : parsed.episode === undefined
      ? LibraryId.season(parsed.id, parsed.season)
      : LibraryId.episode(parsed.id, parsed.season, parsed.episode)
    // Leading zeros aside ("movie:007"), what parses is what was made.
    expect(LibraryId.parse(remade)).toEqual(parsed)
  })

  it.prop("a season's title is its series, a title's title is itself", { id: Id, season: Season }, ({ id, season }) => {
    const series = LibraryId.series(id)
    expect(LibraryId.titleOf(LibraryId.season(id, season))).toBe(series)
    expect(LibraryId.titleOf(series)).toBe(series)
    expect(LibraryId.titleOf(LibraryId.movie(id))).toBe(LibraryId.movie(id))
  })

  it.prop(
    "a deletion covers itself and its seasons, never another title nor the series of a season",
    { id: Id, other: Id, season: Season },
    ({ id, other, season }) => {
      const series = LibraryId.series(id)
      const part = LibraryId.season(id, season)
      expect([covers(series, series), covers(part, part), covers(series, part)]).toEqual([true, true, true])
      expect(covers(part, series)).toBe(false)
      expect(covers(LibraryId.movie(id), series)).toBe(false)
      if (other !== id) expect(covers(LibraryId.series(other), part)).toBe(false)
    }
  )
})

describe("a release's season", () => {
  const Words = Schema.Array(Schema.Literals(["Dark", "Matter", "MULTI", "1080p", "WEB", "x264", "2024"]))
  const named = (words: ReadonlyArray<string>, marker: string, tail: ReadonlyArray<string>) =>
    [...words, marker, ...tail].join(".")

  it.prop(
    "one season named, with or without an episode, is that season",
    { words: Words, tail: Words, season: between(0, 99), episode: between(1, 999) },
    ({ words, tail, season, episode }) => {
      const code = `S${String(season).padStart(2, "0")}`
      expect(seasonOfRelease(named(words, code, tail))).toBe(season)
      expect(seasonOfRelease(named(words, `${code}E${episode}`, tail))).toBe(season)
      expect(seasonOfRelease(named(words, code.toLowerCase(), tail))).toBe(season)
    }
  )

  it.prop(
    "several seasons named are the whole series",
    { words: Words, tail: Words, first: between(0, 98), more: between(1, 20) },
    ({ words, tail, first, more }) => {
      const last = Math.min(99, first + more)
      expect(seasonOfRelease(named(words, `S${first}-S${last}`, tail))).toBeUndefined()
      expect(seasonOfRelease(named(words, `S${first}`, [`S${last}`, ...tail]))).toBeUndefined()
    }
  )

  it.prop("no season named is none", { words: Words }, ({ words }) => {
    expect(seasonOfRelease(words.join("."))).toBeUndefined()
  })
})

describe("an *arr date", () => {
  it.prop("is never zero or before 1970: their unknown (year 1) is no date", { text: Schema.String }, ({ text }) => {
    const seconds = epochSeconds(text)
    expect(seconds === undefined || (Number.isInteger(seconds) && seconds >= 0)).toBe(true)
  })

  it.prop("a real instant reads back to the second", { ms: between(1000, 4_102_444_800_000) }, ({ ms }) => {
    expect(epochSeconds(new Date(ms).toISOString())).toBe(Math.floor(ms / 1000))
    expect(epochSeconds("0001-01-01T00:00:00Z")).toBeUndefined()
  })
})

// c02faeb: a monitored series with no season monitored is followed, not Not monitored.
describe("a series nothing downloads", () => {
  const Season = Schema.Struct({
    seasonNumber: between(0, 5),
    monitored: Schema.Boolean,
    statistics: Schema.Struct({ episodeFileCount: between(0, 12), totalEpisodeCount: between(0, 12) })
  })
  const Show = Schema.Struct({ monitored: Schema.Boolean, seasons: Schema.Array(Season) })
  const series = (show: typeof Show.Type) => ({ id: 1, tvdbId: 1, title: "Dark Matter", ...show })

  it.prop("is never a monitored one, whatever its seasons", { show: Show }, ({ show }) => {
    expect(unmonitoredCandidate(series({ ...show, monitored: true }))).toBe(false)
  })

  it.prop("is one not monitored that misses episodes of a real season, and only then", { show: Show }, ({ show }) => {
    const missing = show.seasons.some((season) =>
      season.seasonNumber > 0 && season.statistics.episodeFileCount < season.statistics.totalEpisodeCount
    )
    expect(unmonitoredCandidate(series({ ...show, monitored: false }))).toBe(missing)
  })
})

// c47a808, 7052b14: a title is found in Jellyfin by any id both know, never by its name.
describe("a title found in Jellyfin", () => {
  const Provider = Schema.Literals(["Tmdb", "Tvdb", "Imdb", "tmdb", "TVDB", "IMDB"])
  const ItemSchema = Schema.Struct({
    Id: Schema.String,
    ProviderIds: Schema.Array(Schema.Struct({ provider: Provider, id: between(1, 6) }))
  })
  const Items = Schema.Array(ItemSchema)
  const LookupSchema = Schema.Struct({
    movie: Schema.Boolean,
    tmdbId: between(1, 6),
    tvdbId: between(1, 6),
    imdbId: Schema.optional(between(1, 6))
  })
  const itemsOf = (items: typeof Items.Type) => ({
    Items: items.map((item) => ({
      Id: item.Id,
      ProviderIds: Object.fromEntries(item.ProviderIds.map(({ id, provider }) => [provider, String(id)]))
    }))
  })
  const lookupOf = (lookup: typeof LookupSchema.Type): MediaLookup => {
    const imdbId = lookup.imdbId === undefined ? {} : { imdbId: String(lookup.imdbId) }
    return lookup.movie
      ? { _tag: "Movie", tmdbId: lookup.tmdbId, title: "Dark Matter", ...imdbId }
      : {
        _tag: "Episodes",
        tvdbId: lookup.tvdbId,
        tmdbId: lookup.tmdbId,
        title: "Dark Matter",
        episodes: [],
        ...imdbId
      }
  }

  it.prop(
    "is the first item sharing an id of the same provider, whatever the provider's case; none when none does",
    { items: Items, lookup: LookupSchema },
    ({ items, lookup }) => {
      const wanted = lookupIds(lookupOf(lookup))
      const shares = (item: typeof ItemSchema.Type) =>
        // One id per spelling of a provider, as in the record Jellyfin sends: the last written.
        wanted.some(([provider, id]) =>
          Object.entries(Object.fromEntries(item.ProviderIds.map((known) => [known.provider, String(known.id)])))
            .some(([name, known]) => name.toLowerCase() === provider && known === id)
        )
      expect(matchTitle(titlesOf(itemsOf(items)), lookupOf(lookup))).toBe(items.find(shares)?.Id ?? null)
    },
    runs(500)
  )

  it.prop("a movie is never found by a TVDB id", { id: between(1, 6) }, ({ id }) => {
    const items = { Items: [{ Id: "series", ProviderIds: { Tvdb: String(id) } }] }
    expect(matchTitle(titlesOf(items), { _tag: "Movie", tmdbId: id, title: "Dark Matter" })).toBeNull()
  })
})

describe("the releases of some days", () => {
  const zone = "Europe/Paris"
  const firstIndex = 20_800
  const Episode = Schema.Struct({
    id: between(1, 12),
    seriesId: between(1, 4),
    hour: between(-30, 24 * 6),
    monitored: Schema.Boolean,
    hasFile: Schema.Boolean
  })
  const Movie = Schema.Struct({
    id: between(1, 12),
    digital: Schema.optional(between(-2, 6)),
    physical: Schema.optional(between(-2, 6)),
    monitored: Schema.Boolean,
    hasFile: Schema.Boolean
  })
  const Queued = Schema.Struct({ id: between(1, 12), status: Schema.Literals(["downloading", "queued", "paused"]) })
  const Home = Schema.Struct({
    episodes: Schema.Array(Episode),
    movies: Schema.Array(Movie),
    sonarrQueue: Schema.Array(Queued),
    radarrQueue: Schema.Array(Queued)
  })
  const midnight = (offset: number) => new Date((firstIndex + offset) * dayMs).toISOString()
  // A service lists a title once: the first of each id is kept.
  const once = <A extends { readonly id: number }>(listed: ReadonlyArray<A>) =>
    listed.filter((entry, index) => listed.findIndex((other) => other.id === entry.id) === index)
  const inputsOf = (home: typeof Home.Type): DayInputs => ({
    episodes: once(home.episodes).map((episode) => ({
      id: episode.id,
      seriesId: episode.seriesId,
      seasonNumber: 1,
      episodeNumber: episode.id,
      airDateUtc: new Date(firstIndex * dayMs + episode.hour * 3600_000).toISOString(),
      monitored: episode.monitored,
      hasFile: episode.hasFile,
      series: { title: `Series ${episode.seriesId}` }
    })),
    movies: once(home.movies).map((movie) => ({
      id: movie.id,
      title: `Movie ${movie.id}`,
      monitored: movie.monitored,
      hasFile: movie.hasFile,
      ...(movie.digital === undefined ? {} : { digitalRelease: midnight(movie.digital) }),
      ...(movie.physical === undefined ? {} : { physicalRelease: midnight(movie.physical) })
    })),
    sonarrQueue: home.sonarrQueue.map((row) => ({ id: row.id, episodeId: row.id, status: row.status })),
    radarrQueue: home.radarrQueue.map((row) => ({ id: row.id, movieId: row.id, status: row.status }))
  })
  const first = dayNamed(firstIndex)
  const days = [0, 1, 2, 3].map((offset) => dayNamed(firstIndex + offset))

  it.prop(
    "each is out once, on a day asked for, and that day's releases have it as it is",
    { home: Home },
    ({ home }) => {
      const inputs = inputsOf(home)
      const dated = rangeReleases(first, days.length, zone, inputs)
      expect(new Set(dated.map((entry) => entry.release.id)).size).toBe(dated.length)
      for (const entry of dated) {
        expect(days).toContain(entry.day)
        expect(dayReleases(entry.day, zone, inputs)).toContainEqual(entry.release)
      }
    },
    runs(300)
  )

  it.prop(
    "none of a day's is lost over several days; a movie out twice shows on its first day",
    { home: Home },
    ({ home }) => {
      const inputs = inputsOf(home)
      const dated = rangeReleases(first, days.length, zone, inputs)
      const dayOfRelease = new Map(dated.map((entry) => [entry.release.id, entry.day]))
      for (const day of days) {
        for (const release of dayReleases(day, zone, inputs)) {
          const shown = dayOfRelease.get(release.id)
          expect(shown).toBeDefined()
          expect(release.kind === "movie" ? shown! <= day : shown === day).toBe(true)
        }
      }
    },
    runs(300)
  )

  it.prop(
    "a title stands where its file and the queue put it: here, downloading as soon as one row is, grabbed, missing",
    { home: Home },
    ({ home }) => {
      const inputs = inputsOf(home)
      const statusOf = (hasFile: boolean, rows: ReadonlyArray<typeof Queued.Type>, id: number) => {
        if (hasFile) return "available"
        const own = rows.filter((row) => row.id === id)
        if (own.length === 0) return "missing"
        return own.some((row) => row.status === "downloading") ? "downloading" : "grabbed"
      }
      for (const { release } of rangeReleases(first, days.length, zone, inputs)) {
        const id = Number(release.id.split(":")[1])
        const expected = release.kind === "episode"
          ? statusOf(once(home.episodes).find((episode) => episode.id === id)!.hasFile, home.sonarrQueue, id)
          : statusOf(once(home.movies).find((movie) => movie.id === id)!.hasFile, home.radarrQueue, id)
        expect([release.id, release.status]).toEqual([release.id, expected])
      }
    },
    runs(300)
  )

  it.prop(
    "nothing not monitored is out, and they come in order: by day, then by air time, a movie last",
    { home: Home },
    ({ home }) => {
      const dated = rangeReleases(first, days.length, zone, inputsOf(home))
      const unmonitored = new Set([
        ...once(home.episodes).filter((episode) => !episode.monitored).map((episode) => `episode:${episode.id}`),
        ...once(home.movies).filter((movie) => !movie.monitored).map((movie) => `movie:${movie.id}`)
      ])
      expect(dated.filter((entry) => unmonitored.has(entry.release.id))).toEqual([])
      dated.slice(1).forEach((entry, index) => {
        const previous = dated[index]!
        expect(previous.day <= entry.day).toBe(true)
        if (previous.day === entry.day) {
          expect((previous.release.airsAt ?? Infinity) <= (entry.release.airsAt ?? Infinity)).toBe(true)
        }
      })
    },
    runs(300)
  )

  // 9b18a15: Upcoming always shows the episode.
  it.prop(
    "Upcoming has a row for every title without its file, a series' episodes of a day in one, the episode always said",
    { home: Home },
    ({ home }) => {
      const dated = rangeReleases(first, days.length, zone, inputsOf(home))
      const rows = releaseItems(dated, zone)
      const awaited = dated.filter((entry) => entry.release.status !== "available")
      const expected = new Set(
        awaited.map((entry) =>
          entry.release.kind === "episode" ? `${entry.release.libraryId}@${entry.day}` : entry.release.id
        )
      )
      expect(rows.length).toBe(expected.size)
      expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
      for (const row of rows) {
        expect(row.service === "sonarr" ? row.episode !== undefined && row.timed : !row.timed).toBe(true)
      }
    },
    runs(300)
  )

  it.prop(
    "a Live Activity has 4 lines at most, 40 characters each, those still awaited first when some are cut",
    { home: Home },
    ({ home }) => {
      const releases = rangeReleases(first, days.length, zone, inputsOf(home)).map((entry) => entry.release)
      const lines = activityItems(releases)
      expect(lines.length).toBe(Math.min(maxItems, releases.length))
      expect(lines.every((line) => line.title.length <= 40)).toBe(true)
      const awaited = releases.filter((release) => release.status !== "available").length
      expect(lines.filter((line) => line.state !== "done").length).toBe(
        releases.length <= maxItems ? awaited : Math.min(maxItems, awaited)
      )
    },
    runs(300)
  )
})

describe("Upcoming's rows", () => {
  it.prop(
    "episodes of a day read as a range from the first to the last",
    { season: between(1, 20), other: between(1, 20), episodes: Schema.NonEmptyArray(between(1, 99)) },
    ({ season, other, episodes }) => {
      const codes = episodes.map((episode) => episodeCode(season, episode))
      const lowest = episodeCode(season, Math.min(...episodes))
      const highest = episodeCode(season, Math.max(...episodes))
      expect(episodeRange(codes)).toBe(lowest === highest ? lowest : `${lowest}–${highest.slice(3)}`)
      expect(episodeRange([...codes].reverse())).toBe(episodeRange(codes))
      if (other > season) {
        expect(episodeRange([...codes, episodeCode(other, 1)])).toBe(`${lowest}–${episodeCode(other, 1)}`)
      }
    }
  )

  it.prop("a week's Monday is a Monday, the day's own week's", { index: between(0, 60_000) }, ({ index }) => {
    const monday = mondayOf(dayNamed(index))
    const mondayIndex = Date.parse(monday) / dayMs
    expect(new Date(monday).getUTCDay()).toBe(1)
    expect(index - mondayIndex >= 0 && index - mondayIndex <= 6).toBe(true)
    expect(mondayOf(monday)).toBe(monday)
  })

  // 1cc60c6: a planned deletion shows when Reclaimerr really deletes it.
  it.prop(
    "what a service does at a date already past shows now, never in the past; a date to come as it is",
    { at: between(0, 4_000_000_000), now: between(0, 4_000_000_000_000) },
    ({ at, now }) => {
      const due = dueAt(at, now)
      expect(due * 1000 > now - 1000).toBe(true)
      expect(due).toBe(at * 1000 >= now ? at : Math.floor(now / 1000))
    }
  )

  it.prop(
    "rows sort the same whatever order they were read in",
    {
      rows: Schema.Array(
        Schema.Struct({
          at: Schema.optional(between(0, 5)),
          title: Schema.Literals(["Alpha", "Bravo", "Écho", "alpha"])
        })
      )
    },
    ({ rows }) => {
      const items = rows.map((row, index) => ({
        id: String(index),
        kind: "releaseDay" as const,
        service: "radarr" as const,
        title: row.title,
        ...(row.at === undefined ? {} : { at: row.at }),
        timed: false,
        earliest: false
      }))
      const shown = (sorted: ReadonlyArray<typeof items[number]>) => sorted.map((item) => [item.at, item.title])
      expect(shown([...items].reverse().sort(byDate))).toEqual(shown([...items].sort(byDate)))
      const sorted = [...items].sort(byDate)
      sorted.slice(1).forEach((item, index) =>
        expect((sorted[index]!.at ?? Infinity) <= (item.at ?? Infinity)).toBe(true)
      )
    }
  )
})

describe("space back", () => {
  const Key = Schema.Literals([
    LibraryId.movie(1),
    LibraryId.movie(2),
    LibraryId.series(1),
    LibraryId.season(1, 1),
    LibraryId.season(1, 2)
  ])
  const Cleanup = Schema.Struct({
    at: Schema.optional(between(1, 6)),
    timing: Schema.Literals(["at", "by", "from"]),
    freesFiles: Schema.Boolean
  })
  const Torrent = Schema.Struct({
    name: Schema.Literals(["Alien.1979.1080p", "Heat.1995.2160p", "Dark.S01.MULTI", "dark.s01.multi", "Other.Thing"]),
    size: Schema.Literals([1000, 1001, 5000]),
    category: Schema.optional(Schema.Literals(["movies", "unlinked"])),
    cleanup: Schema.optional(Cleanup),
    grabbedFor: Schema.optional(Key)
  })
  const Deletion = Schema.Struct({
    title: Schema.Literals(["Alien", "Heat", "Dark", "Solaris"]),
    key: Schema.optional(Key),
    at: between(1, 6),
    sizeBytes: Schema.optional(Schema.Literals([1000, 5000, 9000]))
  })
  const Hardlinks = Schema.optional(Schema.Boolean)
  const World = Schema.Struct({
    deletions: Schema.Array(Deletion),
    torrents: Schema.Array(Torrent),
    releases: Schema.Array(Schema.Struct({
      key: Key,
      name: Schema.Literals(["Alien.1979.1080p", "Dark.S01.MULTI", "Solaris.1972"]),
      size: Schema.optional(Schema.Literals([1000, 5000]))
    })),
    movieHardlinks: Hardlinks,
    seriesHardlinks: Hardlinks,
    inLibrary: Schema.Boolean,
    unlinked: Schema.Boolean
  })
  type World = typeof World.Type

  const hashOf = (index: number) => `hash${index}`
  const inputOf = (
    world: World,
    torrents: ReadonlyArray<TorrentInput>
  ): SpaceBackInput => ({
    deletions: world.deletions.map((deletion, index) => ({
      id: String(index),
      title: deletion.title,
      key: deletion.key,
      at: deletion.at,
      sizeBytes: deletion.sizeBytes
    })),
    torrents,
    titles: new Map(
      world.torrents.flatMap((torrent, index) =>
        torrent.grabbedFor === undefined ? [] : [[hashOf(index), torrent.grabbedFor] as const]
      )
    ),
    releases: world.releases.map((release) => ({ key: release.key, name: release.name, size: release.size })),
    inLibrary: () => world.inLibrary,
    hardlinks: { movie: world.movieHardlinks, series: world.seriesHardlinks },
    unlinkedCategory: world.unlinked ? "unlinked" : undefined
  })
  const torrentsOf = (world: World, spell: (hash: string) => string = (hash) => hash) =>
    world.torrents.map((torrent, index) => ({
      hash: spell(hashOf(index)),
      name: torrent.name,
      size: torrent.size,
      category: torrent.category,
      cleanup: torrent.cleanup === undefined
        ? undefined
        : { at: torrent.cleanup.at, timing: torrent.cleanup.timing, freesFiles: torrent.cleanup.freesFiles }
    }))
  const plain = (back: ReturnType<typeof spaceBack>) => ({
    deletions: [...back.deletions].sort(([left], [right]) => Number(left) - Number(right)),
    torrents: [...back.torrents].sort(([left], [right]) => left.localeCompare(right))
  })
  const many = runs(1500)

  it.prop("nothing is sure when qBittorrent wasn't read", { world: World }, ({ world }) => {
    const back = spaceBack({ ...inputOf(world, []), torrents: undefined })
    expect([back.deletions.size, back.torrents.size]).toEqual([0, 0])
  }, many)

  it.prop(
    "only rows that exist get space, and always some: a deletion planned, a torrent the cleaner takes with its files at a bounded time",
    { world: World },
    ({ world }) => {
      const torrents = torrentsOf(world)
      const back = spaceBack(inputOf(world, torrents))
      for (const [candidateId, bytes] of back.deletions) {
        expect(world.deletions[Number(candidateId)]).toBeDefined()
        expect(bytes).toBeGreaterThan(0)
      }
      for (const [hash, bytes] of back.torrents) {
        const torrent = torrents.find((member) => member.hash === hash)
        expect(Number.isFinite(torrentGoing(torrent!).latest)).toBe(true)
        expect(bytes).toBeGreaterThan(0)
      }
    },
    many
  )

  it.prop(
    "files are counted once: the torrents' space back is never more than the files they hold, each set once",
    { world: World },
    ({ world }) => {
      const torrents = torrentsOf(world)
      const back = spaceBack(inputOf(world, torrents))
      const sets = new Map(torrents.map((torrent) => [`${torrent.size}:${torrent.name.toLowerCase()}`, torrent.size]))
      const held = [...sets.values()].reduce((sum, size) => sum + size, 0)
      const fromSets = [...back.torrents.values()].reduce((sum, bytes) => sum + bytes, 0)
      expect(fromSets).toBeLessThanOrEqual(held)
    },
    many
  )

  it.prop(
    "the order qBittorrent lists its torrents in changes nothing, nor the case of their hashes",
    { world: World },
    ({ world }) => {
      const torrents = torrentsOf(world)
      const expected = plain(spaceBack(inputOf(world, torrents)))
      expect(plain(spaceBack(inputOf(world, [...torrents].reverse())))).toEqual(expected)
      expect(plain(spaceBack(inputOf(world, torrentsOf(world, (hash) => hash.toUpperCase()))))).toEqual(expected)
    },
    many
  )

  it.prop(
    "a deletion Quai can't tie to a title, or whose weight Reclaimerr doesn't say, gives nothing by itself",
    { world: World },
    ({ world }) => {
      const unplaced = { ...world, torrents: world.torrents.map((torrent) => ({ ...torrent, grabbedFor: undefined })) }
      const back = spaceBack(inputOf(unplaced, torrentsOf(unplaced)))
      world.deletions.forEach((deletion, candidateId) => {
        if (deletion.key === undefined || deletion.sizeBytes === undefined) {
          expect(back.deletions.has(String(candidateId))).toBe(false)
        }
      })
    },
    many
  )

  it.prop(
    "without hardlinks a deletion is its own copy: it gives back what it weighs, whatever seeds",
    { world: World },
    ({ world }) => {
      const copies = { ...world, movieHardlinks: false, seriesHardlinks: false }
      const back = spaceBack(inputOf(copies, torrentsOf(copies)))
      world.deletions.forEach((deletion, candidateId) => {
        if (deletion.key === undefined || deletion.sizeBytes === undefined) return
        expect(back.deletions.get(String(candidateId))).toBe(deletion.sizeBytes)
      })
    },
    many
  )

  it.prop(
    "hardlinks Quai couldn't read give nothing for that kind",
    { world: World },
    ({ world }) => {
      const unknown = { ...world, movieHardlinks: undefined, seriesHardlinks: undefined }
      const torrents = torrentsOf(unknown)
      const back = spaceBack(inputOf(unknown, torrents))
      // What is left is sure whatever the hardlinks: a torrent of the unlinked category, alone with its files.
      for (const hash of back.torrents.keys()) {
        const index = torrents.findIndex((torrent) => torrent.hash === hash)
        expect(world.unlinked && world.torrents[index]!.grabbedFor === undefined).toBe(true)
      }
      world.deletions.forEach((deletion, candidateId) => {
        if (back.deletions.has(String(candidateId))) expect(deletion.key).toBeDefined()
      })
    },
    many
  )

  // f9a924c, 9b18a15: space back is no longer blocked by a torrent of another title that weighs the same.
  it.prop(
    "a torrent Quai can't place, named after another title, blocks nothing however much it weighs like the deletion",
    { title: Schema.Literals(["Alien", "Heat"]), size: Schema.Literals([1000, 5000]), count: between(1, 4) },
    ({ title, size, count }) => {
      const back = spaceBack({
        deletions: [{ id: "deletion-7", title, key: LibraryId.movie(1), at: 5, sizeBytes: size }],
        torrents: Array.from({ length: count }, (_, index) => ({
          hash: hashOf(index),
          name: `Solaris.1972.part${index}`,
          size,
          category: undefined,
          cleanup: undefined
        })),
        titles: new Map(),
        releases: [],
        inLibrary: () => true,
        hardlinks: { movie: true, series: true },
        unlinkedCategory: undefined
      })
      expect([...back.deletions]).toEqual([["deletion-7", size]])
    }
  )

  it.prop(
    "a torrent Quai can't place that names every word of the title keeps its hardlinked deletion from freeing anything",
    { title: Schema.Literals(["Alien", "Heat", "Dark Matter"]), size: Schema.Literals([1000, 5000]) },
    ({ title, size }) => {
      const back = spaceBack({
        deletions: [{ id: "deletion-7", title, key: LibraryId.movie(1), at: 5, sizeBytes: 9000 }],
        torrents: [{
          hash: "hash",
          name: `${title.replace(" ", ".")}.1080p.x264`,
          size,
          category: undefined,
          cleanup: undefined
        }],
        titles: new Map(),
        releases: [],
        inLibrary: () => true,
        hardlinks: { movie: true, series: true },
        unlinkedCategory: undefined
      })
      expect(back.deletions.size).toBe(0)
    }
  )

  it.prop(
    "the copy that surely goes last is the latest one, and no other copy can go after it",
    {
      copies: Schema.Array(Schema.Struct({ earliest: between(0, 6), length: between(0, 3), stays: Schema.Boolean }))
    },
    ({ copies }) => {
      const going = copies.map((copy, index) => ({
        row: { deletion: String(index) },
        earliest: copy.stays ? Infinity : copy.earliest,
        latest: copy.stays ? Infinity : copy.earliest + copy.length
      }))
      const last = surelyLast(going)
      if (last === undefined) return
      expect(going.every((copy) => Number.isFinite(copy.latest))).toBe(true)
      for (const copy of going) {
        if (copy !== last) expect(copy.latest <= last.earliest).toBe(true)
      }
    }
  )
})

// f21a48f: a deletion Reclaimerr carried out keeps the space back Upcoming showed.
describe("the space back Upcoming showed", () => {
  const Shown = Schema.Array(Schema.Array(Schema.Struct({ candidateId: between(1, 8), bytes: between(-2, 9) })))

  it.effect.prop(
    "is the last one it was sure of for each deletion: one that gives nothing forgets nothing",
    { shown: Shown },
    ({ shown }) =>
      Effect.gen(function*() {
        const remembered = yield* ShownSpaceBack
        const expected = new Map<string, number>()
        for (const deletions of shown) {
          const byCandidate = new Map(deletions.map((deletion) => [String(deletion.candidateId), deletion.bytes]))
          yield* remembered.remember(byCandidate)
          for (const [candidateId, bytes] of byCandidate) if (bytes > 0) expected.set(candidateId, bytes)
        }
        for (let candidateId = 0; candidateId <= 9; candidateId++) {
          expect(yield* remembered.of(String(candidateId))).toBe(expected.get(String(candidateId)))
        }
      }).pipe(Effect.provide(ShownSpaceBack.layer.pipe(Layer.provide(HomeDocuments.memory))))
  )

  it.effect("remembers the last 1000 deletions, the oldest let go first", () =>
    Effect.gen(function*() {
      const remembered = yield* ShownSpaceBack
      yield* remembered.remember(new Map(Array.from({ length: 1200 }, (_, index) => [String(index), index + 1])))
      yield* remembered.remember(new Map([["0", 5]]))
      expect(yield* remembered.of("0")).toBe(5)
      expect(yield* remembered.of("200")).toBeUndefined()
      expect(yield* remembered.of("201")).toBe(202)
      expect(yield* remembered.of("1199")).toBe(1200)
    }).pipe(Effect.provide(ShownSpaceBack.layer.pipe(Layer.provide(HomeDocuments.memory)))))
})
