import Foundation
import Testing
@testable import Quai

struct LibraryHighlightsTests {
    private func items(_ json: String) throws -> [LibraryItem] {
        try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
    }

    /// 2026-11-24 12:00 UTC.
    private let now = Date(timeIntervalSince1970: 1_795_521_600)

    @Test func keepsTheFourLatestAndCountsTheWeek() throws {
        let library = try items(#"""
        [{"id":"movie:1","kind":"movie","title":"Old","status":"available","addedAt":1790000000,"sizeBytes":1},
         {"id":"movie:2","kind":"movie","title":"Dune","status":"wanted","addedAt":1795500000,"sizeBytes":0},
         {"id":"series:3","kind":"series","title":"Severance","status":"available","addedAt":1795400000,"sizeBytes":1},
         {"id":"movie:4","kind":"movie","title":"Nero","status":"notAvailable","addedAt":1795000000,"sizeBytes":0},
         {"id":"movie:5","kind":"movie","title":"No date","status":"wanted","sizeBytes":0}]
        """#)
        let highlights = LibraryHighlights(library, now: now)
        #expect(highlights.latest.map(\.id) == ["movie:2", "series:3", "movie:4", "movie:1"])
        #expect(highlights.addedThisWeek == 3)
        #expect(highlights.addedCaption == "3 this week")
        #expect(highlights.wanted == 2)
        // The large Wanted tile's titles, as the library lists them.
        #expect(highlights.wantedItems.map(\.id) == ["movie:2", "movie:5"])
        // Nero isn't out: counted apart, never among what's missing.
        #expect(highlights.notOutYet == 1)
        #expect(highlights.notOutYetText == "1 not out yet")
    }

    @Test func saysNothingOfTheWeekWhenNothingCame() throws {
        let library = try items(#"""
        [{"id":"movie:1","kind":"movie","title":"Old","year":2020,"status":"available","addedAt":1790000000,"sizeBytes":1}]
        """#)
        let highlights = LibraryHighlights(library, now: now)
        #expect(highlights.addedThisWeek == 0)
        #expect(highlights.addedCaption == nil)
        #expect(highlights.wanted == 0)
        // All out: the Wanted tile says nothing more.
        #expect(highlights.notOutYetText == nil)
    }

    @Test func aTieKeepsTheLibrarysOrderAndALargeLibraryKeepsTwoRowsOfPosters() throws {
        let library = try items(#"""
        [{"id":"movie:1","kind":"movie","title":"A","status":"available","addedAt":100,"sizeBytes":1},
         {"id":"movie:2","kind":"movie","title":"B","status":"available","addedAt":300,"sizeBytes":1},
         {"id":"movie:3","kind":"movie","title":"C","status":"available","addedAt":300,"sizeBytes":1},
         {"id":"movie:4","kind":"movie","title":"D","status":"available","addedAt":200,"sizeBytes":1},
         {"id":"movie:5","kind":"movie","title":"E","status":"available","addedAt":300,"sizeBytes":1},
         {"id":"movie:6","kind":"movie","title":"F","status":"available","addedAt":50,"sizeBytes":1},
         {"id":"movie:7","kind":"movie","title":"G","status":"available","addedAt":400,"sizeBytes":1},
         {"id":"movie:8","kind":"movie","title":"H","status":"available","addedAt":20,"sizeBytes":1},
         {"id":"movie:9","kind":"movie","title":"I","status":"available","addedAt":10,"sizeBytes":1}]
        """#)
        let highlights = LibraryHighlights(library, now: now)
        // What an extra large tile holds; a large one shows the first four of them.
        #expect(LibraryHighlights.latestLimit == 8)
        #expect(highlights.latest.map(\.id) == ["movie:7", "movie:2", "movie:3", "movie:5", "movie:4", "movie:1", "movie:6", "movie:8"])
        #expect(highlights.addedThisWeek == 0)
    }

    @Test @MainActor func onlyTheLargeWantedTileHasALineOpeningWhatIsNotOutYet() throws {
        let waiting = try LibraryHighlights(items(#"""
        [{"id":"movie:1","kind":"movie","title":"A","status":"wanted","sizeBytes":0},
         {"id":"movie:2","kind":"movie","title":"B","status":"notAvailable","sizeBytes":0},
         {"id":"series:3","kind":"series","title":"C","status":"notAvailable","sizeBytes":0}]
        """#), now: now)
        let large = WantedTileButtons(highlights: waiting, small: false) { _ in }
        #expect(large.line?.text == "2 not out yet")
        #expect(large.line?.opens == .notOutYet)
        #expect(WantedTileButtons(highlights: waiting, small: true) { _ in }.line == nil)
        #expect(WantedTileButtons(highlights: LibraryHighlights([], now: now), small: false) { _ in }.line == nil)
    }

    @Test func writesTheWantedCaption() {
        #expect(LibraryHighlights.wantedCaption(0) == "Nothing missing")
        #expect(LibraryHighlights.wantedCaption(1) == "title missing")
        #expect(LibraryHighlights.wantedCaption(7) == "titles missing")
    }

    @Test func anEmptyLibraryHasNoTiles() {
        #expect(LibraryHighlights([], now: now).isEmpty)
    }

    @MainActor
    @Test func keptWhileTheLibraryIsTheSame() throws {
        let library = try items(#"""
        [{"id":"movie:1","kind":"movie","title":"Dune","status":"wanted","addedAt":1795500000,"sizeBytes":0}]
        """#)
        let shown = HighlightsShown()
        #expect(shown.of(library, now: now).wanted == 1)
        #expect(shown.of(library, now: now.addingTimeInterval(60)).addedThisWeek == 1)
        #expect(shown.workings == 1)
        // Another library: worked out again.
        #expect(shown.of([], now: now).isEmpty)
        #expect(shown.workings == 2)
    }

    @MainActor
    @Test func theWeekGoesOnWithTheSameLibrary() throws {
        let library = try items(#"""
        [{"id":"movie:1","kind":"movie","title":"Dune","status":"available","addedAt":1795500000,"sizeBytes":1}]
        """#)
        let shown = HighlightsShown()
        #expect(shown.of(library, now: now).addedThisWeek == 1)
        #expect(shown.of(library, now: now.addingTimeInterval(8 * 24 * 3600)).addedThisWeek == 0)
    }
}
