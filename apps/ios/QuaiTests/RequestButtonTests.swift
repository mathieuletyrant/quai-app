import Testing
@testable import Quai

/// The button a search result offers, by where the title stands.
struct RequestButtonTests {
    @Test func aTitleNobodyAskedForIsRequested() {
        #expect(TitleState.requestable.requestButton(for: .movie) == .request)
        #expect(TitleState.requestable.requestButton(for: .series) == .request)
    }

    /// Waiting for approval in Seerr: approved in Requests, not asked for again.
    @Test func aSeriesAskedForHasNoButton() {
        #expect(TitleState.requested.requestButton(for: .series) == nil)
    }

    @Test func aSeriesPartlyInTheLibraryCanGetMoreSeasons() {
        #expect(TitleState.partial.requestButton(for: .series) == .moreSeasons)
    }

    @Test func aMovieAskedForHasNoButton() {
        #expect(TitleState.requested.requestButton(for: .movie) == nil)
    }

    @Test func aTitleInTheLibraryHasNoButton() {
        #expect(TitleState.available.requestButton(for: .movie) == nil)
        #expect(TitleState.available.requestButton(for: .series) == nil)
    }

    /// A series Sonarr links to no TMDB id: added, but Seerr can't request it.
    @Test func aSeriesWithoutTmdbIdIsOnlyAdded() {
        let series = SearchResult(kind: .series, tvdbId: 407_046, title: "Our House", state: .requestable)
        #expect(series.button(.requestable, requests: false) == .request)
        #expect(series.button(.requestable, requests: true) == nil)
    }
}
