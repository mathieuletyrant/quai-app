import Testing
@testable import Quai

/// What the Home last had to show keeps its place at the next launch, while its state is waited for.
struct HomeShownTests {
    @Test func aTileShownLastTimeIsHadAndAnotherIsNot() {
        let shown = HomeShown(names: HomeShown(tiles: [.services, .radarr, .seerrList("42")], counts: false).names)

        #expect(shown.had(.services))
        #expect(shown.had(.radarr))
        #expect(shown.had(.seerrList("42")))
        #expect(!shown.had(.trackers))
        #expect(!shown.had(.seerrList("4")))
        #expect(!shown.hadCounts)
    }

    @Test func theCountsRowIsKeptBesideTheTiles() {
        let shown = HomeShown(names: HomeShown(tiles: [.storage], counts: true).names)

        #expect(shown.hadCounts)
        #expect(shown.had(.storage))
    }

    @Test func anInstancesTileKeepsItsNameToo() {
        let second = HomeTile.instance("qbittorrent-2")
        let shown = HomeShown(names: HomeShown(tiles: [.qbittorrent, second], counts: false) { $0 == second ? "Seedbox" : nil }.names)

        #expect(shown.givenName(of: second) == "Seedbox")
        #expect(shown.givenName(of: .qbittorrent) == nil)
        #expect(shown.had(second))
    }

    @Test func aSeerrListsTileKeepsItsListsNameOnOneLine() {
        let kept = HomeShown(tiles: [.seerrList("42"), .storage], counts: true) { $0 == .seerrList("42") ? "Trending\tthis\nweek" : nil }
        let shown = HomeShown(names: kept.names)

        #expect(shown.givenName(of: .seerrList("42")) == "Trending this week")
        #expect(shown.had(.seerrList("42")))
        #expect(shown.givenName(of: .storage) == nil)
        #expect(shown.givenName(of: .seerrList("7")) == nil)
        #expect(shown.had(.storage))
        #expect(shown.hadCounts)
    }

    @Test func nothingKeptHadNothing() {
        let shown = HomeShown(names: "")

        #expect(!shown.had(.services))
        #expect(!shown.hadCounts)
    }
}
