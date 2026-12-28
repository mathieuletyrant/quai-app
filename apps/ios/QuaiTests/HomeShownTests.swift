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

    @Test func nothingKeptHadNothing() {
        let shown = HomeShown(names: "")

        #expect(!shown.had(.services))
        #expect(!shown.hadCounts)
    }
}
