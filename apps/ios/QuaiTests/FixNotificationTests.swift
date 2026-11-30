import Testing
import UserNotifications
@testable import Quai

struct FixNotificationTests {
    @Test func aButtonActsOnTheFixTheNotificationNames() {
        #expect(FixNotification.choice(action: "keep", fixId: "planned:radarr:12") == .init(decision: .keep, fixId: "planned:radarr:12"))
        #expect(FixNotification.choice(action: "letGo", fixId: "planned:radarr:12") == .init(decision: .letGo, fixId: "planned:radarr:12"))
    }

    @Test func aPlainTapOrNoFixIsNoChoice() {
        #expect(FixNotification.choice(action: UNNotificationDefaultActionIdentifier, fixId: "planned:radarr:12") == nil)
        #expect(FixNotification.choice(action: "keep", fixId: nil) == nil)
    }

    @Test func aPlannedDeletionOffersKeepThenLetItGo() throws {
        let category = try #require(FixNotification.categories.first { $0.identifier == FixNotification.plannedDeletion })
        #expect(category.actions.map(\.identifier) == ["keep", "letGo"])
        #expect(category.actions.map(\.title) == ["Keep", "Let it go"])
        #expect(category.actions.last?.options.contains(.destructive) == true)
    }
}
