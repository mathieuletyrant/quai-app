import CoreGraphics
import Testing
@testable import Quai

struct HomeTilesTests {
    private func layout(
        _ order: [String], hidden: [String] = [], small: [String]? = nil, extraLarge: [String]? = nil, boards: [[String]]? = nil
    ) -> HomeLayout {
        HomeLayout(.init(order: order, hidden: hidden, small: small, extraLarge: extraLarge, boards: boards))
    }

    @Test func anIPhoneThatMadeNoSecondBoardHasOneAndSaysNoneInItsPreferences() {
        #expect(HomeLayout.standard.boards == [HomeTile.kinds])
        #expect(HomeLayout.standard.preferences.boards == nil)
        #expect(layout(["storage", "services"]).boards.count == 1)
    }

    @Test func itsBoardsLeftToRightATileOnceAndTheTilesNoBoardListsAtTheEndOfTheFirst() {
        let mine = layout([], boards: [["upcoming", "wanted"], ["storage", "upcoming", "aNewTile", "services"]])
        #expect(mine.boards == [[.upcoming, .wanted, .addedToLibrary, .downloaded, .seerrLists, .spotted, .transfers, .trackers], [.storage, .services]])
        #expect(mine.order == mine.boards[0] + mine.boards[1])
        #expect(mine.board(of: .services) == 1)
        #expect(mine.rows(on: 1) == [[.storage], [.services]])
        #expect(mine.rows(on: 2).isEmpty)
        #expect(mine.preferences.boards == [["upcoming", "wanted", "recentlyAdded", "downloaded", "seerr", "spotted", "transfers", "trackers"], ["storage", "services"]])
        #expect(mine.preferences.order == mine.order.map(\.rawValue))
        #expect(HomeLayout(mine.preferences) == mine)
    }

    @Test func aBoardLeftWithNoTileShownGoesItsHiddenTilesOnTheBoardBeforeIt() {
        let mine = layout([], hidden: ["trackers"], boards: [["trackers"], ["upcoming", "recentlyAdded", "wanted", "downloaded", "seerr", "spotted", "transfers"], [], ["storage", "services"]])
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
        let two = HomeLayout.standard.moving(.seerrLists, toBoard: 1).moving(.trackers, toBoard: 1)
        #expect(two.boardsShown() == [0, 1])
        #expect(two.boardsShown { $0 != .seerrLists && $0 != .trackers } == [0])
        #expect(two.hiding(.seerrLists).boardsShown { $0 != .trackers } == [0])
    }

    @Test func withoutPreferencesTheAppsOrderEveryTileShownRecentlyAddedAndWantedSmallSideBySide() {
        #expect(HomeLayout.standard.order == HomeTile.kinds)
        #expect(HomeLayout.standard.hidden.isEmpty)
        #expect(HomeLayout.standard.rows() == [[.upcoming], [.addedToLibrary, .wanted], [.downloaded], [.seerrLists], [.spotted], [.storage], [.services], [.transfers], [.trackers]])
    }

    @Test func theIPhonesOrderThenTheTilesItDoesntListAndNamesItDoesntKnowSkipped() {
        let mine = layout(["storage", "aNewTile", "services", "storage"])
        #expect(mine.order == [.storage, .services, .upcoming, .addedToLibrary, .wanted, .downloaded, .seerrLists, .spotted, .transfers, .trackers])
    }

