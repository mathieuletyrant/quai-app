import CoreGraphics
import Testing
@testable import Quai

struct HomeTilesTests {
    private func layout(_ order: [String], hidden: [String] = [], small: [String]? = nil, boards: [[String]]? = nil) -> HomeLayout {
        HomeLayout(.init(order: order, hidden: hidden, small: small, boards: boards))
    }

    @Test func anIPhoneThatMadeNoSecondBoardHasOneAndSaysNoneInItsPreferences() {
        #expect(HomeLayout.standard.boards == [HomeTile.kinds])
        #expect(HomeLayout.standard.preferences.boards == nil)
        #expect(layout(["storage", "services"]).boards.count == 1)
    }

    @Test func itsBoardsLeftToRightATileOnceAndTheTilesNoBoardListsAtTheEndOfTheFirst() {
        let mine = layout([], boards: [["upcoming", "wanted"], ["storage", "upcoming", "aNewTile", "services"]])
        #expect(mine.boards == [[.upcoming, .wanted, .addedToLibrary, .downloaded, .forYou, .spotted, .transfers, .trackers], [.storage, .services]])
        #expect(mine.order == mine.boards[0] + mine.boards[1])
        #expect(mine.board(of: .services) == 1)
        #expect(mine.rows(on: 1) == [[.storage], [.services]])
        #expect(mine.rows(on: 2).isEmpty)
        #expect(mine.preferences.boards == [["upcoming", "wanted", "recentlyAdded", "downloaded", "forYou", "spotted", "transfers", "trackers"], ["storage", "services"]])
        #expect(mine.preferences.order == mine.order.map(\.rawValue))
        #expect(HomeLayout(mine.preferences) == mine)
    }

    @Test func aBoardLeftWithNoTileShownGoesItsHiddenTilesOnTheBoardBeforeIt() {
        let mine = layout([], hidden: ["trackers"], boards: [["trackers"], ["upcoming", "recentlyAdded", "wanted", "downloaded", "forYou", "spotted", "transfers"], [], ["storage", "services"]])
        // The first board has nothing shown: its hidden tile waits on the next one.
        #expect(mine.boards.count == 2)
        #expect(mine.boards[0].prefix(2) == [.trackers, .upcoming])
        let emptied = mine.hiding(.storage).hiding(.services)
        #expect(emptied.boards.count == 1)
        #expect(emptied.boards[0].suffix(2) == [.storage, .services])
        #expect(emptied.preferences.boards == nil)
        // Put back, a tile is on the board its own was folded into.
        #expect(emptied.adding(.storage, toBoard: 0).board(of: .storage) == 0)
    }

    @Test func everyTileHiddenLeavesOneBoardToPutThemBackOn() {
        let none = HomeTile.kinds.reduce(HomeLayout.standard) { $0.hiding($1) }
        #expect(none.boards == [HomeTile.kinds])
        #expect(none.boardsShown().isEmpty)
        #expect(none.rows().isEmpty)
    }

    @Test func aTileMovedPastTheLastBoardMakesOneAndTheBoardItEmptiesGoes() {
        let two = HomeLayout.standard.moving(.storage, toBoard: 1)
        #expect(two.boards.count == 2)
        #expect(two.boards[1] == [.storage])
        let three = two.moving(.services, toBoard: 1).moving(.trackers, toBoard: 2)
        #expect(three.boards.suffix(2) == [[.storage, .services], [.trackers]])
        // Back on the first board: the third one, empty, goes.
        #expect(three.moving(.trackers, toBoard: 0).boards.count == 2)
        // Alone on its board, a tile makes no new one; and its own board is no move.
        #expect(!three.canStartBoard(with: .trackers))
        #expect(three.canStartBoard(with: .storage))
        #expect(three.moving(.trackers, toBoard: 2) == three)
        #expect(three.moving(.trackers, toBoard: 3).boards == three.boards)
        #expect(three.moving(.trackers, toBoard: -1) == three)
    }

    @Test func aTileDroppedOnOneOfAnotherBoardComesBeforeItThere() {
        let two = HomeLayout.standard.moving(.storage, toBoard: 1).moving(.services, toBoard: 1)
        let moved = two.moving(.upcoming, to: .services)
        #expect(moved.boards[1] == [.storage, .upcoming, .services])
        #expect(moved.board(of: .upcoming) == 1)
        // The last tile of a board dropped on another: its board goes.
        let one = HomeLayout.standard.moving(.trackers, toBoard: 1).moving(.trackers, to: .upcoming)
        #expect(one.boards.count == 1)
        #expect(one.order.first == .trackers)
    }

