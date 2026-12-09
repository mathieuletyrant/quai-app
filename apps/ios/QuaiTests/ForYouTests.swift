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
