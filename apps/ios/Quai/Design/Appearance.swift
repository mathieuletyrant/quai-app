import SwiftUI

/// How the app is drawn on this iPhone: as the iPhone is (Settings → Display & Brightness), or
/// always light or always dark. Kept on this iPhone only: its home never sees it.
enum Appearance: String, CaseIterable, Identifiable {
    case automatic, light, dark

    /// Where the choice is kept, in UserDefaults.
    static let storageKey = "appearance"

    var id: Self { self }

    /// "Automatic", "Light", "Dark": the Settings row's words.
    var label: String {
        switch self {
        case .automatic: String(localized: "Automatic")
        case .light: String(localized: "Light")
        case .dark: String(localized: "Dark")
        }
    }

    /// What the window is given: nil leaves it to the iPhone.
    var colorScheme: ColorScheme? {
        switch self {
        case .automatic: nil
        case .light: .light
        case .dark: .dark
        }
    }
}
