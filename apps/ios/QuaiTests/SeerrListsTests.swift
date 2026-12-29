import Foundation
import Testing
import UIKit
@testable import Quai

/// The Seerr lists (GLOSSARY: Seerr list), as the iPhone shows them on the Home and the Search tab.
struct SeerrListsTests {
    private func title(_ id: Int, _ state: String = "requestable", kind: String = "movie") -> String {
        #"{"kind":"\#(kind)","tmdbId":\#(id),"title":"T\#(id)","state":"\#(state)"}"#
    }

    private func list(_ id: String, _ titles: [String], more: Bool = false) throws -> SeerrList {
        try JSONDecoder().decode(SeerrList.self, from: Data(#"{"id":"\#(id)","name":"\#(id)","titles":[\#(titles.joined(separator: ","))],"more":\#(more)}"#.utf8))
    }

    private func page(_ titles: [String], more: Bool) throws -> Components.Schemas.SeerrListPage {
        try JSONDecoder().decode(Components.Schemas.SeerrListPage.self, from: Data(#"{"titles":[\#(titles.joined(separator: ","))],"more":\#(more)}"#.utf8))
    }

    @Test func aTileShowsTheTitlesFreeToRequestInSeerrsOrder() throws {
        let trending = try list("trending", [title(1, "available"), title(2), title(3, "requested"), title(4, "partial", kind: "series"), title(5, kind: "series")])
        #expect(SeerrListTile.free(of: trending).map(\.tmdbId) == [2, 5])
        // None free, or an empty list: nothing to show, and the tile stays out.
        #expect(try SeerrListTile.free(of: list("popularMovies", [title(1, "available"), title(2, "requested")])).isEmpty)
        #expect(try SeerrListTile.free(of: list("upcomingSeries", [])).isEmpty)
    }

    @Test func aLargeTileHasOneRowOfFourPostersAnExtraLargeOneTwo() {
        #expect(TilePosters.rows(.large) == 1)
        #expect(TilePosters.rows(.extraLarge) == 2)
        #expect(TilePosters.count(rows: 1) == 4)
        #expect(TilePosters.count(rows: 2) == 8)
        #expect(TilePosters.lines(of: Array(1...10), rows: 1) == [[1, 2, 3, 4]])
        #expect(TilePosters.lines(of: Array(1...10), rows: 2) == [[1, 2, 3, 4], [5, 6, 7, 8]])
        // A second row only once it has a poster; none at all without a title.
        #expect(TilePosters.lines(of: Array(1...4), rows: 2) == [[1, 2, 3, 4]])
        #expect(TilePosters.lines(of: Array(1...5), rows: 2) == [[1, 2, 3, 4], [5]])
        #expect(TilePosters.lines(of: [Int](), rows: 2).isEmpty)
    }

    @Test func theSearchTabShowsEveryListUntilTheIPhoneChooses() throws {
        let lists = try [list("trending", [title(1)]), list("popularMovies", [title(2)]), list("custom-13", [])]
        let untouched = SeerrListsOnSearch(nil)
        #expect(untouched.shown)
        #expect(untouched.rows(of: lists).map(\.id) == ["trending", "popularMovies", "custom-13"])
        // Hidden: no row, the choice of lists kept for when they are shown again.
        let unchecked = untouched.checking(lists[1].id, false)
        #expect(unchecked.rows(of: lists).map(\.id) == ["trending", "custom-13"])
        let hidden = unchecked.toggled()
        #expect(!hidden.shown)
        #expect(hidden.rows(of: lists).isEmpty)
        #expect(hidden.toggled() == unchecked)
        // Checked again; checking one that is, or unchecking one that isn't, changes nothing.
        #expect(unchecked.checking(lists[1].id, true) == untouched)
        #expect(untouched.checking(lists[0].id, true) == untouched)
        #expect(unchecked.checking(lists[1].id, false) == unchecked)
        // A list new in Seerr comes checked; one gone from Seerr leaves no row.
        let newer = try lists + [list("custom-20", [])]
        #expect(unchecked.rows(of: newer).map(\.id) == ["trending", "custom-13", "custom-20"])
        #expect(unchecked.rows(of: [SeerrList]()).isEmpty)
    }

    @Test func theSearchTabsChoiceIsKeptInTheIPhonesPreferences() throws {
        let lists = try [list("trending", []), list("custom-13", [])]
        let chosen = SeerrListsOnSearch().checking(lists[1].id, false).checking(lists[0].id, false).toggled()
        #expect(chosen.preferences.shown == false)
        #expect(chosen.preferences.unchecked == ["custom-13", "trending"])
        #expect(SeerrListsOnSearch(chosen.preferences) == chosen)
        #expect(SeerrListsOnSearch(.init(shown: true, unchecked: [])) == SeerrListsOnSearch())
    }

    @Test func aListsNextTitlesComePageAfterPageUntilItEnds() throws {
        let first = try list("trending", [title(1), title(2)], more: true)
        var pages = SeerrListPages()
        #expect(pages.next == 2)
        #expect(pages.hasMore(after: first))
        #expect(pages.all(after: first.titles).map(\.tmdbId) == [1, 2])
        // A title TMDB lists on two pages shows once.
        try pages.took(page([title(2), title(3)], more: true))
        #expect(pages.next == 3)
        #expect(pages.hasMore(after: first))
        #expect(pages.all(after: first.titles).map(\.tmdbId) == [1, 2, 3])
        // The same number, a movie and a series: two titles.
        try pages.took(page([title(3, kind: "series")], more: false))
        #expect(!pages.hasMore(after: first))
        #expect(pages.all(after: first.titles).count == 4)
    }

    @Test func aListWithNoMoreEndsWhereItIsAndAPageNotReadIsStillToRead() throws {
        // All its titles came with it, or Seerr dropped it meanwhile: nothing to read.
        #expect(try !SeerrListPages().hasMore(after: list("custom-13", [title(1)])))
        #expect(!SeerrListPages().hasMore(after: nil))
        let more = try list("trending", [title(1)], more: true)
        // A page that couldn't be read took nothing: the same page is still the next one.
        let pages = SeerrListPages()
        #expect(pages.hasMore(after: more))
        #expect(pages.next == 2)
        #expect(pages.all(after: more.titles).map(\.tmdbId) == [1])
        // An empty page ends it too when Seerr says no page follows.
        var empty = SeerrListPages()
        try empty.took(page([], more: false))
        #expect(!empty.hasMore(after: more))
    }

    @Test func aTitleOnATileOfPostersHasItsRatingAndYearOrTheYearAlone() throws {
        let rated = try JSONDecoder().decode(SearchResult.self, from: Data(#"{"kind":"movie","tmdbId":7,"title":"Arrival","year":2016,"rating":7.6,"state":"requestable"}"#.utf8))
        #expect(rated.tilePoster.id == rated.id)
        #expect(rated.tilePoster.title == "Arrival")
        #expect(rated.tilePoster.line == rated.cardLine)
        #expect(rated.tilePoster.short == "2016")
    }

    private func lists(_ json: String) throws -> Components.Schemas.SeerrLists {
        try JSONDecoder().decode(Components.Schemas.SeerrLists.self, from: Data(json.utf8))
    }

    private let a24 = #"{"id":"studio-41077","name":"A24","logoUrl":"https://image.tmdb.org/t/p/w500/a24.png"}"#
    private let hbo = #"{"id":"network-49","name":"HBO","logoUrl":"https://image.tmdb.org/t/p/w500/hbo.png"}"#

    @Test func theStudiosThenTheNetworksAreRowsWhileSeerrHasThem() throws {
        let both = try lists(#"{"items":[],"studios":[\#(a24)],"networks":[\#(hbo)],"status":"ok"}"#)
        #expect(both.logoRows.map(\.id) == ["studios", "networks"])
        #expect(both.logoRows.map { $0.logos.map(\.name) } == [["A24"], ["HBO"]])
        // A row disabled in Seerr, and a Quai Home from before them.
        #expect(try lists(#"{"items":[],"studios":[],"networks":[\#(hbo)],"status":"ok"}"#).logoRows.map(\.id) == ["networks"])
        #expect(try lists(#"{"items":[],"status":"ok"}"#).logoRows.isEmpty)
        // Checked and hidden as the lists are.
        let chosen = SeerrListsOnSearch().checking("studios", false)
        #expect(chosen.rows(of: both.logoRows).map(\.id) == ["networks"])
        #expect(chosen.preferences.unchecked == ["studios"])
        #expect(chosen.toggled().rows(of: both.logoRows).isEmpty)
    }

    private func genres(_ json: String) throws -> SeerrGenres { try JSONDecoder().decode(SeerrGenres.self, from: Data(json.utf8)) }

    @Test func theGenresAreRowsWhileSeerrHasThem() throws {
        let both = try genres(#"{"movie":[{"id":28,"name":"Action"}],"series":[{"id":18,"name":"Drama"}]}"#).shelves
        #expect(both.map(\.id) == ["movieGenres", "seriesGenres"])
        #expect(both.map { $0.list(of: $0.genres[0]) } == ["movieGenre-28", "seriesGenre-18"])
        // A kind disabled in Seerr, and both.
        #expect(try genres(#"{"movie":[],"series":[{"id":18,"name":"Drama"}]}"#).shelves.map(\.id) == ["seriesGenres"])
        #expect(try genres(#"{"movie":[],"series":[]}"#).shelves.isEmpty)
        // Checked and hidden as the lists are.
        let chosen = SeerrListsOnSearch().checking("movieGenres", false)
        #expect(chosen.rows(of: both).map(\.id) == ["seriesGenres"])
        #expect(chosen.toggled().rows(of: both).isEmpty)
    }

    @Test @MainActor func everyGenreOfTMDBHasASymbolThatExists() {
        let movies = [28, 12, 16, 35, 80, 99, 18, 10_751, 14, 36, 27, 10_402, 9648, 10_749, 878, 10_770, 53, 10_752, 37]
        let series = [10_759, 16, 35, 80, 99, 18, 10_751, 10_762, 9648, 10_763, 10_764, 10_765, 10_766, 10_767, 10_768, 37]
        for genre in movies + series {
            let look = SeerrGenreLook.of(genre)
            #expect(look != .other, "genre \(genre) has no look")
            #expect(UIImage(systemName: look.systemImage) != nil, "\(look.systemImage) is no symbol")
        }
        // One TMDB adds.
        #expect(SeerrGenreLook.of(1) == .other)
        #expect(UIImage(systemName: SeerrGenreLook.other.systemImage) != nil)
    }

    @Test func aGenresTitlesAreByPopularityAndNotFilteredByGenre() {
        #expect(["movieGenre-28", "seriesGenre-18"].allSatisfy(SeerrListOrder.isGenre))
        #expect(!["custom-13", "studio-2", "trending"].contains(where: SeerrListOrder.isGenre))
        #expect(SeerrListOrder.seerr.label(for: "movieGenre-28") == SeerrListOrder.seerr.label(for: "popularMovies"))
        #expect(SeerrListOrder.offered(for: "movieGenre-28") == SeerrListOrder.allCases)
    }

    @Test func aLogoIsLightOnADarkScreenAndDarkOnALightOne() throws {
        let logo = try JSONDecoder().decode(SeerrLogo.self, from: Data(a24.utf8))
        #expect(logo.url(on: .dark)?.absoluteString == "https://image.tmdb.org/t/p/w500_filter(duotone,ffffff,bababa)/a24.png")
        #expect(logo.url(on: .light)?.absoluteString == "https://image.tmdb.org/t/p/w500_filter(duotone,000000,454545)/a24.png")
    }

    @Test func aStudiosTitlesAreReadFromTheFirstPage() throws {
        var pages = SeerrListPages(from: 1)
        #expect(pages.next == 1)
        // No list has them: there is still a page to read.
        #expect(pages.hasMore(after: nil))
        #expect(!pages.cameEmpty)
        try pages.took(page([title(1)], more: true))
        #expect(pages.next == 2)
        #expect(pages.hasMore(after: nil))
        try pages.took(page([title(2)], more: false))
        #expect(!pages.hasMore(after: nil))
        #expect(pages.all(after: []).map(\.tmdbId) == [1, 2])
        #expect(!pages.cameEmpty)
        // Seerr silent: nothing came, and the screen says so.
        var silent = SeerrListPages(from: 1)
        try silent.took(page([], more: false))
        #expect(silent.cameEmpty)
        var list = SeerrListPages()
        try list.took(page([], more: false))
        #expect(!list.cameEmpty)
    }

    @Test func aListSortedOrFilteredIsAskedOfQuaiHomeAndTheRestKeptHere() throws {
        var query = SeerrListQuery()
        #expect(!query.asked.isNarrowed)
        #expect(!query.hasChips)
        // The titles not in the library, and a kind: kept among those read, nothing asked again.
        query.notInLibrary = true
        query.kind = .movies
        #expect(!query.asked.isNarrowed)
        #expect(query.hasChips)
        let titles = try list("trending", [title(1, "available"), title(2, "requested"), title(3, "partial", kind: "series"), title(4), title(5, kind: "series")]).titles
        #expect(query.apply(titles) { $0.state }.map(\.tmdbId) == [2, 4])
        query.kind = .all
        #expect(query.apply(titles) { $0.state }.map(\.tmdbId) == [2, 4, 5])
        // Added since it was read: out at once.
        #expect(query.apply(titles) { _ in .available }.isEmpty)
        // An order is asked, and no chip shows it.
        query = SeerrListQuery()
        query.asked.order = .rating
        #expect(query.asked.isNarrowed)
        #expect(!query.hasChips)
        #expect(!query.isFiltered)
        query.kind = .series
        #expect(query.isFiltered)
        query.asked = .init(rating: .eight)
        #expect(query.asked.isNarrowed)
        #expect(query.hasChips)
    }

    @Test func theOrdersAListOffers() {
        #expect(SeerrListOrder.offered(for: "network-213") == [.seerr, .rating, .releaseDate, .title])
        // Nobody rated what isn't out.
        #expect(SeerrListOrder.offered(for: "upcomingMovies") == [.seerr, .releaseDate, .title])
        #expect(SeerrListOrder.allCases.map(\.asked) == [nil, .rating, .releaseDate, .title])
        #expect(SeerrListOrder.seerr.label(for: "popularMovies") != SeerrListOrder.seerr.label(for: "trending"))
        #expect(SeerrListOrder.seerr.label(for: "custom-13") == SeerrListOrder.seerr.label(for: "trending"))
        #expect(SeerrListOrder.releaseDate.label(for: "upcomingSeries") != SeerrListOrder.releaseDate.label(for: "trending"))
    }

    @Test func aListsGenresAreThoseOfItsKindsByNameEachOnce() throws {
        let genres = try JSONDecoder().decode(SeerrGenres.self, from: Data(#"{"movie":[{"id":28,"name":"Action"},{"id":27,"name":"Horror"},{"id":18,"name":"Drama"}],"series":[{"id":18,"name":"Drama"},{"id":10762,"name":"Kids"}]}"#.utf8))
        var query = SeerrListQuery()
        #expect(query.genres(of: genres, for: [.movie, .series]).map(\.name) == ["Action", "Drama", "Horror", "Kids"])
        #expect(query.genres(of: genres, for: [.series]).map(\.name) == ["Drama", "Kids"])
        // Not named, or no title read yet: none to choose.
        #expect(query.genres(of: nil, for: [.movie]).isEmpty)
        #expect(query.genres(of: genres, for: []).isEmpty)
        // Another kind keeps a genre it has, and lets go of the other's.
        query.asked.genre = genres.movie[2]
        let series = query.choosing(.series, of: genres, for: [.movie, .series])
        #expect(series.kind == .series)
        #expect(series.asked.genre?.name == "Drama")
        #expect(series.genres(of: genres, for: [.movie, .series]).map(\.name) == ["Drama", "Kids"])
        query.asked.genre = genres.movie[1]
        #expect(query.choosing(.series, of: genres, for: [.movie, .series]).asked.genre == nil)
        #expect(query.choosing(.movies, of: genres, for: [.movie, .series]).asked.genre?.name == "Horror")
    }

    @Test func aListFilteredWithNoTitleIsNotSeerrBeingSilent() throws {
        var none = SeerrListPages(from: 1)
        try none.took(page([], more: false))
        #expect(!none.unavailable)
        var silent = SeerrListPages(from: 1)
        try silent.took(JSONDecoder().decode(Components.Schemas.SeerrListPage.self, from: Data(#"{"titles":[],"more":false,"unavailable":true}"#.utf8)))
        #expect(silent.unavailable)
        #expect(!silent.hasMore(after: nil))
    }

    @Test func aQuaiHomeFromBeforeSortsAndFiltersNoList() {
        #expect(!WhatsNew.home("3.58.0", has: WhatsNew.narrowedSeerrListsHome))
        #expect(WhatsNew.home(WhatsNew.narrowedSeerrListsHome, has: WhatsNew.narrowedSeerrListsHome))
    }

    @Test func aQuaiHomeFromBeforeTheSeerrListsIsNotAskedForThem() {
        #expect(!WhatsNew.home("3.54.0", has: WhatsNew.seerrListsHome))
        #expect(WhatsNew.home(WhatsNew.seerrListsHome, has: WhatsNew.seerrListsHome))
        #expect(WhatsNew.home("preview", has: WhatsNew.seerrListsHome))
        #expect(!WhatsNew.home(nil, has: WhatsNew.seerrListsHome))
    }
}
