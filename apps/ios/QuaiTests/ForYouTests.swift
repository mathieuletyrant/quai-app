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

    @Test func aSwipeSaysEachWayOfHidingAnIdeaInOneShortWordALongPressInFull() {
        #expect(HideIdeaButtons.words(swiped: true) == ("Seen", "Skip"))
        #expect(HideIdeaButtons.words(swiped: false) == ("Already seen", "Not interested"))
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
        #expect(KindFilter.all.apply(ideas).map(\.id) == ["movie:1", "series:2"])
        #expect(KindFilter.movies.apply(ideas).map(\.id) == ["movie:1"])
        #expect(KindFilter.series.apply(ideas).map(\.id) == ["series:2"])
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

    @Test func aKindNoIdeaIsOfAnyMoreKeepsThemAll() throws {
        // Series was picked, then the last series idea was added: no picker is left to go back to All.
        let movies = try [idea("movie", 1, because: ["Runner"], genres: ["Drama"]), idea("movie", 2, because: ["Runner"])]
        let filters = IdeaFilters(kind: .series)
        #expect(filters.apply(movies).map(\.title.tmdbId) == [1, 2])
        #expect(filters.genres(of: movies) == ["Drama"])
        #expect(filters.count(of: "Drama", in: movies) == 1)
        // The other filters still narrow them.
        #expect(IdeaFilters(kind: .series, genre: "Drama").apply(movies).map(\.title.tmdbId) == [1])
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

    @Test func theFiltersKeepEveryIdeaThatPassesHoweverMany() throws {
        // The 100 Quai Home keeps, two of them rated 8 and more, far down the list.
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"], rating: $0 > 98 ? 8.4 : 6.5) }
        #expect(IdeaFilters().apply(ideas).compactMap(\.title.tmdbId) == Array(1...100))
        #expect(IdeaFilters(rating: .eight).apply(ideas).map(\.title.tmdbId) == [99, 100])
        #expect(IdeaFilters.counted(100) == "100 ideas")
        #expect(IdeaFilters.counted(1) == "1 idea")
        #expect(IdeaFilters.counted(0) == "0 ideas")
    }

    @Test func theTileShowsTheBestIdeasTheOnesForYouListsFirst() throws {
        let ideas = try (1...100).map { try idea("movie", $0, because: ["Runner"]) }
        #expect(ForYouTile.best(of: ideas, small: false).map(\.title.tmdbId) == [1, 2, 3, 4])
        #expect(ForYouTile.best(of: ideas, small: true).map(\.title.tmdbId) == [1])
        #expect(ForYouTile.best(of: Array(ideas.prefix(2)), small: false).map(\.title.tmdbId) == [1, 2])
        #expect(ForYouTile.best(of: [], small: false).isEmpty)
        // Extra large, two rows of them; a small tile still shows one.
        #expect(ForYouTile.best(of: ideas, small: false, rows: 2).map(\.title.tmdbId) == Array(1...8))
        #expect(ForYouTile.best(of: ideas, small: true, rows: 2).count == 1)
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