    @Test func twoSmallTilesInARowShareItASmallOneBeforeALargeOneStaysAloneOnItsHalf() {
        let mine = layout(["storage", "upcoming", "services", "trackers", "wanted"], small: ["storage", "services", "trackers"])
        #expect(mine.rows() == [[.storage], [.upcoming], [.services, .trackers], [.wanted], [.addedToLibrary], [.downloaded], [.seerrLists], [.spotted], [.transfers]])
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
        #expect(HomeTile.kinds == [.upcoming, .addedToLibrary, .wanted, .downloaded, .seerrLists, .spotted, .storage, .services, .transfers, .trackers])
        #expect(HomeTile.upcomingCalendar.kind == .upcoming)
        #expect(HomeTile.upcoming.views == [.upcoming, .upcomingCalendar])
        #expect(HomeTile.transfersSpeeds.views == [.transfers, .transfersSpeeds])
        #expect(HomeTile.seerrLists.views == [.seerrLists])
        #expect(HomeTile.trackersRatio.title == "Trackers")
        #expect(HomeTile.trackersRatio.viewName == "Ratio")
        #expect(HomeTile.seerrLists.viewName == nil)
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
        #expect(!standard.isOn(.transfersSpeeds, size: .small))
        #expect(!standard.isOn(.transfersSpeeds, size: .large))
        let small = standard.adding(.transfersSpeeds, size: .small, toBoard: 0)
        #expect(small.isOn(.transfersSpeeds, size: .small))
        #expect(!small.isOn(.transfersSpeeds, size: .large))
        let large = standard.adding(.upcomingCalendar, size: .large, toBoard: 0)
        #expect(large.isOn(.upcomingCalendar, size: .large))
        #expect(large.order.last == .upcomingCalendar)
        // Already on the Home at its other size: it takes this one, where it is.
        let resized = standard.adding(.upcoming, size: .small, toBoard: 0)
        #expect(resized.order == standard.order)
        #expect(resized.isOn(.upcoming, size: .small))
        // A tile small before any choice, added large.
        let wanted = standard.hiding(.wanted).adding(.wanted, size: .large, toBoard: 0)
        #expect(wanted.isOn(.wanted, size: .large))
        // A view that needs the whole width is large, whatever is asked.
        let trend = standard.adding(.storageTrend, size: .small, toBoard: 0)
        #expect(trend.isOn(.storageTrend, size: .large))
        // Hidden, it is at neither size.
        #expect(!standard.hiding(.upcoming).isOn(.upcoming, size: .large))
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
        #expect(standard.menuViews(of: .seerrLists, differ: true).isEmpty)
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
        #expect(standard.sizing(.trackers, .small).replacing(.trackers, with: .trackersRatio).isSmall(.trackersRatio))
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
        #expect(HomeTile.services.views.count == 20)
        // Not a kind: on the Home only once added.
        #expect(!HomeTile.kinds.contains(.radarr))
        #expect(!standard.isOn(.radarr))
        // Small whatever the preferences say, and never resized.
        let added = standard.adding(.radarr, size: .small, toBoard: 0)
        #expect(added.isOn(.radarr, size: .small))
        #expect(added.sizing(.radarr, .large) == added)
        #expect(standard.adding(.radarr, size: .large, toBoard: 0).isSmall(.radarr))
        #expect(HomeTile.radarr.sizes == [.small])
        #expect(HomeTile.services.sizes == [.small, .large])
        #expect(HomeTile.storageTrend.sizes == [.large])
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

    @Test func aDownloadClientsNextInstanceHasATileOfItsOwn() {
        let second = HomeTile.instance("qbittorrent-2")
        #expect(second.service == "qbittorrent-2")
        #expect(second.kind == .services && second.isSmallOnly && second.isOtherView)
        #expect(second.viewName == "qBittorrent 2")
        #expect(second.viewSymbol == HomeTile.qbittorrent.viewSymbol)
        // Kept by name, and read back; a first's number, or a service the app doesn't know, is no tile.
        let added = HomeLayout.standard.adding(second, size: .small, toBoard: 0)
        #expect(added.preferences.order.last == "services:qbittorrent-2")
        #expect(HomeLayout(added.preferences) == added)
        #expect(["services:qbittorrent-1", "services:qbittorrent-", "services:qbittorrent-two", "services:unknown-2", "services:-2", "services:"].compactMap(HomeTile.init(rawValue:)).isEmpty)
        // Removed, it is remembered nowhere: added again as any other view.
        #expect(added.hiding(second) == .standard)
        // Offered after the first, only while the home has it.
        let has: (HomeTile) -> Bool = { [.services, .qbittorrent, .deluge, second].contains($0) }
        #expect(HomeLayout.standard.galleryViews(of: .services, differ: true, instances: [second], among: has) == [.services, .qbittorrent, second, .deluge])
        #expect(HomeLayout.standard.menuViews(of: .services, differ: true, instances: [second], among: has) == [.services, .qbittorrent, second, .deluge])
        #expect(HomeTile.transfers.views(with: [second]) == HomeTile.transfers.views)
    }

    @Test func machineIsInTheGalleryAndOnNoHomeUntilAdded() {
        let standard = HomeLayout.standard
        #expect(!HomeTile.kinds.contains(.machine))
        #expect(HomeTile.galleryKinds == HomeTile.kinds + [.machine])
        #expect(!standard.isOn(.machine))
        #expect(standard.galleryViews(of: .machine, differ: true) == [.machine])
        #expect(standard.galleryViews(of: .machine, differ: true, among: { $0 != .machine }).isEmpty)
        #expect(HomeTile.machine.sizes == [.small, .large])
        // Kept by name, and gone from its board once removed.
        let added = standard.adding(.machine, size: .small, toBoard: 0)
        #expect(added.isOn(.machine, size: .small))
        #expect(added.preferences.order.last == "machine")
        #expect(HomeLayout(added.preferences) == added)
        #expect(added.hiding(.machine) == standard)
    }

    @Test func whatIsTakenOffATileIsKeptByNameAndTheLastOneShownStays() {
        let names = ["cpu", "memory", "network"]
        let machine = HomeLayout.standard.adding(.machine, toBoard: 0)
        #expect(machine.preferences.notShown == nil)
        let two = machine.toggling("network", among: names, on: .machine)
        #expect(two.notShown == [.machine: ["network"]])
        #expect(two.preferences.notShown == [.init(tile: "machine", names: ["network"])])
        #expect(HomeLayout(two.preferences) == two)
        #expect(two.toggling("network", among: names, on: .machine) == machine)
        let one = two.toggling("cpu", among: names, on: .machine)
        #expect(one.toggling("memory", among: names, on: .machine) == one)
        // A name it can't show now: nothing to take off.
        #expect(machine.toggling("temperature", among: names, on: .machine) == machine)
        // Removed from the Home, it comes back with all it has.
        #expect(two.hiding(.machine).notShown.isEmpty)
        let trackers = HomeLayout.standard.toggling("tracker-a", among: ["tracker-a", "tracker-b"], on: .trackers)
        #expect(trackers.hiding(.trackers).adding(.trackers, toBoard: 0).notShown.isEmpty)
    }

    @Test func whatComesLaterIsShownAndWhatIsGoneForNowStaysOff() {
        let off: Set = ["tracker-a", "tracker-gone"]
        #expect(["tracker-a", "tracker-b", "tracker-new"].chosen(without: off, by: \.self) == ["tracker-b", "tracker-new"])
        // All it kept is gone from the home: all the others, never an empty tile.
        #expect(["tracker-a"].chosen(without: off, by: \.self) == ["tracker-a"])
        #expect([String]().chosen(without: off, by: \.self).isEmpty)
        let kept = HomeLayout.standard.toggling("tracker-gone", among: ["tracker-gone", "tracker-b"], on: .trackers)
        let next = kept.toggling("tracker-a", among: ["tracker-a", "tracker-b"], on: .trackers)
        #expect(next.notShown == [.trackers: ["tracker-gone", "tracker-a"]])
    }

    @Test func anotherViewOfATileKeepsWhatWasTakenOffIt() {
        let kept = HomeLayout.standard.toggling("tracker-a", among: ["tracker-a", "tracker-b"], on: .trackers)
        #expect(kept.replacing(.trackers, with: .trackersRatio).notShown[.trackersRatio] == ["tracker-a"])
        #expect(kept.sizing(.trackers, .small).moving(.trackers, toBoard: 1).notShown == kept.notShown)
    }

    @Test func aChangeToATileInItsPlaceIsTheLayoutsOwn() {
        let standard = HomeLayout.standard
        #expect(standard.edited(.toggle(.trackers, "a", among: ["a", "b"])) == standard.toggling("a", among: ["a", "b"], on: .trackers))
        #expect(standard.edited(.hide(.trackers)) == standard.hiding(.trackers))
        #expect(standard.edited(.gallery) == standard)
    }

    @Test func onlyAQuaiHomeThatKeepsTheChoicesOffersThem() {
        #expect(WhatsNew.home("3.57.0", has: WhatsNew.tileChoicesHome))
        #expect(!WhatsNew.home("3.56.1", has: WhatsNew.tileChoicesHome))
        #expect(!WhatsNew.home(nil, has: WhatsNew.tileChoicesHome))
    }

    @Test func aViewThatNeedsTheWholeWidthIsNeverSmall() {
        let standard = HomeLayout.standard
        #expect(HomeTile.storageTrend.isLargeOnly)
        #expect(HomeTile.storage.views == [.storage, .storageTrend, .storageFills])
        #expect(!HomeTile.storageFills.isLargeOnly)
        let added = standard.adding(.storageTrend, toBoard: 0)
        #expect(added.sizing(.storageTrend, .small) == added)
        // In place of a small Storage tile, it is large; back as now, it stays so.
        let trend = standard.sizing(.storage, .small).replacing(.storage, with: .storageTrend)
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
        #expect(standard.moving(.upcoming, to: .storage).order.prefix(7) == [.addedToLibrary, .wanted, .downloaded, .seerrLists, .spotted, .storage, .upcoming])
        #expect(standard.moving(.upcoming, to: .upcoming) == standard)
    }

    @Test func resizingHidingAndShowingAreKeptAsPreferences() {
        let mine = HomeLayout.standard.sizing(.storage, .small).sizing(.wanted, .large).hiding(.trackers)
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

    @Test func aSeerrListHasATileOfItsOwnKeptByTheListsId() {
        let trending = HomeTile.seerrList("trending")
        #expect(trending.rawValue == "seerr:trending")
        #expect(HomeTile(rawValue: "seerr:custom-13") == .seerrList("custom-13"))
        #expect(HomeTile(rawValue: "seerr") == .seerrLists)
        // No list named, or a name the app doesn't know: no tile.
        #expect(HomeTile(rawValue: "seerr:") == nil)
        #expect(HomeTile(rawValue: "aNewTile") == nil)
        #expect(HomeTile(rawValue: "services:seerr") == .seerr)
        #expect(trending.seerrListId == "trending")
        #expect(HomeTile.seerr.seerrListId == nil)
        #expect(trending.kind == .seerrLists)
        #expect(trending.title == "Seerr")
        #expect(trending.viewSymbol == "sparkles")
        #expect(HomeTile.forYou.viewSymbol == "sparkles")
        // Not a kind: on the Home only once added, and gone when removed. The app knows none by itself.
        #expect(trending.isOtherView)
        #expect(!HomeTile.allCases.contains(trending))
        let added = HomeLayout.standard.adding(trending, size: .small, toBoard: 0)
        #expect(added.isOn(trending, size: .small))
        #expect(added.preferences.order.last == "seerr:trending")
        #expect(added.preferences.small?.last == "seerr:trending")
        #expect(HomeLayout(added.preferences) == added)
        #expect(!added.hiding(trending).order.contains(trending))
        // Shown as another Seerr list: that one takes its place and its size.
        let popular = added.replacing(trending, with: .seerrList("popularMovies"))
        #expect(popular.order.last == .seerrList("popularMovies"))
        #expect(popular.isOn(.seerrList("popularMovies"), size: .small))
        #expect(!popular.isOn(trending))
    }

    @Test func forYouIsATileOfItsOwnOffTheHomeUntilAdded() {
        #expect(!HomeTile.kinds.contains(.forYou))
        #expect(HomeTile.forYou.isOtherView)
        #expect(HomeTile.forYou.title == "For you")
        #expect(HomeTile.forYou.kind == .forYou)
        #expect(!HomeLayout.standard.isOn(.forYou))
        let added = HomeLayout.standard.adding(.forYou, toBoard: 0)
        #expect(added.isOn(.forYou))
        #expect(HomeLayout(added.preferences) == added)
        #expect(!added.hiding(.forYou).order.contains(.forYou))
    }

    @Test func aHomeArrangedBeforeTheSeerrListsHasThemInForYousPlace() {
        // Shown, at the size For you was.
        let mine = layout(["storage", "forYou", "upcoming"], small: ["forYou", "storage"])
        #expect(mine.order.prefix(3) == [.storage, .seerrLists, .upcoming])
        #expect(!mine.order.contains(.forYou))
        #expect(mine.isOn(.seerrLists, size: .small))
        // Hidden, where For you was hidden.
        let hidden = layout(["forYou", "storage"], hidden: ["forYou"])
        #expect(hidden.order.first == .seerrLists)
        #expect(hidden.hidden == [.seerrLists])
        // On its board.
        let boards = layout([], boards: [["upcoming"], ["forYou", "storage"]])
        #expect(boards.boards[1] == [.seerrLists, .storage])
        // A Home that chose since keeps For you where it put it back.
        let chose = layout(["seerr", "forYou", "storage"], hidden: ["seerr"])
        #expect(chose.isOn(.forYou))
        #expect(chose.order.prefix(2) == [.seerrLists, .forYou])
        let list = layout(["seerr:trending", "forYou"])
        #expect(list.isOn(.forYou))
        #expect(list.order.prefix(2) == [.seerrList("trending"), .forYou])
        // Once saved, read back as it is.
        #expect(HomeLayout(mine.preferences) == mine)
    }

    @Test func theHomesFirstSeerrListTakesTheirPlaceUntilTheIPhoneChooses() {
        let standard = HomeLayout.standard
        let trending = HomeTile.seerrList("trending")
        let placed = standard.placing(firstSeerrList: "trending")
        #expect(placed.shown == standard.shown.map { $0 == .seerrLists ? trending : $0 })
        #expect(!placed.isOn(.seerrLists))
        #expect(placed.isOn(trending, size: .large))
        // At the place's size.
        #expect(standard.sizing(.seerrLists, .small).placing(firstSeerrList: "trending").isOn(trending, size: .small))
        // A home without a Seerr list: as it is.
        #expect(standard.placing(firstSeerrList: nil) == standard)
        // The place hidden: no list comes back by itself.
        let hidden = standard.hiding(.seerrLists)
        #expect(hidden.placing(firstSeerrList: "trending") == hidden)
        // That list already on the Home: once, where the iPhone put it.
        let already = standard.adding(trending, toBoard: 0).placing(firstSeerrList: "trending")
        #expect(already.shown.filter { $0 == trending }.count == 1)
        #expect(already.order.last == trending)
        #expect(!already.isOn(.seerrLists))
        // Placed, it stays the iPhone's: removed, or Seerr's first list another one, nothing takes the place again.
        let saved = HomeLayout(placed.preferences)
        #expect(saved == placed)
        #expect(saved.placing(firstSeerrList: "popularMovies") == saved)
        let removed = HomeLayout(saved.hiding(trending).preferences)
        #expect(removed.placing(firstSeerrList: "trending") == removed)
        #expect(!removed.isOn(trending))
    }

    @Test func theFirstSeerrListWhereTheirPlaceIsHeldIsNotKeptAsAChoice() {
        let standard = HomeLayout.standard
        let trending = HomeTile.seerrList("trending")
        let placed = standard.placing(firstSeerrList: "trending")
        // Untouched, or arranged elsewhere: their place is held again, so Seerr's next first list takes it.
        #expect(placed.holdingPlace(ofFirstSeerrList: "trending") == standard)
        let elsewhere = placed.sizing(.storage, .small)
        #expect(elsewhere.holdingPlace(ofFirstSeerrList: "trending") == standard.sizing(.storage, .small))
        // Its size is the place's: small, extra large.
        let sized = placed.sizing(trending, .extraLarge).holdingPlace(ofFirstSeerrList: "trending")
        #expect(sized.size(of: .seerrLists) == .extraLarge)
        #expect(sized.placing(firstSeerrList: "popularMovies").isOn(.seerrList("popularMovies"), size: .extraLarge))
        // Shown as another list, or removed: this iPhone chose, kept as it is.
        let other = placed.replacing(trending, with: .seerrList("popularMovies"))
        #expect(other.holdingPlace(ofFirstSeerrList: "trending") == other)
        let removed = placed.hiding(trending)
        #expect(removed.holdingPlace(ofFirstSeerrList: "trending") == removed)
        // A home without a Seerr list, or a Home that never had their place taken.
        #expect(placed.holdingPlace(ofFirstSeerrList: nil) == placed)
        #expect(standard.holdingPlace(ofFirstSeerrList: "trending") == standard)
    }

    @Test func aTileOfPostersHasAThirdSizeExtraLarge() {
        let standard = HomeLayout.standard
        #expect(HomeTile.addedToLibrary.sizes == [.small, .large, .extraLarge])
        #expect(HomeTile.seerrList("trending").sizes == [.small, .large, .extraLarge])
        #expect(HomeTile.forYou.hasExtraLarge && HomeTile.spotted.hasExtraLarge && HomeTile.downloaded.hasExtraLarge)
        #expect(HomeTile.storage.sizes == [.small, .large])
        #expect(HomeTile.radarr.sizes == [.small])
        #expect(HomeTile.spottedLatest.sizes == [.large])
        #expect(standard.size(of: .addedToLibrary) == .small)
        #expect(standard.size(of: .downloaded) == .large)
        let extraLarge = standard.sizing(.downloaded, .extraLarge)
        #expect(extraLarge.size(of: .downloaded) == .extraLarge)
        #expect(extraLarge.isOn(.downloaded, size: .extraLarge))
        #expect(!extraLarge.isOn(.downloaded, size: .small))
        // Large to an app from before: neither small nor unknown to it.
        #expect(extraLarge.preferences.extraLarge == ["downloaded"])
        #expect(extraLarge.preferences.small == standard.preferences.small)
        #expect(HomeLayout(extraLarge.preferences) == extraLarge)
        // None extra large: unsaid, as before the size.
        #expect(standard.preferences.extraLarge == nil)
        // Small again, or large: no longer extra large.
        #expect(extraLarge.sizing(.downloaded, .small).extraLarge.isEmpty)
        #expect(extraLarge.sizing(.downloaded, .large) == standard)
        // A tile that has no such size keeps its own; one kept both small and extra large is small.
        #expect(standard.sizing(.storage, .extraLarge) == standard)
        #expect(layout([], small: ["downloaded"], extraLarge: ["downloaded", "storage"]).extraLarge.isEmpty)
        // Removed, another view forgets its size; the gallery adds it at the size it drew it.
        let list = HomeTile.seerrList("trending")
        let added = standard.adding(list, size: .extraLarge, toBoard: 0)
        #expect(added.preferences.extraLarge == ["seerr:trending"])
        #expect(added.hiding(list).extraLarge.isEmpty)
        // Shown as a view without that size: large.
        #expect(standard.sizing(.spotted, .extraLarge).replacing(.spotted, with: .spottedLatest).size(of: .spottedLatest) == .large)
        // The corner arrows: the next size up, and from the largest back to the smallest.
        #expect(TileSize.small.next(among: [.small, .large, .extraLarge]) == .large)
        #expect(TileSize.large.next(among: [.small, .large, .extraLarge]) == .extraLarge)
        #expect(TileSize.extraLarge.next(among: [.small, .large, .extraLarge]) == .small)
        #expect(TileSize.large.next(among: [.small, .large]) == .small)
        // Extra large on a Quai Home that doesn't keep it: back among the sizes it has.
        #expect(TileSize.extraLarge.next(among: [.small, .large]) == .small)
        #expect(TileSize.small.next(among: [.small]) == .small)
    }

    @Test func toFixRequestsAlertsAndTheVpnAreNoLongerTilesToArrangeAndTheirOldNamesAreSkipped() {
        let mine = layout(["vpn", "alerts", "toFix", "storage", "requests"], hidden: ["toFix", "alerts", "wanted"], small: ["alerts", "vpn"])
        #expect(mine.order.first == .storage)
        #expect(mine.hidden == [.wanted])
        #expect(mine.small.isEmpty)
    }
}
