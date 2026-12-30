import Foundation
import Testing
@testable import Quai

/// A movie's collection: what its tile shows, and what its screen sends.
struct CollectionTests {
    private func movie(_ id: Int, _ state: TitleState = .requestable) -> SearchResult {
        SearchResult(kind: .movie, tmdbId: id, title: "Movie \(id)", state: state)
    }

    private func collection(_ titles: [SearchResult]) -> MovieCollection {
        MovieCollection(id: 9100, name: "Open Movies Collection", titles: titles)
    }

    private func shown(_ count: Int, around open: Int?) -> [Int?] {
        collection((1...count).map { movie($0) }).around(open).titles.map(\.tmdbId)
    }

    @Test func countsTheMoviesInTheLibraryAlone() {
        #expect(collection([movie(1, .available), movie(2, .requested), movie(3), movie(4, .available)]).have == 2)
        #expect(collection([]).have == 0)
    }

    @Test func aTileShowsEveryMovieUpToFive() {
        #expect(shown(5, around: 5) == [1, 2, 3, 4, 5])
        #expect(collection((1...5).map { movie($0) }).around(5).more == 0)
        #expect(shown(2, around: nil) == [1, 2])
        #expect(collection([]).around(1).titles.isEmpty)
    }

    /// Four posters, and how many more there are: the open movie is always among them.
    @Test func aLongCollectionShowsTheMoviesAroundTheOpenOne() {
        #expect(shown(24, around: 1) == [1, 2, 3, 4])
        #expect(shown(24, around: 10) == [9, 10, 11, 12])
        #expect(shown(24, around: 24) == [21, 22, 23, 24])
        #expect(shown(24, around: nil) == [1, 2, 3, 4])
        #expect(shown(6, around: 99) == [1, 2, 3, 4])
        #expect(collection((1...24).map { movie($0) }).around(10).more == 20)
    }

    @Test func everyMissingMovieIsTickedAtFirst() {
        var picks = CollectionPicks(collection([movie(1, .available), movie(2), movie(3, .requested), movie(4)]))
        #expect(picks.picked.map(\.tmdbId) == [2, 4])
        picks.toggle(movie(2))
        #expect(picks.picked.map(\.tmdbId) == [4])
        #expect(picks.missing.map(\.tmdbId) == [2, 4])
        // Read again: what was left out stays so, what is there since is no longer missing.
        picks.update(collection([movie(1, .available), movie(2), movie(4, .available), movie(5)]))
        #expect(picks.picked.map(\.tmdbId) == [5])
        picks.toggle(movie(2))
        #expect(picks.picked.map(\.tmdbId) == [2, 5])
    }

    /// Sent, a movie shows where it stands before the collection says so; one refused stays ticked.
    @Test func aMovieSentIsNoLongerMissing() {
        var picks = CollectionPicks(collection([movie(1), movie(2)]))
        picks.markSent(movie(1), as: .requested)
        #expect(picks.collection.titles.map(\.state) == [.requested, .requestable])
        #expect(picks.picked.map(\.tmdbId) == [2])
        picks.update(collection([movie(1), movie(2)]))
        #expect(picks.collection.titles.map(\.state) == [.requested, .requestable])
        // The collection's own word wins once it has one.
        picks.update(collection([movie(1, .available), movie(2)]))
        #expect(picks.collection.titles.map(\.state) == [.available, .requestable])
    }

    @Test func nothingIsMissingFromACollectionAllThere() {
        #expect(CollectionPicks(collection([movie(1, .available), movie(2, .requested)])).missing.isEmpty)
    }
}
