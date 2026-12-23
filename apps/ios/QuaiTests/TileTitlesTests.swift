import Foundation
import Testing
@testable import Quai

/// The titles a Library tile of the Home opens on their own screen.
@MainActor
struct TileTitlesTests {
    private func items(_ json: String) throws -> [LibraryItem] {
        try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
    }

    /// Not in the order they were added, and one never dated.
    private func library() throws -> [LibraryItem] {
        try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"Old","status":"wanted","addedAt":100,"sizeBytes":0},
          {"id":"series:2","kind":"series","title":"New","status":"available","addedAt":400,"sizeBytes":9},
          {"id":"movie:3","kind":"movie","title":"Undated","status":"available","sizeBytes":9},
          {"id":"series:4","kind":"series","title":"Announced","status":"notAvailable","addedAt":300,"sizeBytes":0},
          {"id":"movie:5","kind":"movie","title":"Missing","status":"wanted","addedAt":200,"sizeBytes":0}
        ]
        """#)
    }

    private func shown(_ titles: TileTitles, _ items: [LibraryItem], scope: KindFilter = .all) -> [String] {
        LibraryShown().titles(titles.query(items, scope: scope)).map(\.id)
    }

    @Test func addedToLibraryShowsEveryTitleNewestFirstTheUndatedLast() throws {
        let library = try library()
        #expect(shown(.addedToLibrary, library) == ["series:2", "series:4", "movie:5", "movie:1", "movie:3"])
    }

    @Test func wantedAndNotOutYetKeepOnlyTheirTitlesNewestFirst() throws {
        let library = try library()
        #expect(shown(.wanted, library) == ["movie:5", "movie:1"])
        #expect(shown(.notOutYet, library) == ["series:4"])
    }

    @Test func aKindKeepsOnlyItsTitles() throws {
        let library = try library()
        #expect(shown(.addedToLibrary, library, scope: .series) == ["series:2", "series:4"])
        #expect(shown(.wanted, library, scope: .series).isEmpty)
    }

    @Test func anEmptyLibraryShowsNothing() {
        #expect(shown(.addedToLibrary, []).isEmpty)
        #expect(shown(.wanted, []).isEmpty)
    }

    @Test func eachGrowsOutOfItsTileNotOutYetOutOfWanted() {
        #expect(TileTitles.addedToLibrary.tile == .addedToLibrary)
        #expect(TileTitles.downloaded.tile == .downloaded)
        #expect(TileTitles.wanted.tile == .wanted)
        #expect(TileTitles.notOutYet.tile == .wanted)
    }

    @Test func countsItsTitles() {
        #expect(TileTitles.count(0) == "0 titles")
        #expect(TileTitles.count(1) == "1 title")
        #expect(TileTitles.count(12) == "12 titles")
    }
}
