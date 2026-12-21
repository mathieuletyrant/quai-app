import Testing
@testable import Quai

struct HomeTilesTests {
    private func layout(_ order: [String], hidden: [String] = [], small: [String]? = nil) -> HomeLayout {
        HomeLayout(.init(order: order, hidden: hidden, small: small))
    }

    @Test func withoutPreferencesTheAppsOrderEveryTileShownRecentlyAddedAndWantedSmallSideBySide() {
        #expect(HomeLayout.standard.order == HomeTile.allCases)
        #expect(HomeLayout.standard.hidden.isEmpty)
        #expect(HomeLayout.standard.rows() == [[.upcoming], [.recentlyAdded, .wanted], [.forYou], [.storage], [.services], [.transfers], [.trackers]])
    }

    @Test func theIPhonesOrderThenTheTilesItDoesntListAndNamesItDoesntKnowSkipped() {
        let mine = layout(["storage", "aNewTile", "services", "storage"])
        #expect(mine.order == [.storage, .services, .upcoming, .recentlyAdded, .wanted, .forYou, .transfers, .trackers])
    }

    @Test func twoSmallTilesInARowShareItASmallOneBeforeALargeOneStaysAloneOnItsHalf() {
        let mine = layout(["storage", "upcoming", "services", "trackers", "wanted"], small: ["storage", "services", "trackers"])
        #expect(mine.rows() == [[.storage], [.upcoming], [.services, .trackers], [.wanted], [.recentlyAdded], [.forYou], [.transfers]])
        #expect(mine.isSmall(.storage))
        #expect(!mine.isSmall(.wanted))
    }

    @Test func threeSmallTilesInARowMakeAPairThenOneAlone() {
        let mine = layout(["storage", "services", "trackers"], small: ["storage", "services", "trackers"])
        #expect(mine.rows().prefix(2) == [[.storage, .services], [.trackers]])
    }

    @Test func aTileHiddenOrWithNothingToShowLeavesNoHole() {
        let mine = layout(["recentlyAdded", "upcoming", "wanted"], hidden: ["upcoming", "unknown"])
        #expect(mine.hidden == [.upcoming])
        #expect(mine.rows().first == [.recentlyAdded, .wanted])
        #expect(mine.rows { $0 != .storage }.contains([.storage]) == false)
        #expect(mine.hiddenTiles == [.upcoming])
    }

    @Test func movingATileTakesThePlaceItIsDroppedOn() {
        let standard = HomeLayout.standard
        #expect(standard.moving(.trackers, to: .upcoming).order.prefix(2) == [.trackers, .upcoming])
        #expect(standard.moving(.upcoming, to: .storage).order.prefix(5) == [.recentlyAdded, .wanted, .forYou, .storage, .upcoming])
        #expect(standard.moving(.upcoming, to: .upcoming) == standard)
    }

    @Test func resizingHidingAndShowingAreKeptAsPreferences() {
        let mine = HomeLayout.standard.resizing(.storage).resizing(.wanted).hiding(.trackers)
        #expect(mine.isSmall(.storage))
        #expect(!mine.isSmall(.wanted))
        #expect(mine.preferences.small == ["recentlyAdded", "storage"])
        #expect(mine.preferences.hidden == ["trackers"])
        #expect(HomeLayout(mine.preferences) == mine)
        #expect(mine.showing(.trackers).hidden.isEmpty)
    }

    @Test func anIPhoneThatChoseNoSizeYetKeepsRecentlyAddedAndWantedSmall() {
        // Kept by an app before sizes: no `small`.
        let before = layout(["services", "wanted", "recentlyAdded"], hidden: ["storage"])
        #expect(before.small == HomeLayout.defaultSmall)
        #expect(before.rows().prefix(2) == [[.services], [.wanted, .recentlyAdded]])
        // One that chose every tile large says so with an empty list.
        #expect(layout([], small: []).small.isEmpty)
    }

    @Test func toFixRequestsAlertsAndTheVpnAreNoLongerTilesToArrangeAndTheirOldNamesAreSkipped() {
        let mine = layout(["vpn", "alerts", "toFix", "storage", "requests"], hidden: ["toFix", "alerts", "wanted"], small: ["alerts", "vpn"])
        #expect(mine.order.first == .storage)
        #expect(mine.hidden == [.wanted])
        #expect(mine.small.isEmpty)
    }
}
