import { describe, expect, it } from "@effect/vitest"
import { inLanguage } from "@quai/api"
import {
  monitorSeasons,
  seriesNotMonitored,
  unmonitoredCandidate,
  unmonitoredSeasons
} from "@quai/domain/fixes/series.ts"
import { type SonarrEpisode, SonarrEpisodes, SonarrSeries } from "@quai/domain/integrations/sonarr.ts"
import { Result, Schema } from "effect"

const now = Date.parse("2026-11-19T12:00:00Z")

const show = (overrides: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(SonarrSeries)([{
    id: 9,
    title: "Amazing Stories",
    year: 2020,
    tvdbId: 9900,
    added: "2026-11-02T09:00:00Z",
    monitored: false,
    seasons: [
      { seasonNumber: 0, monitored: false, statistics: { episodeFileCount: 0, totalEpisodeCount: 1 } },
      { seasonNumber: 1, monitored: false, statistics: { episodeFileCount: 0, totalEpisodeCount: 3 } },
      { seasonNumber: 2, monitored: false, statistics: { episodeFileCount: 1, totalEpisodeCount: 2 } }
    ],
    ...overrides
  }])[0]!

const episode = (
  id: number,
  seasonNumber: number,
  airDateUtc: string | undefined,
  hasFile = false
): SonarrEpisode =>
  Schema.decodeUnknownSync(SonarrEpisodes)([{
    id,
    seasonNumber,
    episodeNumber: id % 100,
    hasFile,
    ...(airDateUtc === undefined ? {} : { airDateUtc })
  }])[0]!

const episodes = [
  // A special: never counted.
  episode(1, 0, "2020-03-01T08:00:00Z"),
  episode(101, 1, "2020-03-06T08:00:00Z"),
  episode(102, 1, "2020-03-13T08:00:00Z"),
  // In the queue.
  episode(103, 1, "2020-03-20T08:00:00Z"),
  episode(201, 2, "2026-11-12T08:00:00Z", true),
  // Not aired yet, or with no date: not missing.
  episode(202, 2, "2026-11-26T08:00:00Z"),
  episode(203, 2, undefined)
]

describe("series Not monitored", () => {
  it("a candidate: the series not monitored, a season with fewer files than episodes", () => {
    expect(unmonitoredCandidate(show())).toBe(true)
    // A season monitored doesn't matter: the series itself isn't.
    expect(unmonitoredCandidate(show({
      seasons: show().seasons!.map((season) => season.seasonNumber === 1 ? { ...season, monitored: true } : season)
    }))).toBe(true)
  })

  it("not a candidate: a series monitored with no season monitored is followed (Neagley)", () => {
    // Season 1 watched and let go, "Future Episodes": waiting for the next season.
    expect(unmonitoredCandidate(show({ monitored: true }))).toBe(false)
  })

  it("not a candidate: every file there, only specials missing, or no season", () => {
    const seasons = show().seasons!
    expect(unmonitoredCandidate(show({
      seasons: seasons.map((season) => ({
        ...season,
        statistics: { episodeFileCount: season.seasonNumber === 0 ? 0 : 3, totalEpisodeCount: 3 }
      }))
    }))).toBe(false)
    expect(unmonitoredCandidate(show({ seasons: [] }))).toBe(false)
    expect(unmonitoredCandidate(show({ seasons: undefined }))).toBe(false)
  })

  it("counts each season's aired episodes without a file, not queued, specials aside", () => {
    expect(unmonitoredSeasons(episodes, new Set([103]), now)).toEqual([{ seasonNumber: 1, missingEpisodes: 2 }])
    expect(unmonitoredSeasons(episodes, new Set(), now)).toEqual([{ seasonNumber: 1, missingEpisodes: 3 }])
    expect(unmonitoredSeasons([], new Set(), now)).toEqual([])
  })

  it("one fix per series, with its seasons to choose from", () => {
    const [found] = seriesNotMonitored([show()], new Map([[9, episodes]]), [], now)
    expect(found!.fix).toEqual({
      id: "unmonitored-series-9",
      kind: "notMonitored",
      service: "sonarr",
      title: "Amazing Stories",
      year: 2020,
      reason: "Not monitored: Sonarr won't download its 3 missing episodes",
      since: Date.parse("2026-11-02T09:00:00Z") / 1000,
      actions: ["monitor", "delete", "letGo"],
      seasons: [{ seasonNumber: 1, missingEpisodes: 3 }]
    })
    expect(found!.target).toEqual({ kind: "series", _tag: "NotMonitored", seriesId: 9, seasons: [1] })
  })

  it("one episode missing reads in the singular; none missing is no fix", () => {
    const [one] = seriesNotMonitored([show()], new Map([[9, [episodes[1]!]]]), [], now)
    expect(one!.fix.reason).toEqual("Not monitored: Sonarr won't download its 1 missing episode")
    expect(inLanguage(one!.fix.reason, "fr")).toBe(
      "Non surveillée\u00a0: Sonarr ne téléchargera pas son épisode manquant"
    )
    const [three] = seriesNotMonitored([show()], new Map([[9, episodes]]), [], now)
    expect(inLanguage(three!.fix.reason, "fr")).toBe(
      "Non surveillée\u00a0: Sonarr ne téléchargera pas ses 3 épisodes manquants"
    )
    expect(seriesNotMonitored([show()], new Map([[9, [episodes[5]!]]]), [], now)).toEqual([])
    expect(seriesNotMonitored([show()], new Map(), [], now)).toEqual([])
  })

  it("monitor: the series and the seasons chosen, then a search per season", () => {
    const calls = monitorSeasons({ seriesId: 9, seasons: [1, 3, 4] }, [4, 1, 4])
    expect(Result.isSuccess(calls) && calls.success).toEqual([
      {
        service: "sonarr",
        method: "POST",
        path: "/api/v3/seasonpass",
        body: {
          series: [{
            id: 9,
            monitored: true,
            seasons: [{ seasonNumber: 1, monitored: true }, { seasonNumber: 4, monitored: true }]
          }]
        }
      },
      {
        service: "sonarr",
        method: "POST",
        path: "/api/v3/command",
        body: { name: "SeasonSearch", seriesId: 9, seasonNumber: 1 }
      },
      {
        service: "sonarr",
        method: "POST",
        path: "/api/v3/command",
        body: { name: "SeasonSearch", seriesId: 9, seasonNumber: 4 }
      }
    ])
  })

  it("monitor: no season chosen, or one with nothing missing, is refused", () => {
    const none = monitorSeasons({ seriesId: 9, seasons: [1] }, [])
    expect(Result.isFailure(none) && none.failure.message).toEqual("Choose the seasons to monitor")
    const other = monitorSeasons({ seriesId: 9, seasons: [1] }, [1, 2])
    expect(Result.isFailure(other) && other.failure.message).toEqual("Season 2 has no aired episode missing")
    expect(Result.isFailure(none) && inLanguage(none.failure.message, "fr")).toBe("Choisissez les saisons à surveiller")
    expect(Result.isFailure(other) && inLanguage(other.failure.message, "fr")).toBe(
      "Aucun épisode diffusé ne manque à la saison 2"
    )
  })
})
