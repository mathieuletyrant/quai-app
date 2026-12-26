import Foundation
import Observation
import os

/// How the app is colored on this iPhone (GLOSSARY: Theme): its background, its tiles and its accent
/// together, each with a light and a dark value. What a color says (to fix, an alert, all good, a
/// service's logo) is the same in every theme.
enum Theme: String, CaseIterable, Identifiable {
    case quai, midnight, cinema, forest, plum, paper

    var id: Self { self }

    var label: String {
        switch self {
        case .quai: "Quai"
        case .midnight: String(localized: "Midnight")
        case .cinema: String(localized: "Cinema")
        case .forest: String(localized: "Forest")
        case .plum: String(localized: "Plum")
        case .paper: String(localized: "Paper")
        }
    }

    /// A theme on a light or on a dark screen: the three colors it is made of, "#RRGGBB".
    struct Shades: Equatable {
        let background: String
        let tile: String
        let accent: String
    }

    var light: Shades {
        switch self {
        case .quai: Shades(background: "#F2F2F7", tile: "#FFFFFF", accent: "#0E8070")
        case .midnight: Shades(background: "#E6ECF9", tile: "#FFFFFF", accent: "#2A5FC4")
        case .cinema: Shades(background: "#F7EDE8", tile: "#FFFCFA", accent: "#7A5416")
        case .forest: Shades(background: "#E8F0E5", tile: "#FCFEFA", accent: "#4C6212")
        case .plum: Shades(background: "#F5EAF6", tile: "#FFFCFF", accent: "#8C2F78")
        case .paper: Shades(background: "#F3ECDD", tile: "#FFFDF6", accent: "#3B3A4A")
        }
    }

    var dark: Shades {
        switch self {
        case .quai: Shades(background: "#0B0B0F", tile: "#1A1A20", accent: "#6FD3C2")
        case .midnight: Shades(background: "#000000", tile: "#0F1830", accent: "#8FB4FF")
        case .cinema: Shades(background: "#14080A", tile: "#2A1417", accent: "#E6C38C")
        case .forest: Shades(background: "#06110B", tile: "#12251A", accent: "#CBD97F")
        case .plum: Shades(background: "#140A1B", tile: "#291735", accent: "#F2A6DC")
        case .paper: Shades(background: "#191613", tile: "#2A2520", accent: "#EBDFC6")
        }
    }
}

/// What this iPhone chose: a theme, and its own accent in place of the theme's, if any.
struct ThemeChoice: Equatable {
    var theme = Theme.quai
    /// "#RRGGBB", as picked (GLOSSARY: Custom color): shown lighter or darker where it wouldn't read.
    var customColor: String?

    static let themeKey = "theme"
    static let customColorKey = "customColor"

    init(theme: Theme = .quai, customColor: String? = nil) {
        self.theme = theme
        self.customColor = customColor
    }

    /// The choice kept; a theme or a color this app can't read is as if none was chosen.
    init(kept defaults: UserDefaults) {
        theme = defaults.string(forKey: Self.themeKey).flatMap(Theme.init(rawValue:)) ?? .quai
        customColor = defaults.string(forKey: Self.customColorKey).flatMap { RGB(hex: $0) == nil ? nil : $0 }
    }

    func keep(in defaults: UserDefaults) {
        defaults.set(theme.rawValue, forKey: Self.themeKey)
        defaults.set(customColor, forKey: Self.customColorKey)
    }

    var light: Theme.Shades { shades(theme.light, toward: RGB.black) }
    var dark: Theme.Shades { shades(theme.dark, toward: RGB.white) }

    private func shades(_ own: Theme.Shades, toward end: RGB) -> Theme.Shades {
        guard let custom = customColor.flatMap({ RGB(hex: $0) }) else { return own }
        let behind = [own.background, own.tile].compactMap { RGB(hex: $0) }
        return Theme.Shades(background: own.background, tile: own.tile, accent: custom.readable(on: behind, toward: end).hex)
    }
}

/// The theme the app is drawn in. `Palette` reads its colors here, so a view that reads one is
/// drawn again when the theme changes, with nothing to do in the view. The widgets run apart from
/// the app, where nothing is kept: the Live Activity is always in Quai's own.
final class CurrentTheme: Observable, Sendable {
    static let shared = CurrentTheme(defaults: .standard)

    private struct State {
        var choice: ThemeChoice
        var colors: ThemeColors
    }

    private let registrar = ObservationRegistrar()
    private let state: OSAllocatedUnfairLock<State>
    private let suite: @Sendable () -> UserDefaults

    init(defaults: @autoclosure @escaping @Sendable () -> UserDefaults) {
        suite = defaults
        let choice = ThemeChoice(kept: defaults())
        state = OSAllocatedUnfairLock(initialState: State(choice: choice, colors: ThemeColors(choice)))
    }

    /// Worked out once for each choice, not at each reading.
    var colors: ThemeColors {
        registrar.access(self, keyPath: \.colors)
        return state.withLock { $0.colors }
    }

    var choice: ThemeChoice {
        get {
            registrar.access(self, keyPath: \.colors)
            return state.withLock { $0.choice }
        }
        set {
            guard newValue != state.withLock({ $0.choice }) else { return }
            newValue.keep(in: suite())
            registrar.withMutation(of: self, keyPath: \.colors) {
                state.withLock { $0 = State(choice: newValue, colors: ThemeColors(newValue)) }
            }
        }
    }
}
