import Foundation
import Testing
@testable import Quai

struct TitleLinkTests {
    private func link(_ string: String) throws -> TitleLink? {
        try TitleLink(#require(URL(string: string)))
    }

    private func result(_ kind: Components.Schemas.TitleKind, tmdb: Int? = nil, tvdb: Int? = nil) -> SearchResult {
        SearchResult(kind: kind, tmdbId: tmdb, tvdbId: tvdb, title: "A title", state: .requestable)
    }

    @Test func namesAMovieByItsTMDBId() throws {
        let link = try #require(try link("quai://movie/603"))
        #expect(link.kind == .movie)
        #expect(link.id == 603)
        #expect(link.searchText == "tmdb:603")
    }

    @Test func namesASeriesByItsTVDBId() throws {
        let link = try #require(try link("quai://series/371980"))
        #expect(link.kind == .series)
        #expect(link.id == 371_980)
        #expect(link.searchText == "tvdb:371980")
    }

    @Test func ignoresOtherLinksAndWhatIsNoId() throws {
        #expect(try link("quai://search") == nil)
        #expect(try link("quai://pair?code=ABCD2345") == nil)
        #expect(try link("quai://movie") == nil)
        #expect(try link("quai://movie/") == nil)
        #expect(try link("quai://movie/dune") == nil)
        #expect(try link("quai://movie/tt0133093") == nil)
        #expect(try link("quai://movie/0") == nil)
        #expect(try link("quai://movie/-603") == nil)
        #expect(try link("quai://movie/603/extra") == nil)
        #expect(try link("quai://episode/603") == nil)
        #expect(try link("https://movie/603") == nil)
        // A template left unfilled by the app that opened it.
        #expect(try link("quai://movie/%7BtmdbId%7D") == nil)
    }

    @Test func keepsTheTitleOfItsKindAndId() throws {
        // Sonarr answers `tmdb:603` too, with the series TMDB numbers 603.
        let found = [result(.series, tmdb: 603, tvdb: 1), result(.movie, tmdb: 604), result(.movie, tmdb: 603)]
        let movie = try #require(try link("quai://movie/603"))
        #expect(movie.title(among: found) == found[2])

        let series = [result(.movie, tmdb: 371_980), result(.series, tmdb: 95_396, tvdb: 371_980)]
        let severance = try #require(try link("quai://series/371980"))
        #expect(severance.title(among: series) == series[1])
    }

    @Test func findsNoneWhenRadarrOrSonarrDoNotKnowTheId() throws {
        let movie = try #require(try link("quai://movie/603"))
        #expect(movie.title(among: []) == nil)
        #expect(movie.title(among: [result(.series, tmdb: 603, tvdb: 603), result(.movie)]) == nil)
        // A series is named by its TVDB id, never its TMDB one.
        let series = try #require(try link("quai://series/603"))
        #expect(series.title(among: [result(.series, tmdb: 603, tvdb: 9)]) == nil)
    }

    /// What Quai's share sheet opens to add a spotted title.
    @Test func aTitleHasTheLinkThatNamesIt() throws {
        #expect(TitleLink.url(for: result(.movie, tmdb: 603))?.absoluteString == "quai://movie/603")
        #expect(TitleLink.url(for: result(.series, tmdb: 95_396, tvdb: 371_980))?.absoluteString == "quai://series/371980")
        #expect(TitleLink.url(for: result(.series, tmdb: 95_396)) == nil)
        let link = try #require(TitleLink.url(for: result(.movie, tmdb: 603)).flatMap(TitleLink.init))
        #expect(link.kind == .movie)
        #expect(link.id == 603)
    }
}

struct SearchLinkTests {
    private func link(_ string: String) throws -> SearchLink? {
        try SearchLink(#require(URL(string: string)))
    }

    @Test func opensTheSearchWithTheKeyboardOrListening() throws {
        #expect(try link("quai://search")?.listen == false)
        #expect(try link("quai://search")?.query == nil)
        #expect(try link("quai://search?listen=1")?.listen == true)
        #expect(try link("quai://movie/603") == nil)
    }

    @Test func carriesTheTextToSearch() throws {
        #expect(try link("quai://search?query=Dune")?.query == "Dune")
        #expect(try link("quai://search?query=The%20Matrix")?.query == "The Matrix")
        #expect(try link("quai://search?query=Am%C3%A9lie")?.query == "Amélie")
        #expect(try link("quai://search?query=Fast%20%26%20Furious")?.query == "Fast & Furious")
    }

    @Test func aTextOfSpacesOrNoneIsNoText() throws {
        #expect(try link("quai://search?query=")?.query == nil)
        #expect(try link("quai://search?query=%20%20")?.query == nil)
        #expect(try link("quai://search?query")?.query == nil)
    }

    @Test func twoTapsOnTheSameLinkAreTwoOpenings() throws {
        let first = try link("quai://search?query=Dune")
        let second = try link("quai://search?query=Dune")
        #expect(first != second)
    }
}
