import Foundation
import Testing
@testable import Quai

/// The app's texts (Shared/Localizable.xcstrings), as the app's bundle holds them once built.
struct TextsTests {
    /// The languages iOS offers for Quai in its Settings.
    @Test func theAppIsInEnglishAndFrench() {
        #expect(Set(Bundle.main.localizations).isSuperset(of: ["en", "fr"]))
    }

    @Test func aTextHasItsFrench() throws {
        let french = try #require(Bundle.main.path(forResource: "fr", ofType: "lproj").flatMap(Bundle.init(path:)))
        #expect(french.localizedString(forKey: "Settings", value: nil, table: nil) == "Réglages")
        // A text with a value in it.
        #expect(String(format: french.localizedString(forKey: "%@ is out", value: nil, table: nil), "3.16.0") == "3.16.0 est sortie")
    }

    /// The tests compare English: a text must read in English as it is written in the code.
    @Test func englishIsWhatTheCodeWrites() {
        #expect(String(localized: "Settings") == "Settings")
        #expect(NotificationRows.summary((2, 3)) == "2 of 3")
    }
}
