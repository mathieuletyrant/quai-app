import Foundation
import SwiftUI
import Testing
@testable import Quai

/// Spotted's orders, filters and search, worked out on the iPhone, and a Share's page in its words.
struct SpottedQueryTests {
    private typealias Spotted = Components.Schemas.Spotted

    /// As Quai Home lists it: the latest Share first.
    private func spotted() throws -> Spotted {
        try JSONDecoder().decode(Spotted.self, from: Data(#"""
        {
          "items": [
            {"title":{"kind":"movie","tmdbId":1,"title":"The Runner","year":2020,"state":"requestable","rating":6.5,"genres":["Drama","Thriller"]},"shareId":"s4","source":"instagram.com","spottedAt":400,"confidence":0.92},
            {"title":{"kind":"series","tmdbId":2,"title":"Été 85","year":2024,"state":"available","rating":8.1,"genres":["Drama"]},"shareId":"s3","source":"tiktok.com","spottedAt":300},
            {"title":{"kind":"movie","tmdbId":3,"title":"Arrival","state":"available","genres":["Science Fiction"]},"shareId":"s2","source":"instagram.com","spottedAt":200},
            {"title":{"kind":"movie","tmdbId":4,"title":"Nero","year":2016,"state":"requestable","rating":8.1},"shareId":"s1","source":"youtube.com","spottedAt":100}
          ],
          "shares": [
            {"id":"s6","source":"instagram.com","sharedAt":600,"identification":"processing"},
            {"id":"s5","source":"vimeo.com","sharedAt":500,"identification":"noMatch"}
          ],
          "status": "ok",
          "unavailable": []
        }
        """#.utf8))
    }

    private func share(_ fields: String) throws -> Components.Schemas.Share {
        try JSONDecoder().decode(
            Components.Schemas.Share.self,
            from: Data(#"{"id":"s1","source":"instagram.com","sharedAt":1000,"candidates":[],\#(fields)}"#.utf8)
        )
    }

    private func titles(_ query: SpottedQuery) throws -> [String] {
        try query.titles(of: spotted().items).map(\.title.title)
    }

    @Test func theHomeTileShowsTheFourTitlesSpottedLastAndASmallOneTheLast() throws {
        let items = try spotted().items
        // Whatever order they come in: the latest spotted first.
        let large = SpottedTile.latest(of: Array(items.reversed()), small: false)
        #expect(large.map(\.title.title) == ["The Runner", "Été 85", "Arrival", "Nero"])
        #expect(SpottedTile.latest(of: items, small: true).map(\.title.title) == ["The Runner"])
        // Fewer than four, or none: as many as there are.
        #expect(SpottedTile.latest(of: Array(items.prefix(2)), small: false).count == 2)
        #expect(SpottedTile.latest(of: [], small: false).isEmpty)
        // As Latest, one more: the last one in full, then the four before it.
        #expect(SpottedTile.latest(of: items, small: false, shownAs: .latest).count == min(items.count, 5))
        #expect(SpottedTile.latest(of: items, small: false, shownAs: .latest).first?.title.title == "The Runner")
        // Extra large, two rows of posters: up to eight.
        #expect(SpottedTile.latest(of: items, small: false, rows: 2).count == min(items.count, 8))
        #expect(SpottedTile.latest(of: items, small: true, rows: 2).count == 1)
    }

    @Test func recentlySpottedUntilTheIPhoneChooses() throws {
        #expect(SpottedQuery().sort == .recent)
        #expect(try titles(SpottedQuery()) == ["The Runner", "Été 85", "Arrival", "Nero"])
    }

    @Test func sortsByTitleWithoutItsArticleAndWhateverItsAccents() throws {
        #expect(try titles(SpottedQuery(sort: .title)) == ["Arrival", "Été 85", "Nero", "The Runner"])
    }

    @Test func sortsTheBestRatedFirstTiesInTheListsOrderUnratedLast() throws {
        #expect(try titles(SpottedQuery(sort: .rating)) == ["Été 85", "Nero", "The Runner", "Arrival"])
    }

    @Test func sortsTheLatestYearFirstATitleWithoutOneLast() throws {
        #expect(try titles(SpottedQuery(sort: .year)) == ["Été 85", "The Runner", "Nero", "Arrival"])
    }

    @Test func keepsAKindsTitles() throws {
        #expect(try titles(SpottedQuery(kind: .movies)) == ["The Runner", "Arrival", "Nero"])
        #expect(try titles(SpottedQuery(kind: .series)) == ["Été 85"])
    }

    @Test func showsTheTitlesInLibraryOrThoseThatAreNot() throws {
        #expect(try titles(SpottedQuery(show: .inLibrary)) == ["Été 85", "Arrival"])
        #expect(try titles(SpottedQuery(show: .notInLibrary)) == ["The Runner", "Nero"])
        #expect(try titles(SpottedQuery(show: .everything)).count == 4)
    }

    @Test func keepsAGenresOrASourcesTitles() throws {
        #expect(try titles(SpottedQuery(genre: "Drama")) == ["The Runner", "Été 85"])
        #expect(try titles(SpottedQuery(source: "instagram.com")) == ["The Runner", "Arrival"])
        #expect(try titles(SpottedQuery(genre: "Drama", source: "instagram.com")) == ["The Runner"])
    }

    @Test func listsTheGenresAndTheSourcesOfTheKindsTitlesByNameWithTheirCount() throws {
        let items = try spotted().items
        #expect(SpottedQuery().genres(of: items).map(\.label) == ["Drama · 2", "Science Fiction · 1", "Thriller · 1"])
        #expect(SpottedQuery().sources(of: items).map(\.label) == ["instagram.com · 2", "tiktok.com · 1", "youtube.com · 1"])
        #expect(SpottedQuery(kind: .series).genres(of: items).map(\.label) == ["Drama · 1"])
        #expect(SpottedQuery(kind: .series).sources(of: items).map(\.label) == ["tiktok.com · 1"])
        #expect(SpottedQuery().genres(of: []).isEmpty)
    }

    @Test func aFilterWhoseValueLeftTheListKeepsNothingOut() throws {
        let items = try spotted().items
        let gone = SpottedQuery(genre: "Western", source: "vimeo.com")
        #expect(gone.activeGenre(in: items) == nil)
        #expect(gone.activeSource(in: items) == nil)
        #expect(gone.titles(of: items).count == 4)
        // Another kind: a genre none of its titles has is let go, and back with the kind.
        let thriller = SpottedQuery(kind: .series, genre: "Thriller")
        #expect(thriller.activeGenre(in: items) == nil)
        #expect(thriller.titles(of: items).map(\.title.title) == ["Été 85"])
        #expect(SpottedQuery(genre: "Thriller").activeGenre(in: items) == "Thriller")
    }

    @Test func theSearchFindsATitleWhateverItsCaseOrAccents() throws {
        #expect(try titles(SpottedQuery(search: "ete")) == ["Été 85"])
        #expect(try titles(SpottedQuery(search: "  RUN ")) == ["The Runner"])
        #expect(try titles(SpottedQuery(search: "zzz")).isEmpty)
        #expect(try titles(SpottedQuery(search: "  ")).count == 4)
    }

    /// The list with one more Share nothing was spotted in, older than two of its titles.
    private func spottedWithAnOldShare() throws -> Spotted {
        var list = try spotted()
        list.shares.append(.init(id: "s0", source: "instagram.com", sharedAt: 250, identification: .failed))
        return list
    }

    @Test func aShareBeingIdentifiedComesFirstAndOneNothingWasSpottedInSitsAtItsDate() throws {
        let cells = try SpottedQuery().cells(of: spottedWithAnOldShare())
        #expect(cells.map(\.id) == ["share:s6", "share:s5", "movie:1", "series:2", "share:s0", "movie:3", "movie:4"])
    }

    @Test func inAnotherOrderTheSharesNothingWasSpottedInComeAfterTheTitles() throws {
        let cells = try SpottedQuery(sort: .title).cells(of: spottedWithAnOldShare())
        #expect(cells.map(\.id) == ["share:s6", "movie:3", "series:2", "movie:4", "movie:1", "share:s5", "share:s0"])
    }

    @Test func aShareAndATitleOfTheSameSecondKeepTheTitleFirst() throws {
        var list = try spotted()
        list.shares = [.init(id: "s7", source: "instagram.com", sharedAt: 400, identification: .noMatch)]
        #expect(SpottedQuery().cells(of: list).map(\.id).prefix(2) == ["movie:1", "share:s7"])
    }

    @Test func aShareWithoutATitlePassesNoFilterOnWhatATitleHasButItsSource() throws {
        let list = try spotted()
        #expect(SpottedQuery(kind: .movies).shares(of: list).isEmpty)
        #expect(SpottedQuery(show: .inLibrary).shares(of: list).isEmpty)
        #expect(SpottedQuery(genre: "Drama").shares(of: list).isEmpty)
        #expect(SpottedQuery(search: "run").shares(of: list).isEmpty)
        #expect(SpottedQuery(source: "instagram.com").shares(of: list).map(\.id) == ["s6"])
        #expect(SpottedQuery(source: "youtube.com").shares(of: list).isEmpty)
        // A source no title comes from filters nothing.
        #expect(SpottedQuery(source: "vimeo.com").shares(of: list).map(\.id) == ["s6", "s5"])
    }

    @Test func anEmptyListHasNoCells() {
        let empty = Spotted(items: [], shares: [], status: .ok, unavailable: [])
        #expect(SpottedQuery().cells(of: empty).isEmpty)
        #expect(!empty.isIdentifying)
        #expect(empty.counted == "0 titles")
    }

    @Test func aShareSaysIdentifyingThenNothingSpotted() throws {
        let list = try spotted()
        #expect(list.shares.map(\.words) == ["Identifying", "Nothing spotted"])
        #expect(list.isIdentifying)
        #expect(list.counted == "4 titles")
        let states: [IdentificationState] = [.queued, .processing, .ready, .noMatch, .failed]
        #expect(states.map(\.isIdentifying) == [true, true, false, false, false])
    }

    @Test func voiceOverSaysATitleAndWhetherItIsInLibrary() throws {
        let items = try spotted().items
        #expect(items[0].spoken == "The Runner, Not in library")
        #expect(items[1].spoken == "Été 85, In library")
    }

    @Test func spotarrSilentSaysSinceWhenWhenItKnows() {
        var list = Spotted(items: [], shares: [], status: .unavailable, unavailable: [])
        #expect(list.silentText == "Pull to try again.")
        list.unavailableSince = 1000
        #expect(list.silentText.hasPrefix("Since "))
        #expect(list.silentText.hasSuffix(". Pull to try again."))
    }

    @Test func aSharesPageIsTitledByItsCaptionElseItsSource() throws {
        #expect(try share(#""identification":"ready","clues":{"caption":"  Best show of 2024  "}"#).heading == "Best show of 2024")
        #expect(try share(#""identification":"ready","clues":{"caption":" "}"#).heading == "instagram.com")
        #expect(try share(#""identification":"queued","clues":{}"#).heading == "instagram.com")
    }

    @Test func aSharesPageSaysWhereWhoAndWhen() throws {
        let now = Date(timeIntervalSince1970: 1000 + 2 * 3600)
        let english = Locale(identifier: "en_US")
        let authored = try share(#""identification":"ready","clues":{"author":"@cinema"}"#)
        #expect(authored.byline(now: now, locale: english) == "instagram.com · @cinema · 2 hours ago")
        let anonymous = try share(#""identification":"ready","clues":{}"#)
        #expect(anonymous.byline(now: now, locale: english) == "instagram.com · 2 hours ago")
    }

    @Test func anIdentificationSaysItsMethodItsEffortAndHowLongItTook() throws {
        let identified = try share(#""identification":"ready","clues":{},"method":"llm","effort":"high","tookSeconds":22.6"#)
        #expect(identified.methodLabel == "Clues")
        #expect(identified.effort?.label == "High")
        #expect(identified.tookLabel == "23 s")
        #expect(try share(#""identification":"ready","clues":{},"method":"directId""#).methodLabel == "Link")
        // A way this version doesn't know, in Spotarr's word.
        #expect(try share(#""identification":"ready","clues":{},"method":"ocr""#).methodLabel == "ocr")
        let bare = try share(#""identification":"queued","clues":{}"#)
        #expect(bare.methodLabel == nil)
        #expect(bare.tookLabel == nil)
        #expect(IdentificationEffort.inOrder.map(\.label) == ["Low", "Medium", "High"])
    }

    @Test func onlyAFailedIdentificationSaysWhy() throws {
        #expect(try share(#""identification":"failed","clues":{},"error":"The video is private""#).failure == "The video is private")
        #expect(try share(#""identification":"ready","clues":{},"error":"stale""#).failure == nil)
        #expect(try share(#""identification":"failed","clues":{}"#).failure == nil)
    }

    @Test func aCandidateSaysHowSureSpotarrIs() {
        let title = SearchResult(kind: .movie, tmdbId: 1, title: "Dune", state: .requestable)
        #expect(Candidate(title: title, confidence: 0.92).sure == "92%")
        #expect(Candidate(title: title).sure == nil)
    }

    @Test func saysWhichLibraryDidNotAnswer() {
        let one: [Components.Schemas.LibraryService] = [.sonarr]
        #expect(one.inLibraryUnknown == "Sonarr didn't answer: its titles read as not in library. Pull to try again.")
        let both: [Components.Schemas.LibraryService] = [.radarr, .sonarr]
        #expect(both.inLibraryUnknown == "Radarr and Sonarr didn't answer: their titles read as not in library. Pull to try again.")
    }

    /// What Spotted reads when it opens: nothing chosen yet, a choice kept, a value it no longer knows.
    @Test func whichTitlesShowIsKept() throws {
        let suite = "SpottedQueryTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func read() -> SpottedShow {
            AppStorage(wrappedValue: SpottedShow.everything, SpottedShow.storageKey, store: defaults).wrappedValue
        }

        #expect(read() == .everything)
        defaults.set("notInLibrary", forKey: SpottedShow.storageKey)
        #expect(read() == .notInLibrary)
        defaults.set("requested", forKey: SpottedShow.storageKey)
        #expect(read() == .everything)
    }

    @Test func aPosterSaysWhereItComesFromAndHowSure() throws {
        var title = try #require(try spotted().items.first)
        title.source = "www.instagram.com"
        title.confidence = 0.41
        #expect(SpottedFacts().texts(of: title) == ["instagram", "41%"])
        #expect(SpottedFacts([.sure]).texts(of: title) == ["41%"])
        #expect(SpottedFacts([]).texts(of: title).isEmpty)
        // However sure: a fact switched on shows on every poster that has it.
        title.confidence = 0.92
        #expect(SpottedFacts().texts(of: title) == ["instagram", "92%"])
        // No confidence given: only where it comes from.
        title.confidence = nil
        #expect(SpottedFacts().texts(of: title) == ["instagram"])
        #expect(SpottedFact.site(of: "youtu.be") == "youtu")
        #expect(SpottedFact.site(of: "localhost") == "localhost")
    }

    @Test func thePosterFactsAreKeptByName() {
        #expect(SpottedFacts(rawValue: "sure,other").rawValue == "sure")
        #expect(SpottedFacts().rawValue == "source,sure")
        var facts = SpottedFacts()
        facts[.source] = false
        #expect(facts.rawValue == "sure")
    }

    @Test func underAPosterWhenItWasSpottedThenItsRating() throws {
        var title = try #require(try spotted().items.first)
        title.spottedAt = 1_000_000
        title.title.rating = 7.6
        let now = Date(timeIntervalSince1970: 1_000_000 + 2 * 86_400)
        #expect(title.caption(now: now, locale: Locale(identifier: "en_US")) == "2 days ago · ★ 7.6")
        title.title.rating = nil
        #expect(title.caption(now: now, locale: Locale(identifier: "en_US")) == "2 days ago")
    }

    /// The Latest view's two lines: what the title is, then where its link comes from and when.
    @Test func latestViewSaysWhatWhereAndWhen() throws {
        var title = try #require(try spotted().items.first)
        title.source = "www.instagram.com"
        title.spottedAt = 1_000_000
        title.title.kind = .movie
        title.title.year = 2025
        title.title.rating = 7.6
        let now = Date(timeIntervalSince1970: 1_000_000 + 2 * 86_400)
        #expect(title.factsLine == "Movie · 2025 · ★ 7.6")
        #expect(title.sourceLine(now: now, locale: Locale(identifier: "en_US")) == "instagram · 2 days ago")
        // Without a rating or a year: the kind alone.
        title.title.rating = nil
        title.title.year = nil
        #expect(title.factsLine == "Movie")
    }
}
