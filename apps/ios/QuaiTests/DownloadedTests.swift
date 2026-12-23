import Foundation
import Testing
@testable import Quai

/// The titles downloaded, as the Home's tile and its screen show them (GLOSSARY: Downloaded, the tile).
struct DownloadedTests {
    /// 2026-11-24 12:00 UTC.
    private let now = Date(timeIntervalSince1970: 1_795_521_600)
    private let english = Locale(identifier: "en_US")

    private func library() throws -> [LibraryItem] {
        try JSONDecoder().decode([LibraryItem].self, from: Data(#"""
        [{"id":"movie:1","kind":"movie","title":"Dune","status":"available","sizeBytes":9},
         {"id":"series:2","kind":"series","title":"Severance","status":"available","sizeBytes":9},
         {"id":"movie:3","kind":"movie","title":"Its file deleted","status":"wanted","sizeBytes":0}]
        """#.utf8))
    }

    private func title(_ id: String, hoursAgo: Double, episodes: Components.Schemas.DownloadedEpisodes? = nil) -> Components.Schemas.DownloadedTitle {
        .init(id: id, at: now.timeIntervalSince1970 - hoursAgo * 3600, episodes: episodes)
    }

    @Test func keepsQuaiHomesOrderWithoutWhatWasDeletedSince() throws {
        let titles = [title("series:2", hoursAgo: 1), title("movie:3", hoursAgo: 2), title("movie:99", hoursAgo: 3), title("movie:1", hoursAgo: 4)]
        #expect(try DownloadedItem.of(titles, in: library()).map(\.id) == ["series:2", "movie:1"])
        #expect(try DownloadedItem.of([], in: library()).isEmpty)
        #expect(DownloadedItem.of(titles, in: []).isEmpty)
    }

    @Test func aKindKeepsItsTitlesInTheOrderTheyArrived() throws {
        let titles = [title("movie:1", hoursAgo: 1), title("series:2", hoursAgo: 2)]
        let items = try DownloadedItem.of(titles, in: library()).map(\.item)
        #expect(KindFilter.all.apply(items).map(\.id) == ["movie:1", "series:2"])
        #expect(KindFilter.movies.apply(items).map(\.id) == ["movie:1"])
        #expect(KindFilter.series.apply(items).map(\.id) == ["series:2"])
    }

    @Test func itsScreenSaysWhenNothingArrivedAndWhoDidNotAnswer() {
        #expect(TileTitles.downloaded.filter == .all)
        #expect(TileTitles.downloaded.emptyTitle == "Nothing downloaded lately")
        #expect(TileTitles.downloaded.emptyMessage == "Titles show up here once their files arrive.")
        let one: [Components.Schemas.LibraryService] = [.radarr]
        #expect(one.titlesMissing == "Radarr didn't answer: its titles are missing. Pull to try again.")
        let both: [Components.Schemas.LibraryService] = [.radarr, .sonarr]
        #expect(both.titlesMissing == "Radarr and Sonarr didn't answer: their titles are missing. Pull to try again.")
    }

    @Test func saysWhatCameAndWhen() throws {
        func arrival(_ title: Components.Schemas.DownloadedTitle) throws -> String? {
            try DownloadedItem.of([title], in: library()).first?.arrival(now: now, locale: english)
        }
        #expect(try arrival(title("series:2", hoursAgo: 2, episodes: .init(count: 1, only: .init(season: 2, episode: 5)))) == "S2 E5 · 2h ago")
        #expect(try arrival(title("series:2", hoursAgo: 24, episodes: .init(count: 8))) == "8 episodes · yesterday")
        #expect(try arrival(title("series:2", hoursAgo: 2, episodes: .init(count: 1))) == "1 episode · 2h ago")
        #expect(try arrival(title("movie:1", hoursAgo: 2)) == "2h ago")
        // Quai Home's clock ahead of the iPhone's.
        #expect(try arrival(title("movie:1", hoursAgo: -1)) == "now")
    }

    @Test func countsTheWeek() throws {
        let both = [title("series:2", hoursAgo: 1), title("movie:1", hoursAgo: 8 * 24)]
        #expect(try LibraryHighlights(library(), downloaded: both, now: now).downloadedCaption == "1 this week")
        #expect(try LibraryHighlights(library(), downloaded: [both[1]], now: now).downloadedCaption == nil)
        #expect(try LibraryHighlights(library(), now: now).downloaded.isEmpty)
    }

    @MainActor
    @Test func workedOutAgainWhenSomethingArrives() throws {
        let library = try library()
        let shown = HighlightsShown()
        #expect(shown.of(library, now: now).downloaded.isEmpty)
        #expect(shown.of(library, downloaded: [title("movie:1", hoursAgo: 1)], now: now).downloaded.count == 1)
        #expect(shown.workings == 2)
    }

    @Test func aQuaiHomeBeforeTheRouteIsNoFailure() {
        #expect(ConnectionError.gone.isUnknownRoute)
        #expect(ConnectionError.server(404).isUnknownRoute)
        #expect(!ConnectionError.server(500).isUnknownRoute)
        #expect(!ConnectionError.homeOffline.isUnknownRoute)
    }
}
