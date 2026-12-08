import Foundation
import SwiftUI
import Testing
@testable import Quai

struct AppearanceTests {
    @Test func automaticLeavesItToTheIPhone() {
        #expect(Appearance.automatic.colorScheme == nil)
        #expect(Appearance.light.colorScheme == .light)
        #expect(Appearance.dark.colorScheme == .dark)
    }

    @Test func theSettingsRowNamesEachChoice() {
        #expect(Appearance.allCases.map(\.label) == ["Automatic", "Light", "Dark"])
    }

    /// What the app reads at launch: nothing chosen yet, a choice kept, a value it no longer knows.
    @Test func theKeptChoiceReadsBack() throws {
        let suite = "AppearanceTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func read() -> Appearance {
            AppStorage(wrappedValue: Appearance.automatic, Appearance.storageKey, store: defaults).wrappedValue
        }

        #expect(read() == .automatic)
        defaults.set("dark", forKey: Appearance.storageKey)
        #expect(read() == .dark)
        defaults.set("sepia", forKey: Appearance.storageKey)
        #expect(read() == .automatic)
    }
}
