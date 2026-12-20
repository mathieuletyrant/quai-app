import Foundation
import Testing
@testable import Quai

/// Title info and a person's page, in the words the iPhone shows them.
struct TitleInfoTests {
    private let english = Locale(identifier: "en_US")

    private func person(_ json: String) throws -> Person {
        try JSONDecoder().decode(Person.self, from: Data(json.utf8))
    }

    private func entry(_ kind: String, _ id: Int) throws -> FilmographyEntry {
        try JSONDecoder().decode(
            FilmographyEntry.self,
            from: Data(#"{"title":{"kind":"\#(kind)","tmdbId":\#(id),"title":"T\#(id)","state":"requestable"},"role":"Director"}"#.utf8)
        )
    }

    @Test func facesWithoutAPhotoShowTheirInitials() {
        #expect(Credit(personId: 1, name: "Maren Holt").initials == "MH")
        #expect(Credit(personId: 2, name: "Zendaya").initials == "Z")
        #expect(Credit(personId: 3, name: "Jean-Pierre (Jr.) Léaud").initials == "JL")
        #expect(Avatar.initials("Sam") == "S")
        #expect(Credit(personId: 4, name: "").initials == "")
    }

    @Test func ratesOutOfTenWithOneDecimalAndYearUnderAPoster() {
        #expect(Rating.label(7.78) == "★ 7.8")
        #expect(Rating.label(nil) == nil)
        let rated = SearchResult(kind: .movie, tmdbId: 1, title: "Dune", year: 2021, state: .available, rating: 7.8)
        #expect(rated.cardLine == "★ 7.8 · 2021")
        #expect(SearchResult(kind: .movie, tmdbId: 2, title: "Arrival", year: 2016, state: .requestable).cardLine == "2016")
        #expect(SearchResult(kind: .movie, tmdbId: 3, title: "Dune: Part Three", state: .requestable).cardLine == "Not out yet")
        // Under a narrow poster: the year first of all.
        #expect(rated.shortCardLine == "2021")
        #expect(SearchResult(kind: .movie, tmdbId: 6, title: "Soon", state: .requestable, rating: 6.1).shortCardLine == "★ 6.1")
        #expect(SearchResult(kind: .movie, tmdbId: 3, title: "Dune: Part Three", state: .requestable).shortCardLine == "Not out yet")
        #expect(rated.state.badge?.text == "In library")
        #expect(SearchResult(kind: .series, tmdbId: 4, title: "Station", state: .requested).state.badge?.text == "Requested")
        #expect(SearchResult(kind: .movie, tmdbId: 5, title: "Free", state: .requestable).state.badge == nil)
    }

    @Test func aTitleHasATrailerOnlyWhenTmdbGivesOne() throws {
        func info(_ trailer: String) throws -> TitleInfo {
            try JSONDecoder().decode(
                TitleInfo.self,
                from: Data(#"{\#(trailer)"cast":[],"crew":[],"studios":[],"streaming":[],"recommendations":[]}"#.utf8)
            )
        }
        #expect(try info(#""trailerUrl":"https://www.youtube.com/watch?v=a","#).trailer?.absoluteString == "https://www.youtube.com/watch?v=a")
        #expect(try info("").trailer == nil)
    }

    @Test func namesTheRegionWhereItStreamsOrDoesNot() {
        #expect(WhereToWatch.footnote(region: "FR", locale: english) == "On subscription in France · JustWatch, via TMDB")
        #expect(WhereToWatch.nowhere(region: "FR", locale: english) == "Not on a subscription in France.")
        #expect(WhereToWatch.nowhere(region: nil, locale: english) == nil)
    }

    @Test func aPersonsFactsWithTheirAgeOrTheirYears() throws {
        let now = try #require(ISO8601DateFormatter().date(from: "2026-12-09T12:00:00Z"))
        let director = try person(#"""
        {"id":7001,"name":"Maren Holt","knownFor":"Directing","born":"1979-05-14","birthplace":"Rotterdam, Netherlands","filmography":[]}
        """#)
        #expect(director.facts(now: now, locale: english) == "Directing · Born May 14, 1979 (47) · Rotterdam, Netherlands")
        // The day before the birthday: a year younger.
        let december = try person(#"{"id":1,"name":"A","born":"1980-12-10","filmography":[]}"#)
        #expect(december.facts(now: now, locale: english) == "Born Dec 10, 1980 (45)")
        let gone = try person(#"{"id":2,"name":"B","knownFor":"Acting","born":"1940-01-01","died":"2010-06-30","filmography":[]}"#)
        #expect(gone.facts(now: now, locale: english) == "Acting · 1940 – 2010")
        #expect(try person(#"{"id":3,"name":"C","filmography":[]}"#).facts(now: now, locale: english) == "")
    }

    @Test func filtersTheFilmographyByKindOnlyWhenItHasBoth() throws {
        let entries = try [entry("movie", 1), entry("series", 2), entry("movie", 3)]
        #expect(KindFilter.all.apply(entries).map(\.title.tmdbId) == [1, 2, 3])
        #expect(KindFilter.movies.apply(entries).map(\.title.tmdbId) == [1, 3])
        #expect(KindFilter.series.apply(entries).map(\.title.tmdbId) == [2])
        #expect(KindFilter.offered(for: entries))
        #expect(try !KindFilter.offered(for: [entry("movie", 1)]))
        #expect(!KindFilter.offered(for: [FilmographyEntry]()))
    }
}
