import Foundation
import Testing
@testable import Quai

/// The Library's search, orders, filters and A to Z index, worked out on the iPhone.
struct LibraryQueryTests {
    private func items(_ json: String) throws -> [LibraryItem] {
        try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
    }

    /// As Quai Home lists them: newest first.
    private func library() throws -> [LibraryItem] {
        try items(#"""
        [
          {"id":"movie:3","kind":"movie","title":"Été 85","year":2020,"status":"available","addedAt":300,"sizeBytes":4000000000},
          {"id":"series:2","kind":"series","title":"The Bear","year":2022,"status":"available","addedAt":200,"sizeBytes":9000000000,"episodes":{"have":6,"total":8}},
          {"id":"movie:1","kind":"movie","title":"28 Jours plus tard","year":2002,"status":"wanted","addedAt":100,"sizeBytes":0},
          {"id":"movie:4","kind":"movie","title":"Amélie","status":"available","addedAt":100,"sizeBytes":9000000000}
        ]
        """#)
    }

    @Test func aCardSaysItsYearAndLengthOnOneLineAndNothingWithoutEither() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"Dune","year":2024,"runtimeMinutes":167,"status":"available","sizeBytes":1},
          {"id":"movie:2","kind":"movie","title":"Nero","year":2027,"status":"notAvailable","sizeBytes":0},
          {"id":"movie:3","kind":"movie","title":"Runner","runtimeMinutes":45,"status":"wanted","sizeBytes":0},
          {"id":"movie:4","kind":"movie","title":"Unknown","status":"wanted","sizeBytes":0}
        ]
        """#)
        #expect(titles.map(\.cardFacts) == ["2024 · 2h 47m", "2027", "45m", nil])
    }

    @Test func aToZUntilTheIPhoneChoosesSoTheIndexShows() {
        #expect(LibrarySort.standard == .title)
    }

    @Test func sortsNewestByTitleByYearOrBySize() throws {
        let titles = try library()
        #expect(LibrarySort.recent.sorted(titles).map(\.id) == ["movie:3", "series:2", "movie:1", "movie:4"])
        // "The Bear" sorts as "Bear"; a digit before the letters; "Été" with the Es.
        #expect(LibrarySort.title.sorted(titles).map(\.id) == ["movie:1", "movie:4", "series:2", "movie:3"])
        // Without a year: last.
        #expect(LibrarySort.year.sorted(titles).map(\.id) == ["series:2", "movie:3", "movie:1", "movie:4"])
        // A tie keeps Quai Home's order, the newest first.
        #expect(LibrarySort.size.sorted(titles).map(\.id) == ["series:2", "movie:4", "movie:3", "movie:1"])
    }

    @Test func sortsTheBestRatedFirstAndThoseNobodyRatedLast() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"wanted","sizeBytes":0},
          {"id":"series:2","kind":"series","title":"B","status":"available","sizeBytes":1,"rating":7.9},
          {"id":"movie:3","kind":"movie","title":"C","status":"available","sizeBytes":1,"rating":8.7},
          {"id":"movie:4","kind":"movie","title":"D","status":"available","sizeBytes":1,"rating":7.9},
          {"id":"movie:5","kind":"movie","title":"E","status":"notAvailable","sizeBytes":0}
        ]
        """#)
        // Ties, and the titles without a rating, keep Quai Home's order.
        #expect(LibrarySort.rating.sorted(titles).map(\.id) == ["movie:3", "series:2", "movie:4", "movie:1", "movie:5"])
    }

    @Test func searchesTheTitleAnyCaseOrAccentAndTheYear() throws {
        let titles = try library()
        #expect(titles.filter { $0.matches("ete") }.map(\.id) == ["movie:3"])
        #expect(titles.filter { $0.matches("BEAR") }.map(\.id) == ["series:2"])
        #expect(titles.filter { $0.matches("2002") }.map(\.id) == ["movie:1"])
        #expect(titles.filter { $0.matches("  ") }.count == 4)
        #expect(titles.filter { $0.matches("dune") }.isEmpty)
    }

    @Test func filtersWhatIsOnDiskDownloadingOrWanted() throws {
        let titles = try library()
        #expect(titles.filter(LibraryFilter.onDisk.includes).map(\.id) == ["movie:3", "series:2", "movie:4"])
        #expect(titles.filter(LibraryFilter.wanted.includes).map(\.id) == ["movie:1"])
        #expect(titles.filter(LibraryFilter.downloading.includes).isEmpty)
        #expect(titles.filter(LibraryFilter.all.includes).count == 4)
    }

    @Test func notOutYetKeepsOnlyWhatRadarrAndSonarrWaitFor() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"wanted","sizeBytes":0},
          {"id":"movie:2","kind":"movie","title":"B","status":"notAvailable","releaseDay":"2027-01-12","sizeBytes":0},
          {"id":"series:3","kind":"series","title":"C","status":"notAvailable","sizeBytes":0,"episodes":{"have":0,"total":0}},
          {"id":"movie:4","kind":"movie","title":"D","status":"notMonitored","sizeBytes":0}
        ]
        """#)
        #expect(titles.filter(LibraryFilter.notOutYet.includes).map(\.id) == ["movie:2", "series:3"])
        #expect(titles.filter(LibraryFilter.wanted.includes).map(\.id) == ["movie:1"])
    }

    @Test func indexesTheLettersTitlesStartWith() throws {
        let titles = try library()
        #expect(titles.map(\.indexLetter) == ["E", "B", "#", "A"])
        #expect(LibraryIndex.letters(of: titles) == ["#", "A", "B", "E"])
        let sorted = LibrarySort.title.sorted(titles)
        #expect(LibraryIndex.firstTitle(for: "B", in: sorted) == "series:2")
        #expect(LibraryIndex.firstTitle(for: "Z", in: sorted) == nil)
        #expect(LibraryIndex.letters(of: []).isEmpty)
    }

    @Test @MainActor func eachKindCountsTheTitlesItWouldShow() throws {
        let titles = try library()
        let shown = LibraryShown()
        #expect(shown.counts(of: titles, filter: .all, search: "") == [.all: 4, .movies: 3, .series: 1])
        let onDisk = shown.counts(of: titles, filter: .onDisk, search: "")
        for kind in KindFilter.allCases {
            let query = LibraryShown.Query(items: titles, scope: kind, filter: .onDisk, sort: .title, search: "")
            #expect(onDisk[kind] == shown.titles(query).count)
        }
        #expect(shown.counts(of: titles, filter: .onDisk, search: "ame") == [.all: 1, .movies: 1, .series: 0])
    }

    @Test @MainActor func noKindHasACountUntilTheLibraryIsRead() {
        let shown = LibraryShown()
        #expect(shown.counts(of: nil, filter: .all, search: "").isEmpty)
        // Read, and empty: that is a 0.
        #expect(shown.counts(of: [], filter: .all, search: "") == [.all: 0, .movies: 0, .series: 0])
    }

    @Test func aKindSaysItsCountOnceKnown() {
        #expect(KindFilter.movies.segment(count: 12) == "Movies (12)")
        #expect(KindFilter.series.segment(count: 0) == "Series (0)")
        #expect(KindFilter.all.segment(count: nil) == "All")
    }

    @Test @MainActor func theShownTitlesFollowEachChange() throws {
        let titles = try library()
        let shown = LibraryShown()
        var query = LibraryShown.Query(items: titles, scope: .all, filter: .all, sort: .title, search: "")
        #expect(shown.titles(query).map(\.id) == ["movie:1", "movie:4", "series:2", "movie:3"])
        // Asked again, the same answer.
        #expect(shown.titles(query).map(\.id) == ["movie:1", "movie:4", "series:2", "movie:3"])
        #expect(shown.letters(of: shown.titles(query)) == ["#", "A", "B", "E"])
        query.scope = .movies
        #expect(shown.titles(query).map(\.id) == ["movie:1", "movie:4", "movie:3"])
        #expect(shown.letters(of: shown.titles(query)) == ["#", "A", "E"])
        query.filter = .onDisk
        #expect(shown.titles(query).map(\.id) == ["movie:4", "movie:3"])
        query.sort = .size
        #expect(shown.titles(query).map(\.id) == ["movie:4", "movie:3"])
        query.search = "ame"
        #expect(shown.titles(query).map(\.id) == ["movie:4"])
        // A library read again, with a title gone.
        query.items = titles.filter { $0.id != "movie:4" }
        #expect(shown.titles(query).isEmpty)
        #expect(shown.inScope(query.items, .series).map(\.id) == ["series:2"])
        query.items = []
        query.search = ""
        #expect(shown.titles(query).isEmpty)
        #expect(shown.letters(of: []).isEmpty)
    }

    @Test func aTitleThatIsOnlyAnArticleKeepsIt() throws {
        let one = try items(#"[{"id":"movie:9","kind":"movie","title":"The","status":"available","sizeBytes":1}]"#)
        #expect(one[0].sortTitle == "The")
    }

    @Test func saysTheRuntimeInHoursAndMinutes() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":1,"runtimeMinutes":96},
          {"id":"movie:2","kind":"movie","title":"B","status":"available","sizeBytes":1,"runtimeMinutes":45},
          {"id":"movie:3","kind":"movie","title":"C","status":"available","sizeBytes":1,"runtimeMinutes":0},
          {"id":"movie:4","kind":"movie","title":"D","status":"available","sizeBytes":1}
        ]
        """#)
        #expect(titles.map(\.runtimeLabel) == ["1h 36m", "45m", nil, nil])
    }

    @Test func theCardSaysWhereATitleStands() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":1},
          {"id":"series:2","kind":"series","title":"B","status":"available","sizeBytes":1,"episodes":{"have":8,"total":10}},
          {"id":"series:3","kind":"series","title":"C","status":"available","sizeBytes":1,"episodes":{"have":8,"total":8}},
          {"id":"movie:4","kind":"movie","title":"D","status":"downloading","progress":0.42,"sizeBytes":0},
          {"id":"movie:5","kind":"movie","title":"E","status":"wanted","sizeBytes":0},
          {"id":"movie:6","kind":"movie","title":"F","status":"notAvailable","sizeBytes":0},
          {"id":"movie:7","kind":"movie","title":"G","status":"notMonitored","sizeBytes":0}
        ]
        """#)
        #expect(titles.map(\.statusPill.text) == [
            "Complete", "8 of 10", "Complete", Format.percent(0.42), "Wanted", "Not out yet", "Not monitored",
        ])
    }

    @Test func aPosterSaysTheFactsChosenThatItsTitleHas() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":18734029312,"quality":"Bluray-1080p","rating":8.1},
          {"id":"series:2","kind":"series","title":"B","status":"wanted","sizeBytes":9663676416,"rating":8,"episodes":{"have":8,"total":10}},
          {"id":"movie:3","kind":"movie","title":"C","status":"notAvailable","sizeBytes":0},
          {"id":"series:4","kind":"series","title":"D","status":"notAvailable","sizeBytes":0,"episodes":{"have":0,"total":0}}
        ]
        """#)
        let all = PosterFacts(Set(PosterFact.allCases))
        func said(_ facts: PosterFacts) -> [[String]] {
            titles.map { item in facts.of(item).compactMap { $0.text(of: item) } }
        }
        #expect(said(all) == [
            ["★ 8.1", Format.bytes(18_734_029_312), "1080p"], ["★ 8.0", Format.bytes(9_663_676_416), "8 of 10"], [], [],
        ])
        #expect(said(PosterFacts([.size])) == [[Format.bytes(18_734_029_312)], [Format.bytes(9_663_676_416)], [], []])
        #expect(said(PosterFacts()) == [[], [], [], []])
        #expect(all.of(titles[1]).compactMap { $0.spoken(of: titles[1]) } == [
            "Rated 8.0", "\(Format.bytes(9_663_676_416)) on disk", "8 of 10 episodes",
        ])
    }

    @Test func aSeriesSaysItsEpisodesAndTheirSizeOnOneLine() throws {
        let titles = try items(#"""
        [
          {"id":"series:1","kind":"series","title":"A","status":"wanted","sizeBytes":9663676416,"episodes":{"have":8,"total":10}},
          {"id":"series:2","kind":"series","title":"B","status":"wanted","sizeBytes":0,"episodes":{"have":0,"total":10}},
          {"id":"series:3","kind":"series","title":"C","status":"notAvailable","sizeBytes":0,"episodes":{"have":0,"total":0}},
          {"id":"movie:4","kind":"movie","title":"D","status":"available","sizeBytes":18734029312}
        ]
        """#)
        #expect(titles.map(\.episodesLine) == ["8 of 10 · \(Format.bytes(9_663_676_416))", "None of 10 on disk", nil, nil])
    }

    @Test func thePosterFactsChosenAreKeptByName() {
        #expect(PosterFacts(rawValue: "").chosen.isEmpty)
        var facts = PosterFacts()
        facts[.episodes] = true
        facts[.rating] = true
        #expect(facts.rawValue == "rating,episodes")
        #expect(PosterFacts(rawValue: facts.rawValue) == facts)
        facts[.rating] = false
        #expect(facts.rawValue == "episodes")
        // One a later version knew.
        #expect(PosterFacts(rawValue: "size,watched").chosen == [.size])
    }

    @Test func theLayoutChosenIsKeptByName() {
        // What an iPhone kept before the small posters still reads.
        #expect(LibraryLayout(rawValue: "posters") == .posters)
        #expect(LibraryLayout(rawValue: "list") == .list)
        #expect(LibraryLayout.smallPosters.rawValue == "smallPosters")
        #expect(LibraryLayout(rawValue: "unknown") == nil)
        #expect(LibraryLayout.allCases.map(\.label) == ["Posters", "Small posters", "List"])
        #expect(LibraryLayout.allCases.filter(\.showsPosterFacts) == [.posters, .smallPosters])
    }

    @Test func aSmallPosterSaysToVoiceOverWhatIsNotWrittenUnderIt() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","year":2024,"status":"available","sizeBytes":1,"rating":8.1},
          {"id":"movie:2","kind":"movie","title":"B","year":2024,"status":"downloading","sizeBytes":0,"progress":0.42},
          {"id":"movie:3","kind":"movie","title":"C","year":2024,"status":"downloading","sizeBytes":0},
          {"id":"series:4","kind":"series","title":"D","status":"wanted","sizeBytes":1,"episodes":{"have":8,"total":10}},
          {"id":"series:5","kind":"series","title":"E","year":2026,"status":"notAvailable","sizeBytes":0},
          {"id":"movie:6","kind":"movie","title":"F","year":2024,"status":"notMonitored","sizeBytes":0}
        ]
        """#)
        #expect(titles.map { $0.spokenPoster(facts: PosterFacts([.rating, .episodes])) } == [
            "A, Movie · 2024, On disk, Rated 8.1",
            "B, Movie · 2024, Downloading, \(Format.percent(0.42))",
            "C, Movie · 2024, Downloading",
            "D, Series, Wanted, 8 of 10 episodes",
            "E, Series · 2026, Not out yet",
            "F, Movie · 2024, Not monitored",
        ])
        #expect(titles[0].spokenPoster(facts: PosterFacts()) == "A, Movie · 2024, On disk")
    }

    @Test func aPosterShortensAQualityToItsResolution() throws {
        func short(_ quality: String) throws -> String? {
            try items(#"[{"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":1,"quality":"\#(quality)"}]"#)[0].shortQuality
        }
        #expect(try short("WEBRip-2160p") == "2160p")
        #expect(try short("SDTV") == "SDTV")
        #expect(try short("BR-DISK") == "BR-DISK")
    }

    @Test func namesLanguagesAsPeopleReadThem() {
        let english = Locale(identifier: "en_GB")
        #expect(Languages.names(["fr", "en"], locale: english) == "French, English")
        #expect(Languages.names(["fr"], locale: Locale(identifier: "fr_FR")) == "Français")
        // A code no locale names stays a code.
        #expect(Languages.names(["qqq"], locale: english) == "QQQ")
        #expect(Languages.names([], locale: english) == nil)
    }

    @Test func aTitlePageSaysItsSeasonsAndEpisodes() throws {
        let detail = try JSONDecoder().decode(TitleDetail.self, from: Data(#"""
        {"id":"series:3","searchable":true,"next":{"season":2,"episode":3,"title":"Who Is Alive?","airsAt":1801382400},
         "seasons":[
          {"id":"series:3:s2","number":2,"monitored":true,"have":1,"total":3,"sizeBytes":1900000000,
           "missing":[{"season":2,"episode":2,"title":"Goodbye, Mrs. Selvig","airsAt":1737705600}],
           "qualities":["WEBRip-1080p"],"audioLanguages":["en"],"subtitleLanguages":["fr"]},
          {"id":"series:3:s0","number":0,"monitored":false,"have":0,"total":1,"sizeBytes":0,
           "missing":[],"qualities":[],"audioLanguages":[],"subtitleLanguages":[]},
          {"id":"series:3:s4","number":4,"monitored":true,"have":0,"total":0,"sizeBytes":0,
           "missing":[],"qualities":[],"audioLanguages":[],"subtitleLanguages":[]}
         ]}
        """#.utf8))
        let seasons = try #require(detail.seasons)
        #expect(seasons.map(\.name) == ["Season 2", "Specials", "Season 4"])
        // Nothing on disk of a season Sonarr doesn't monitor: its words, not a count.
        #expect(seasons.map(\.summary) == ["1 of 3 · \(Format.bytes(1_900_000_000))", "Not monitored", "No episodes"])
        let next = try #require(detail.next)
        #expect(next.code == "S02E03")
        #expect(next.name == "S02E03 · Who Is Alive?")
        #expect(next.day(locale: Locale(identifier: "en_GB")) == "31 Jan 2027")
        #expect(seasons[0].missing.map(\.name) == ["S02E02 · Goodbye, Mrs. Selvig"])
        // From a Quai Home that doesn't send every episode: its missing ones, as before.
        #expect(seasons[0].listed.map(\.name) == ["S02E02 · Goodbye, Mrs. Selvig"])
        #expect(seasons[0].listed.map { $0.status(now: Date(timeIntervalSince1970: 1_800_000_000)) } == [.missing])
    }

    @Test func anUnfoldedSeasonListsEveryEpisodeAndWhereItStands() throws {
        // Added for its next seasons: what aired left as it is, not monitored.
        let season = try JSONDecoder().decode(SeasonDetail.self, from: Data(#"""
        {"id":"series:9:s3","number":3,"monitored":true,"have":1,"total":5,"sizeBytes":0,"missing":[],
         "episodes":[
          {"season":3,"episode":1,"title":"Same Spa, Different Day","airsAt":1739664000,"onDisk":true,"monitored":true},
          {"season":3,"episode":2,"title":"Special Treatments","airsAt":1740268800,"onDisk":false,"monitored":false},
          {"season":3,"episode":3,"airsAt":1740902400,"onDisk":false,"monitored":true},
          {"season":3,"episode":4,"airsAt":1801382400,"onDisk":false,"monitored":true},
          {"season":3,"episode":5,"onDisk":false,"monitored":true}
         ],
         "qualities":[],"audioLanguages":[],"subtitleLanguages":[]}
        """#.utf8))
        let now = Date(timeIntervalSince1970: 1_765_000_000)
        #expect(season.listed.map(\.name) == ["S03E01 · Same Spa, Different Day", "S03E02 · Special Treatments", "S03E03", "S03E04", "S03E05"])
        #expect(season.listed.map { $0.status(now: now) } == [.onDisk, .notMonitored, .missing, .toAir, .toAir])
        let english = Locale(identifier: "en_GB")
        #expect(season.listed.map { $0.label(now: now, locale: english) } == ["On disk", "Not monitored", "Missing · 2 Mar 2025", "31 Jan 2027", "TBA"])
    }
}