    @Test func aSwipeLeftGoesToTheNextBoardRightToTheOneBeforeAndNowherePastTheEnds() {
        let boards = [0, 2, 3]
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -120, height: 10), from: 0, among: boards) == 2)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: 120, height: -10), from: 3, among: boards) == 2)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: 120, height: 0), from: 0, among: boards) == nil)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -120, height: 0), from: 3, among: boards) == nil)
        // Too short, as much down as across, or from a board that isn't there: none.
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -40, height: 0), from: 0, among: boards) == nil)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -120, height: 90), from: 0, among: boards) == nil)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -120, height: 0), from: 1, among: boards) == nil)
        #expect(HomeLayout.boardSwiped(to: CGSize(width: -120, height: 0), from: nil, among: []) == nil)
    }

    @Test func onlyAQuaiHomeThatKeepsBoardsLetsAnIPhoneMakeOne() {
        #expect(WhatsNew.home("3.45.0", has: WhatsNew.boardsHome))
        #expect(WhatsNew.home("v3.46.2", has: WhatsNew.boardsHome))
        #expect(!WhatsNew.home("3.44.1", has: WhatsNew.boardsHome))
        // Not read yet: none made; a build that isn't a release has it all.
        #expect(!WhatsNew.home(nil, has: WhatsNew.boardsHome))
        #expect(WhatsNew.home("preview", has: WhatsNew.boardsHome))
    }

    @Test func theHomeShowsOnlyTheBoardsWithSomethingToShow() {
        let two = HomeLayout.standard.moving(.forYou, toBoard: 1).moving(.trackers, toBoard: 1)
        #expect(two.boardsShown() == [0, 1])
        #expect(two.boardsShown { $0 != .forYou && $0 != .trackers } == [0])
        #expect(two.hiding(.forYou).boardsShown { $0 != .trackers } == [0])
    }

    @Test func withoutPreferencesTheAppsOrderEveryTileShownRecentlyAddedAndWantedSmallSideBySide() {
        #expect(HomeLayout.standard.order == HomeTile.kinds)
        #expect(HomeLayout.standard.hidden.isEmpty)
        #expect(HomeLayout.standard.rows() == [[.upcoming], [.addedToLibrary, .wanted], [.downloaded], [.forYou], [.spotted], [.storage], [.services], [.transfers], [.trackers]])
    }

    @Test func theIPhonesOrderThenTheTilesItDoesntListAndNamesItDoesntKnowSkipped() {
        let mine = layout(["storage", "aNewTile", "services", "storage"])
        #expect(mine.order == [.storage, .services, .upcoming, .addedToLibrary, .wanted, .downloaded, .forYou, .spotted, .transfers, .trackers])
    }

    @Test func twoSmallTilesInARowShareItASmallOneBeforeALargeOneStaysAloneOnItsHalf() {
        let mine = layout(["storage", "upcoming", "services", "trackers", "wanted"], small: ["storage", "services", "trackers"])
        #expect(mine.rows() == [[.storage], [.upcoming], [.services, .trackers], [.wanted], [.addedToLibrary], [.downloaded], [.forYou], [.spotted], [.transfers]])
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
        #expect(mine.rows().first == [.addedToLibrary, .wanted])
        #expect(mine.rows { $0 != .storage }.contains([.storage]) == false)
        #expect(!mine.isOn(.upcoming))
    }

    @Test func aKindHasItsViewsItsOwnFirstAndEachIsATileOfItsOwn() {
        #expect(HomeTile.kinds == [.upcoming, .addedToLibrary, .wanted, .downloaded, .forYou, .spotted, .storage, .services, .transfers, .trackers])
        #expect(HomeTile.upcomingCalendar.kind == .upcoming)
        #expect(HomeTile.upcoming.views == [.upcoming, .upcomingCalendar])
        #expect(HomeTile.transfersSpeeds.views == [.transfers, .transfersSpeeds])
        #expect(HomeTile.forYou.views == [.forYou])
        #expect(HomeTile.trackersRatio.title == "Trackers")
        #expect(HomeTile.trackersRatio.viewName == "Ratio")
        #expect(HomeTile.forYou.viewName == nil)
        #expect(HomeTile.spotted.title == "Spotted")
        #expect(HomeTile.spotted.views == [.spotted, .spottedLatest])
        #expect(HomeTile.spotted.viewName == "Posters")
        #expect(HomeTile.spottedLatest.viewName == "Latest")
        #expect(HomeTile.spottedLatest.kind == .spotted)
        // The latest title in full needs the whole width.
        #expect(HomeTile.spottedLatest.isLargeOnly)
        // Kept by a name an app from before skips.
        #expect(HomeTile.upcomingCalendar.rawValue == "upcoming:calendar")
    }

    @Test func theGalleryOffersEachViewOfAKindOrOneAloneWhileTheyDrawTheSame() {
        let standard = HomeLayout.standard
        #expect(standard.galleryViews(of: .transfers, differ: true) == [.transfers, .transfersSpeeds])
        // A Quai Home that keeps no hours: both views draw the speeds, the kind's own is offered.
        #expect(standard.galleryViews(of: .transfers, differ: false) == [.transfers])
        // The one on the Home is the one marked there, not a second one to add beside it.
        let speeds = standard.replacing(.transfers, with: .transfersSpeeds)
        #expect(speeds.galleryViews(of: .transfers, differ: false) == [.transfersSpeeds])
        // Both on the Home, from when they differed: the kind's own.
        let both = standard.adding(.transfersSpeeds, toBoard: 0)
        #expect(both.galleryViews(of: .transfers, differ: false) == [.transfers])
        // A kind with one view.
        #expect(standard.galleryViews(of: .services, differ: false) == [.services])
        // Spotted, only in a home with Spotarr: without it, no view to list.
        #expect(standard.galleryViews(of: .spotted, differ: true) == [.spotted, .spottedLatest])
        #expect(standard.galleryViews(of: .spotted, differ: true, among: { $0.kind != .spotted }).isEmpty)
    }

    @Test func theGalleryAddsATileAtTheSizeItDrawsItAndMarksThatSizeAlone() {
        let standard = HomeLayout.standard
        #expect(!standard.isOn(.transfersSpeeds, small: true))
        #expect(!standard.isOn(.transfersSpeeds, small: false))
        let small = standard.adding(.transfersSpeeds, small: true, toBoard: 0)
        #expect(small.isOn(.transfersSpeeds, small: true))
        #expect(!small.isOn(.transfersSpeeds, small: false))
        let large = standard.adding(.upcomingCalendar, small: false, toBoard: 0)
        #expect(large.isOn(.upcomingCalendar, small: false))
        #expect(large.order.last == .upcomingCalendar)
        // Already on the Home at its other size: it takes this one, where it is.
        let resized = standard.adding(.upcoming, small: true, toBoard: 0)
        #expect(resized.order == standard.order)
        #expect(resized.isOn(.upcoming, small: true))
        // A tile small before any choice, added large.
        let wanted = standard.hiding(.wanted).adding(.wanted, small: false, toBoard: 0)
        #expect(wanted.isOn(.wanted, small: false))
        // A view that needs the whole width is large, whatever is asked.
        let trend = standard.adding(.storageTrend, small: true, toBoard: 0)
        #expect(trend.isOn(.storageTrend, small: false))
        // Hidden, it is at neither size.
        #expect(!standard.hiding(.upcoming).isOn(.upcoming, small: false))
    }

    @Test func aTilesMenuOffersItsViewAndThoseOfItsKindNotOnTheHome() {
        let standard = HomeLayout.standard
        #expect(standard.menuViews(of: .storage, differ: true) == [.storage, .storageTrend, .storageFills])
        // Shown as another view, that one is the tile's: the kind's own is offered again.
        let calendar = standard.replacing(.upcoming, with: .upcomingCalendar)
        #expect(calendar.menuViews(of: .upcomingCalendar, differ: true) == [.upcoming, .upcomingCalendar])
        // A view on the Home elsewhere isn't offered: with both there, no choice is left.
        let both = standard.adding(.upcomingCalendar, toBoard: 0)
        #expect(both.menuViews(of: .upcoming, differ: true).isEmpty)
        #expect(standard.adding(.storageTrend, toBoard: 0).menuViews(of: .storage, differ: true) == [.storage, .storageFills])
        // Views that draw the same now, or a kind with one view: no choice.
        #expect(standard.menuViews(of: .transfers, differ: false).isEmpty)
        #expect(standard.menuViews(of: .forYou, differ: true).isEmpty)
    }

    @Test func anotherViewIsOnTheHomeOnlyOnceAddedAtTheEndOfTheBoardAskedFor() {
        let standard = HomeLayout.standard
        #expect(!standard.isOn(.upcomingCalendar))
        let added = standard.adding(.upcomingCalendar, toBoard: 0)
        #expect(added.boards == [HomeTile.kinds + [.upcomingCalendar]])
        #expect(added.isOn(.upcoming))
        #expect(added.isOn(.upcomingCalendar))
        // Already there: not twice. A board that isn't there: the first.
        #expect(added.adding(.upcomingCalendar, toBoard: 0) == added)
        #expect(standard.adding(.trackersRatio, toBoard: 7).order.last == .trackersRatio)
        #expect(added.preferences.order.last == "upcoming:calendar")
        #expect(HomeLayout(added.preferences) == added)
        // From the new board's page, while the Home is edited: the tile makes that board, and the next one goes there too.
        let made = standard.adding(.upcomingCalendar, toBoard: 1)
        #expect(made.boards == [HomeTile.kinds, [.upcomingCalendar]])
        #expect(made.adding(.trackersRatio, toBoard: 1).boards[1] == [.upcomingCalendar, .trackersRatio])
        #expect(made.adding(.storage, toBoard: 1) == made)
        // On the second board, beside its kind on the first.
        let two = standard.moving(.storage, toBoard: 1).adding(.upcomingCalendar, toBoard: 1)
        #expect(two.boards[1] == [.storage, .upcomingCalendar])
    }

    @Test func removedAnotherViewLeavesItsBoardAndAKindStaysHiddenWhereItWas() {
        let standard = HomeLayout.standard
        #expect(standard.adding(.upcomingCalendar, toBoard: 0).hiding(.upcomingCalendar) == standard)
        let without = standard.hiding(.storage)
        #expect(without.order == HomeTile.kinds)
        #expect(!without.isOn(.storage))
        // Added again from the gallery: at the end of the board on screen.
        let back = without.adding(.storage, toBoard: 0)
        #expect(back.isOn(.storage))
        #expect(back.order.last == .storage)
    }

    @Test func shownAsAnotherViewATileGivesItItsPlaceAndItsSize() {
        let standard = HomeLayout.standard
        let calendar = standard.replacing(.upcoming, with: .upcomingCalendar)
        #expect(calendar.rows().first == [.upcomingCalendar])
        #expect(!calendar.isOn(.upcoming))
        #expect(calendar.replacing(.upcomingCalendar, with: .upcoming) == standard)
        #expect(standard.resizing(.trackers).replacing(.trackers, with: .trackersRatio).isSmall(.trackersRatio))
        #expect(!standard.replacing(.trackers, with: .trackersRatio).isSmall(.trackersRatio))
        // A tile that isn't on the Home is shown as nothing.
        let hidden = standard.hiding(.upcoming)
        #expect(hidden.replacing(.upcoming, with: .upcomingCalendar) == hidden)
        #expect(standard.replacing(.upcoming, with: .upcoming) == standard)
    }

    @Test func aServiceTileIsAViewOfServicesAlwaysSmallAndOfferedOnlyForAServiceTheHomeHas() {
        let standard = HomeLayout.standard
        #expect(HomeTile.radarr.service == "radarr")
        #expect(HomeTile.services.service == nil)
        #expect(HomeTile.radarr.kind == .services)
        #expect(HomeTile.radarr.viewName == "Radarr")
        #expect(HomeTile.services.viewName == "All")
        #expect(HomeTile.services.views.first == .services)
        #expect(HomeTile.services.views.count == 18)
        // Not a kind: on the Home only once added.
        #expect(!HomeTile.kinds.contains(.radarr))
        #expect(!standard.isOn(.radarr))
        // Small whatever the preferences say, and never resized.
        let added = standard.adding(.radarr, small: true, toBoard: 0)
        #expect(added.isOn(.radarr, small: true))
        #expect(added.resizing(.radarr) == added)
        #expect(standard.adding(.radarr, small: false, toBoard: 0).isSmall(.radarr))
        #expect(!HomeTile.radarr.resizes)
        #expect(HomeTile.services.resizes)
        #expect(!HomeTile.storageTrend.resizes)
        // Kept by name, and read back.
        #expect(added.preferences.order.last == "services:radarr")
        #expect(HomeLayout(added.preferences) == added)
        // The gallery and a tile's menu offer the services the home has, and no other.
        let has: (HomeTile) -> Bool = { $0.service == nil || $0 == .radarr || $0 == .seerr }
        #expect(standard.galleryViews(of: .services, differ: true, among: has) == [.services, .radarr, .seerr])
        #expect(standard.menuViews(of: .services, differ: true, among: has) == [.services, .radarr, .seerr])
        #expect(added.menuViews(of: .services, differ: true, among: has) == [.services, .seerr])
        // A home with one service only still has its tile to offer; with none read yet, the Services tile alone, so no menu.
        #expect(standard.menuViews(of: .services, differ: true, among: { $0.service == nil }).isEmpty)
        // Shown as the Services tile again, it takes its place, small as it was.
        let back = added.replacing(.radarr, with: .seerr)
        #expect(back.isOn(.seerr) && !back.isOn(.radarr) && back.isSmall(.seerr))
    }

    @Test func aViewThatNeedsTheWholeWidthIsNeverSmall() {
        let standard = HomeLayout.standard
        #expect(HomeTile.storageTrend.isLargeOnly)
        #expect(HomeTile.storage.views == [.storage, .storageTrend, .storageFills])
        #expect(!HomeTile.storageFills.isLargeOnly)
        let added = standard.adding(.storageTrend, toBoard: 0)
        #expect(added.resizing(.storageTrend) == added)
        // In place of a small Storage tile, it is large; back as now, it stays so.
        let trend = standard.resizing(.storage).replacing(.storage, with: .storageTrend)
        #expect(!trend.isSmall(.storageTrend))
        #expect(trend.preferences.small?.contains("storage:trend") == false)
        // Kept small by an app that knew no better: large all the same.
        #expect(!layout(["storage:trend"], small: ["storage:trend"]).isSmall(.storageTrend))
    }

    @Test func theViewsChosenBeforeEachWasATileBecomeThatViewsTile() {
        let standard = HomeLayout.standard
        let kept = standard.keeping(upcomingShownAs: "calendar", trackersShownAs: "ratio")
        #expect(kept.isOn(.upcomingCalendar))
        #expect(kept.isOn(.trackersRatio))
        #expect(!kept.isOn(.upcoming))
        #expect(!kept.isOn(.trackers))
        #expect(kept.order.first == .upcomingCalendar)
        // The views a tile had at first, or none chosen: as it is.
        #expect(standard.keeping(upcomingShownAs: "list", trackersShownAs: "downloads") == standard)
        #expect(standard.keeping(upcomingShownAs: nil, trackersShownAs: nil) == standard)
    }

    @Test func movingATileTakesThePlaceItIsDroppedOn() {
        let standard = HomeLayout.standard
        #expect(standard.moving(.trackers, to: .upcoming).order.prefix(2) == [.trackers, .upcoming])
        #expect(standard.moving(.upcoming, to: .storage).order.prefix(7) == [.addedToLibrary, .wanted, .downloaded, .forYou, .spotted, .storage, .upcoming])
        #expect(standard.moving(.upcoming, to: .upcoming) == standard)
    }

    @Test func resizingHidingAndShowingAreKeptAsPreferences() {
        let mine = HomeLayout.standard.resizing(.storage).resizing(.wanted).hiding(.trackers)
        #expect(mine.isSmall(.storage))
        #expect(!mine.isSmall(.wanted))
        #expect(mine.preferences.small == ["recentlyAdded", "storage"])
        #expect(mine.preferences.hidden == ["trackers"])
        #expect(HomeLayout(mine.preferences) == mine)
        #expect(mine.adding(.trackers, toBoard: 0).hidden.isEmpty)
    }

    @Test func anIPhoneThatChoseNoSizeYetKeepsRecentlyAddedAndWantedSmall() {
        // Kept by an app before sizes: no `small`.
        let before = layout(["services", "wanted", "recentlyAdded"], hidden: ["storage"])
        #expect(before.small == HomeLayout.defaultSmall)
        #expect(before.rows().prefix(2) == [[.services], [.wanted, .addedToLibrary]])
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
