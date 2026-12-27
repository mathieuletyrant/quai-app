import Foundation
import Testing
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
        let unchecked = untouched.checking(lists[1], false)
        #expect(unchecked.rows(of: lists).map(\.id) == ["trending", "custom-13"])
        let hidden = unchecked.toggled()
        #expect(!hidden.shown)
        #expect(hidden.rows(of: lists).isEmpty)
        #expect(hidden.toggled() == unchecked)
        // Checked again; checking one that is, or unchecking one that isn't, changes nothing.
        #expect(unchecked.checking(lists[1], true) == untouched)
        #expect(untouched.checking(lists[0], true) == untouched)
        #expect(unchecked.checking(lists[1], false) == unchecked)
        // A list new in Seerr comes checked; one gone from Seerr leaves no row.
        let newer = try lists + [list("custom-20", [])]
        #expect(unchecked.rows(of: newer).map(\.id) == ["trending", "custom-13", "custom-20"])
        #expect(unchecked.rows(of: []).isEmpty)
    }

    @Test func theSearchTabsChoiceIsKeptInTheIPhonesPreferences() throws {
        let lists = try [list("trending", []), list("custom-13", [])]
        let chosen = SeerrListsOnSearch().checking(lists[1], false).checking(lists[0], false).toggled()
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

    @Test func aQuaiHomeFromBeforeTheSeerrListsIsNotAskedForThem() {
        #expect(!WhatsNew.home("3.54.0", has: WhatsNew.seerrListsHome))
        #expect(WhatsNew.home(WhatsNew.seerrListsHome, has: WhatsNew.seerrListsHome))
        #expect(WhatsNew.home("preview", has: WhatsNew.seerrListsHome))
        #expect(!WhatsNew.home(nil, has: WhatsNew.seerrListsHome))
    }
}
