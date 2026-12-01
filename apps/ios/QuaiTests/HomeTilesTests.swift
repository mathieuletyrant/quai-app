import Testing
@testable import Quai

struct HomeTilesTests {
    private func layout(_ order: [String], hidden: [String] = []) -> HomeLayout {
        HomeLayout(.init(order: order, hidden: hidden))
    }

    @Test func withoutPreferencesTheAppsOrderEveryTileShown() {
        #expect(HomeLayout.standard.rows == [.single(.upcoming), .highlights, .single(.storage), .single(.services), .single(.trackers)])
        #expect(HomeLayout.standard.hidden.isEmpty)
    }

    @Test func theIPhonesOrderThenTheTilesItDoesntListAndNamesItDoesntKnowSkipped() {
        let mine = layout(["storage", "aNewTile", "services", "storage"])
        #expect(mine.rows == [.single(.storage), .single(.services), .single(.upcoming), .highlights, .single(.trackers)])
    }

    @Test func trackersGoesLastForAnIPhoneThatOrderedItsTilesBefore() {
        let mine = layout(["services", "upcoming", "recentlyAdded", "wanted", "storage"], hidden: ["storage"])
        #expect(mine.rows == [.single(.services), .single(.upcoming), .highlights, .single(.storage), .single(.trackers)])
        #expect(mine.shown(.single(.trackers)) == [.trackers])
        #expect(HomeTile.trackers.title == "Trackers")
        #expect(HomeLayout(rows: mine.rows, hidden: [.trackers]).preferences.hidden == ["trackers"])
    }

    @Test func recentlyAddedAndWantedShareTheRowWhereTheFirstOfThemIs() {
        let mine = layout(["wanted", "upcoming", "recentlyAdded"])
        #expect(mine.rows.first == .highlights)
        #expect(mine.rows.filter { $0 == .highlights }.count == 1)
        #expect(HomeRow.highlights.tiles == [.recentlyAdded, .wanted])
    }

    @Test func aHiddenTileLeavesItsRowAndOneHalfOfThePairStays() {
        let mine = layout([], hidden: ["upcoming", "wanted", "unknown"])
        #expect(mine.hidden == [.upcoming, .wanted])
        #expect(mine.shown(.single(.upcoming)).isEmpty)
        #expect(mine.shown(.highlights) == [.recentlyAdded])
        #expect(mine.shown(.single(.storage)) == [.storage])
    }

    @Test func keptAsEveryTileInOrderTheHiddenOnesByName() {
        let mine = HomeLayout(rows: [.single(.storage), .highlights], hidden: [.wanted, .upcoming])
        #expect(mine.preferences.order == ["storage", "recentlyAdded", "wanted"])
        #expect(mine.preferences.hidden == ["upcoming", "wanted"])
        // Read back, the tiles it didn't list follow in the app's order.
        #expect(HomeLayout(mine.preferences).rows.prefix(2) == [.single(.storage), .highlights])
    }

    @Test func theSettingsListsTheRowsShownThenTheHiddenTilesOneByOne() {
        let mine = layout([], hidden: ["wanted", "storage"])
        #expect(mine.shownRows == [.single(.upcoming), .highlights, .single(.services), .single(.trackers)])
        #expect(mine.hiddenTiles == [.wanted, .storage])
        // Hiding the pair hides both; showing one puts it back in its row.
        let both = HomeLayout.standard.hiding(.highlights)
        #expect(both.hiddenTiles == [.recentlyAdded, .wanted])
        #expect(!both.shownRows.contains(.highlights))
        #expect(both.showing(.wanted).shown(.highlights) == [.wanted])
    }

    @Test func movingAShownRowLeavesTheHiddenRowsInTheirPlace() {
        // Upcoming hidden, first row: Services, third of what's shown, moved to the top.
        let mine = layout([], hidden: ["upcoming"]).moving(from: [2], to: 0)
        #expect(mine.rows == [.single(.upcoming), .single(.services), .highlights, .single(.storage), .single(.trackers)])
        #expect(mine.shownRows.first == .single(.services))
    }

    @Test func toFixRequestsAndAlertsAreNoLongerTilesAndTheirOldNamesAreSkipped() {
        // An iPhone that ordered or hid them before they became the Home counts.
        let mine = layout(["alerts", "toFix", "storage", "requests"], hidden: ["toFix", "alerts", "wanted"])
        #expect(mine.rows == [.single(.storage), .single(.upcoming), .highlights, .single(.services), .single(.trackers)])
        #expect(mine.hidden == [.wanted])
    }
}
