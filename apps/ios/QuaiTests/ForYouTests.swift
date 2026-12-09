import Foundation
import Testing
@testable import Quai

/// For you, in the words the iPhone shows it.
struct ForYouTests {
    private func idea(_ kind: String, _ id: Int, because: [String]) throws -> Suggestion {
        let titles = because.map { "\"\($0)\"" }.joined(separator: ",")
        return try JSONDecoder().decode(
            Suggestion.self,
            from: Data(#"{"title":{"kind":"\#(kind)","tmdbId":\#(id),"title":"T\#(id)","state":"requestable"},"because":[\#(titles)]}"#.utf8)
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

    @Test func theFilterKeepsAKindsIdeas() throws {
        let ideas = try [idea("movie", 1, because: ["Runner"]), idea("series", 2, because: ["Runner"])]
        #expect(ForYouFilter.all.apply(ideas).map(\.id) == ["movie:1", "series:2"])
        #expect(ForYouFilter.movies.apply(ideas).map(\.id) == ["movie:1"])
        #expect(ForYouFilter.series.apply(ideas).map(\.id) == ["series:2"])
    }

    @Test func otherIdeasGoesThroughThemTwentyAtATimeThenStartsOver() throws {
        let ideas = try (1...45).map { try idea("movie", $0, because: ["Runner"]) }
        var batch = IdeaBatch()
        #expect(batch.ideas(ideas).map(\.title.tmdbId) == Array(1...20))
        #expect(batch.range(count: 45) == "1–20 of 45")
        batch = batch.next(count: 45)
        #expect(batch.ideas(ideas).map(\.title.tmdbId) == Array(21...40))
        batch = batch.next(count: 45)
        #expect(batch.ideas(ideas).map(\.title.tmdbId) == Array(41...45))
        #expect(batch.range(count: 45) == "41–45 of 45")
        // After the last ones, the first again.
        #expect(batch.next(count: 45) == IdeaBatch())
        // The list got shorter (ideas hidden, worked out again): back to the first.
        #expect(batch.ideas(Array(ideas.prefix(30))).map(\.title.tmdbId) == Array(1...20))
        #expect(batch.ideas([]).isEmpty)
    }

    @Test func otherIdeasShowsOnlyBeyondTwenty() {
        #expect(!IdeaBatch.offered(count: 0))
        #expect(!IdeaBatch.offered(count: 20))
        #expect(IdeaBatch.offered(count: 21))
        #expect(IdeaBatch().next(count: 20) == IdeaBatch())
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
