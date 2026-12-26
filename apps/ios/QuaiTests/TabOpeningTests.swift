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

    @Test func onlyATapOnTheHomeTabWhileItIsOnScreenCounts() {
        var taps = HomeTabTaps()
        // From another tab: the Home opens where it was.
        taps.tapped(.home, on: .library)
        #expect(taps == HomeTabTaps())
        // Another tab tapped, on itself or from the Home: not the Home's.
        taps.tapped(.library, on: .library)
        taps.tapped(.library, on: .home)
        #expect(taps == HomeTabTaps())
        // The Home's tab, the Home on screen: each tap counts, so each one is heard.
        taps.tapped(.home, on: .home)
        let once = taps
        #expect(once != HomeTabTaps())
        taps.tapped(.home, on: .home)
        #expect(taps != once)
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
