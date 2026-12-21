import CoreGraphics
import Testing
@testable import Quai

struct HomeTilesTests {
    private func layout(_ order: [String], hidden: [String] = [], small: [String]? = nil, boards: [[String]]? = nil) -> HomeLayout {
        HomeLayout(.init(order: order, hidden: hidden, small: small, boards: boards))
    }

    @Test func anIPhoneThatMadeNoSecondBoardHasOneAndSaysNoneInItsPreferences() {
        #expect(HomeLayout.standard.boards == [HomeTile.allCases])
        #expect(HomeLayout.standard.preferences.boards == nil)
        #expect(layout(["storage", "services"]).boards.count == 1)
    }

    @Test func itsBoardsLeftToRightATileOnceAndTheTilesNoBoardListsAtTheEndOfTheFirst() {
        let mine = layout([], boards: [["upcoming", "wanted"], ["storage", "upcoming", "aNewTile", "services"]])
        #expect(mine.boards == [[.upcoming, .wanted, .recentlyAdded, .forYou, .transfers, .trackers], [.storage, .services]])
        #expect(mine.order == mine.boards[0] + mine.boards[1])
        #expect(mine.board(of: .services) == 1)
        #expect(mine.rows(on: 1) == [[.storage], [.services]])
        #expect(mine.rows(on: 2).isEmpty)
        #expect(mine.preferences.boards == [["upcoming", "wanted", "recentlyAdded", "forYou", "transfers", "trackers"], ["storage", "services"]])
        #expect(mine.preferences.order == mine.order.map(\.rawValue))
        #expect(HomeLayout(mine.preferences) == mine)
    }

    @Test func aBoardLeftWithNoTileShownGoesItsHiddenTilesOnTheBoardBeforeIt() {
        let mine = layout([], hidden: ["trackers"], boards: [["trackers"], ["upcoming", "recentlyAdded", "wanted", "forYou", "transfers"], [], ["storage", "services"]])
        // The first board has nothing shown: its hidden tile waits on the next one.
        #expect(mine.boards.count == 2)
        #expect(mine.boards[0].prefix(2) == [.trackers, .upcoming])
        let emptied = mine.hiding(.storage).hiding(.services)
        #expect(emptied.boards.count == 1)
        #expect(emptied.boards[0].suffix(2) == [.storage, .services])
        #expect(emptied.preferences.boards == nil)
        // Put back, a tile is on the board its own was folded into.
        #expect(emptied.showing(.storage).board(of: .storage) == 0)
    }

    @Test func everyTileHiddenLeavesOneBoardToPutThemBackOn() {
        let none = HomeTile.allCases.reduce(HomeLayout.standard) { $0.hiding($1) }
        #expect(none.boards == [HomeTile.allCases])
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
