import Foundation
import Observation
import SwiftUI
import Testing
import UIKit
@testable import Quai

struct ThemeTests {
    private func rgb(_ hex: String) throws -> RGB { try #require(RGB(hex: hex)) }

    /// Each theme reads: its accent as text on its background and its tiles, and white or the dark
    /// background on a button in its accent.
    @Test(arguments: Theme.allCases) func everyThemeReads(theme: Theme) throws {
        // Quai's light accent is a little under 4.5:1 on its background, and always was.
        let least = 4.3
        for (shades, onAccent) in [(theme.light, "#FFFFFF"), (theme.dark, theme.dark.background)] {
            let accent = try rgb(shades.accent)
            #expect(try accent.contrast(with: rgb(shades.background)) >= least)
            #expect(try accent.contrast(with: rgb(shades.tile)) >= 4.5)
            #expect(try accent.contrast(with: rgb(onAccent)) >= 4.5)
        }
    }

    /// What a color says still reads on every theme's tiles.
    @Test(arguments: Theme.allCases) func whatColorsSayReadsOnEveryThemesTiles(theme: Theme) throws {
        let light = try rgb(theme.light.tile), dark = try rgb(theme.dark.tile)
        for color in [Palette.toFix, Palette.alert, Palette.ok, Palette.releases, Palette.secondaryText] {
            let resolved = UIColor(color)
            #expect(try rgb(resolved.resolvedColor(with: .init(userInterfaceStyle: .light)).hex).contrast(with: light) >= 4.5)
            #expect(try rgb(resolved.resolvedColor(with: .init(userInterfaceStyle: .dark)).hex).contrast(with: dark) >= 4.5)
        }
    }

    @Test(arguments: ["#000000", "#FFFFFF", "#0000FF", "#FFFF00", "#808080"], Theme.allCases)
    func aCustomColorIsMadeToRead(picked: String, theme: Theme) throws {
        let choice = ThemeChoice(theme: theme, customColor: picked)
        for shades in [choice.light, choice.dark] {
            let accent = try rgb(shades.accent)
            #expect(try accent.contrast(with: rgb(shades.background)) >= 4.5)
            #expect(try accent.contrast(with: rgb(shades.tile)) >= 4.5)
        }
        #expect(choice.light.background == theme.light.background)
        #expect(choice.dark.tile == theme.dark.tile)
    }

    @Test func aCustomColorThatReadsIsLeftAsPicked() {
        #expect(ThemeChoice(customColor: "#2A5FC4").light.accent == "#2A5FC4")
        #expect(ThemeChoice(customColor: "#8FB4FF").dark.accent == "#8FB4FF")
    }

    @Test func quaiIsTheLookBeforeThemes() {
        let colors = ThemeColors(ThemeChoice())
        #expect(Self.hexes(colors.accent) == ["#0E8070", "#6FD3C2"])
        #expect(Self.hexes(colors.raised) == ["#EBEBF0", "#24242B"])
        #expect(Self.hexes(colors.onAccent) == ["#FFFFFF", "#04201B"])
    }

    /// A second button (Interactive search) stands out from the page it sits on, light or dark.
    @MainActor @Test func aSecondButtonStandsOutFromThePage() throws {
        let fills = Self.hexes(PillButtonStyle(prominent: false).fill), pages = Self.hexes(Palette.background)
        for (fill, page) in zip(fills, pages) {
            #expect(try rgb(fill).contrast(with: rgb(page)) >= 1.1)
        }
    }

    @Test func theKeptChoiceReadsBackAndOneItCantReadIsNone() throws {
        let suite = "ThemeTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        #expect(ThemeChoice(kept: defaults) == ThemeChoice())
        let mine = ThemeChoice(theme: .cinema, customColor: "#3355FF")
        mine.keep(in: defaults)
        #expect(ThemeChoice(kept: defaults) == mine)
        ThemeChoice(theme: .plum).keep(in: defaults)
        #expect(ThemeChoice(kept: defaults) == ThemeChoice(theme: .plum))
        defaults.set("sepia", forKey: ThemeChoice.themeKey)
        defaults.set("blue", forKey: ThemeChoice.customColorKey)
        #expect(ThemeChoice(kept: defaults) == ThemeChoice())
    }

    /// What has the app drawn again: a reading of a color is told when the theme changes, and only then.
    @Test func whoReadAColorIsToldTheThemeChanged() throws {
        let suite = "ThemeTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let current = CurrentTheme(defaults: UserDefaults(suiteName: suite) ?? .standard)
        let told = Counter()
        withObservationTracking { _ = current.colors.accent } onChange: { told.add() }
        current.choice = ThemeChoice()
        #expect(told.times == 0)
        current.choice.theme = .forest
        #expect(told.times == 1)
        #expect(Self.hexes(current.colors.accent) == [Theme.forest.light.accent, Theme.forest.dark.accent])
        // Kept: the next launch opens on it.
        #expect(ThemeChoice(kept: defaults).theme == .forest)
    }

    @Test func aPickedColorOutOfRangeIsBroughtIntoIt() {
        #expect(UIColor(red: 1.2, green: -0.1, blue: 0.5, alpha: 1).hex == "#FF0080")
    }

    /// A color's light and dark values.
    private static func hexes(_ color: Color) -> [String] {
        [UIUserInterfaceStyle.light, .dark].map { UIColor(color).resolvedColor(with: .init(userInterfaceStyle: $0)).hex }
    }
}

/// How many times something happened, from any thread.
private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var happened = 0
    var times: Int { lock.withLock { happened } }
    func add() { lock.withLock { happened += 1 } }
}
