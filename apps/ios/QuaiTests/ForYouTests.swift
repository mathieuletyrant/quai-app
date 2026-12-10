import Foundation
import Testing
@testable import Quai

/// For you, in the words the iPhone shows it.
struct ForYouTests {
    private func idea(
        _ kind: String,
        _ id: Int,
        because: [String],
        watched: [String]? = nil,
        genres: [String]? = nil,
        rating: Double? = nil
    ) throws -> Suggestion {
        let list = { (titles: [String]) in titles.map { "\"\($0)\"" }.joined(separator: ",") }
        let watchedKey = watched.map { #","watched":[\#(list($0))]"# } ?? ""
        let genresKey = genres.map { #","genres":[\#(list($0))]"# } ?? ""
        let ratingKey = rating.map { #","rating":\#($0)"# } ?? ""
        return try JSONDecoder().decode(
            Suggestion.self,
            from: Data(#"{"title":{"kind":"\#(kind)","tmdbId":\#(id),"title":"T\#(id)","state":"requestable"\#(ratingKey)},"because":[\#(list(because))]\#(watchedKey)\#(genresKey)}"#.utf8)
        )
    }

    @Test func whyAnIdeaIsListedNamesUpToThreeTitles() {
        #expect(Because.line([]) == nil)
        #expect(Because.line(["Dune"]) == "Because you added Dune")
        #expect(Because.line(["Dune", "Arrival"]) == "Because you added Dune and Arrival")
        #expect(Because.line(["Dune", "Arrival", "The Bear"]) == "Because you added Dune, Arrival and The Bear")
        #expect(Because.line(["Dune", "Arrival", "The Bear", "Nero", "Runner"]) == "Because you added Dune, Arrival and 3 more")
    }

    @Test func theTileNamesEachTitleBehindItsIdeasOnceInTheirOrder() throws {
        let ideas = try [idea("movie", 1, because: ["Runner", "Nero"]), idea("series", 2, because: ["Severance", "Runner"])]
        #expect(Because.sources(of: ideas) == ["Runner", "Nero", "Severance"])
        #expect(Because.sources(of: []) == [])
    }

    @Test func aTitleWatchedComesBeforeATitleAdded() throws {
        let watched = try idea("movie", 1, because: ["Runner"], watched: ["Arrival"])
        let added = try idea("movie", 2, because: ["Nero"])
        #expect(Because.line(for: watched) == "Because you watched Arrival")
        #expect(Because.line(for: added) == "Because you added Nero")
        #expect(Because.line(for: [added, watched]) == "Because you watched Arrival")
        let none = try idea("movie", 3, because: [], watched: [])
        #expect(Because.line(for: none) == nil)
        #expect(Because.line(for: [Suggestion]()) == nil)
    }

    @Test func theFilterKeepsAKindsIdeas() throws {
        let ideas = try [idea("movie", 1, because: ["Runner"]), idea("series", 2, because: ["Runner"])]
        #expect(ForYouFilter.all.apply(ideas).map(\.id) == ["movie:1", "series:2"])
        #expect(ForYouFilter.movies.apply(ideas).map(\.id) == ["movie:1"])
        #expect(ForYouFilter.series.apply(ideas).map(\.id) == ["series:2"])
    }

    @Test func theFiltersKeepTheIdeasOfAGenreARatingOrFromWhatWasWatched() throws {
        let ideas = try [
            idea("movie", 1, because: ["Runner"], genres: ["Drama", "Mystery"], rating: 7.6),
            idea("movie", 2, because: [], watched: ["Arrival"], genres: ["Action"], rating: 8.2),
            idea("series", 3, because: ["Runner"], watched: [], genres: ["Drama"], rating: 6.9),
            // Nobody rated it, and Quai Home names no genre for it.
            idea("series", 4, because: ["Runner"], watched: ["Severance"]),
        ]
        let ids = { (filters: IdeaFilters) in filters.apply(ideas).map(\.title.tmdbId) }
        #expect(ids(IdeaFilters()) == [1, 2, 3, 4])
        #expect(!IdeaFilters().isNarrowed)
        #expect(ids(IdeaFilters(genre: "Drama")) == [1, 3])
        #expect(ids(IdeaFilters(genre: "Western")) == [])
        #expect(ids(IdeaFilters(rating: .seven)) == [1, 2])
        #expect(ids(IdeaFilters(rating: .eight)) == [2])
        // An empty `watched` is no title watched.
        #expect(ids(IdeaFilters(watchedOnly: true)) == [2, 4])
        // All of them at once, with the kind.
        #expect(ids(IdeaFilters(kind: .movies, genre: "Drama", rating: .seven)) == [1])
        #expect(ids(IdeaFilters(kind: .series, genre: "Drama", rating: .seven)) == [])
        #expect(IdeaFilters(genre: "Drama").isNarrowed)
        #expect(IdeaFilters(rating: .seven).isNarrowed)
        #expect(IdeaFilters(watchedOnly: true).isNarrowed)
        #expect(!IdeaFilters(kind: .movies).isNarrowed)
        #expect(IdeaFilters(genre: "Drama", rating: .eight, watchedOnly: true).apply([]).isEmpty)
    }

    @Test func theGenresToChooseFromAreTheKindsEachOnceByName() throws {
        let ideas = try [
            idea("movie", 1, because: ["Runner"], genres: ["Mystery", "Drama"]),
            idea("movie", 2, because: ["Runner"], genres: ["action", "Drama"]),
            idea("series", 3, because: ["Runner"], genres: ["Sci-Fi & Fantasy", "Drama"]),
            idea("series", 4, because: ["Runner"]),
        ]
        #expect(IdeaFilters().genres(of: ideas) == ["action", "Drama", "Mystery", "Sci-Fi & Fantasy"])
        #expect(IdeaFilters(kind: .series).genres(of: ideas) == ["Drama", "Sci-Fi & Fantasy"])
        #expect(IdeaFilters().count(of: "Drama", in: ideas) == 3)
        #expect(IdeaFilters(kind: .movies).count(of: "Drama", in: ideas) == 2)
        #expect(IdeaFilters().count(of: "Western", in: ideas) == 0)
        // No genre named (an older Quai Home, or Seerr didn't name them): none to choose from.
        #expect(try IdeaFilters().genres(of: [idea("movie", 5, because: ["Runner"])]).isEmpty)
        #expect(IdeaFilters().genres(of: []).isEmpty)
    }

    @Test func anotherKindLetsGoAGenreItsIdeasDontHave() throws {
        let ideas = try [
            idea("movie", 1, because: ["Runner"], genres: ["Science Fiction", "Drama"]),
            idea("series", 2, because: ["Runner"], genres: ["Sci-Fi & Fantasy", "Drama"]),
        ]
        var filters = IdeaFilters(genre: "Science Fiction", rating: .seven, watchedOnly: true)
        filters.choose(.series, of: ideas)
        #expect(filters == IdeaFilters(kind: .series, rating: .seven, watchedOnly: true))
        var kept = IdeaFilters(genre: "Drama")
        kept.choose(.movies, of: ideas)
        #expect(kept == IdeaFilters(kind: .movies, genre: "Drama"))
        kept.choose(.all, of: [])
        #expect(kept == IdeaFilters())
    }

    @Test func aRatingIsNamedInTheMenuAndOnItsChip() {
        #expect(IdeaRating.allCases.map(\.title) == ["Any rating", "7 and more", "8 and more"])
        #expect(IdeaRating.seven.short == "7+")
        #expect(IdeaRating.eight.short == "8+")
    }

    @Test func aDrawTakesTwentyDifferentIdeasShownBestFirst() throws {
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(1)
        let draw = IdeaDraw().next(ideas, using: &random)
        let shown = draw.ideas(ideas).map(\.title.tmdbId)
        #expect(shown.count == 20)
        #expect(Set(shown).count == 20)
        #expect(shown == shown.sorted())
        #expect(IdeaDraw().isEmpty)
        #expect(draw.ideas([]).isEmpty)
    }

    @Test func eachDrawIsAnotherOne() throws {
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(7)
        let first = IdeaDraw().next(ideas, using: &random).ids
        let second = IdeaDraw().next(ideas, using: &random).ids
        #expect(first != second)
    }

    @Test func otherIdeasDrawsOnlyIdeasNotShownThenStartsOver() throws {
        let ideas = try (1...45).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(3)
        let first = IdeaDraw().next(ideas, using: &random)
        let second = first.next(ideas, using: &random)
        #expect(Set(first.ids).isDisjoint(with: second.ids))
        // 5 left unseen: all of them, and 15 more from all the others.
        let third = second.next(ideas, using: &random)
        let unseen = Set(ideas.map(\.id)).subtracting(first.ids).subtracting(second.ids)
        #expect(unseen.count == 5)
        #expect(unseen.isSubset(of: third.ids))
        #expect(third.ids.count == 20)
        #expect(Set(third.ids).count == 20)
        // The ones shown forgotten: the next draw may take any of the others again.
        #expect(third.shown == Set(third.ids))
    }

    @Test func fewerIdeasThanADrawAreAllShown() throws {
        let ideas = try (1...6).map { try idea("series", $0, because: ["Runner"]) }
        var random = Seeded(5)
        #expect(IdeaDraw().next(ideas, using: &random).ideas(ideas).map(\.title.tmdbId) == Array(1...6))
        #expect(IdeaDraw().next([], using: &random).isEmpty)
    }

    @Test func theBestIdeasAreDrawnMoreOften() throws {
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(11)
        var best = 0
        var last = 0
        for _ in 0..<2000 {
            let rank = try #require(IdeaDraw().next(ideas, count: 1, using: &random).ideas(ideas).first).title.tmdbId
            if rank <= 10 { best += 1 }
            if rank > 90 { last += 1 }
        }
        #expect(best > last * 3)
        #expect(last > 0)
        #expect(IdeaDraw.weight(rank: 0) == 1)
        #expect(IdeaDraw.weight(rank: 10) == 0.5)
    }

    @Test func theTilesIdeasAreTheBestOfTheDrawForYouLists() throws {
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(9)
        let draw = IdeaDraw().next(ideas, using: &random)
        let tile = draw.best(4, of: ideas)
        // On the screen the tile opens, first: never an idea it doesn't list.
        #expect(tile.map(\.id) == Array(draw.ideas(ideas).prefix(4)).map(\.id))
        #expect(Set(tile.map(\.id)).isSubset(of: draw.ids))
        // Before a draw, the best of all.
        #expect(IdeaDraw().best(4, of: ideas).map(\.title.tmdbId) == [1, 2, 3, 4])
        #expect(draw.best(4, of: []).isEmpty)
    }

    @Test func anIdeaHiddenLeavesTheDraw() throws {
        let ideas = try (1...3).map { try idea("movie", $0, because: ["Runner"]) }
        var random = Seeded(2)
        let draw = IdeaDraw().next(ideas, using: &random)
        #expect(draw.ideas(ideas.filter { $0.title.tmdbId != 2 }).map(\.title.tmdbId) == [1, 3])
    }

    @Test func otherIdeasShowsOnlyBeyondTwenty() {
        #expect(!IdeaDraw.offered(count: 0))
        #expect(!IdeaDraw.offered(count: 20))
        #expect(IdeaDraw.offered(count: 21))
    }

    @Test func seerrSilentSaysSinceWhenTheIdeasAreKept() throws {
        let silent = try JSONDecoder().decode(
            Components.Schemas.Suggestions.self,
            from: Data(#"{"items":[],"status":"unavailable"}"#.utf8)
        )
        #expect(silent.silentText == "Seerr didn't answer: the ideas are as they were.")
        let ok = try JSONDecoder().decode(Components.Schemas.Suggestions.self, from: Data(#"{"items":[],"status":"ok"}"#.utf8))
        #expect(ok.silentText == nil)
        #expect(ok.checkedText() == nil)
    }
}

/// A random number generator that draws the same numbers each run (SplitMix64).
struct Seeded: RandomNumberGenerator {
    private var state: UInt64

    init(_ seed: UInt64) { state = seed }

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var mixed = state
        mixed = (mixed ^ (mixed >> 30)) &* 0xBF58_476D_1CE4_E5B9
        mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB
        return mixed ^ (mixed >> 31)
    }
}
