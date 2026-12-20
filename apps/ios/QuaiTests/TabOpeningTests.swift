import Testing
@testable import Quai

struct TabOpeningTests {
    /// How many times the tab reads as the app goes through `openings`: SwiftUI runs the task each
    /// time its id changes.
    private func reads(_ openings: [TabOpening]) -> Int {
        var last: TabOpening?
        var count = 0
        for opening in openings where opening != last {
            last = opening
            if opening.reads { count += 1 }
        }
        return count
    }

    @Test func readsOnceAtLaunchThoughTheAppOpensInactive() {
        #expect(reads([TabOpening(tab: .home, active: false), TabOpening(tab: .home, active: true)]) == 1)
    }

    @Test func readsEachTimeATabOpensAndTheAppComesBack() {
        let home = TabOpening(tab: .home, active: true)
        let away = TabOpening(tab: .home, active: false)
        #expect(reads([home, TabOpening(tab: .library, active: true), home, away, away, home]) == 4)
    }
}
