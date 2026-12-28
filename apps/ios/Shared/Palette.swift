import SwiftUI
import UIKit

/// Colors shared by the app and the Live Activity. Each follows the iPhone's appearance: the dark
/// value is Quai's original look; the light one is the same hue, darker where it's text or a symbol
/// on a light surface, so it still reads (4.5:1 on white).
///
/// The surfaces and the accent are the theme's (`Theme`), read from `CurrentTheme` each time: never
/// keep one in a `static let`. Every other color says something, and is the same in every theme.
enum Palette {
    private static var theme: ThemeColors { CurrentTheme.shared.colors }

    /// What can be pressed, what is selected, today. Not "all good": that is `ok`.
    static var accent: Color { theme.accent }
    /// Text and symbols drawn on the accent.
    static var onAccent: Color { theme.onAccent }
    /// A Live Activity that reached its end: Quai's own green, like every "all good" in the app.
    static let ready = ok
    static let stalled = Color(light: "#8A8A8E", dark: "#8C8C8C")
    /// A Live Activity's empty bar, on its own background.
    static let track = Color(light: UIColor.black.withAlphaComponent(0.1), dark: UIColor.white.withAlphaComponent(0.14))

    // Surfaces
    static var background: Color { theme.background }
    /// Tiles and grouped lists.
    static var tile: Color { theme.tile }
    /// Controls inside a tile (buttons, the selected segment, empty posters).
    static var raised: Color { theme.raised }
    static var poster: Color { theme.poster }
    static let separator = Color(light: UIColor.black.withAlphaComponent(0.08), dark: UIColor.white.withAlphaComponent(0.06))
    /// A text field's well.
    static var field: Color { theme.field }
    /// A thin line around a chip or a badge.
    static let outline = Color(light: UIColor.black.withAlphaComponent(0.1), dark: UIColor.white.withAlphaComponent(0.12))
    /// The light band that sweeps over a loading block.
    static let shimmer = Color(light: UIColor.white.withAlphaComponent(0.7), dark: UIColor.white.withAlphaComponent(0.07))
    /// A Live Activity's background on the Lock Screen (and the flow editor's preview of it).
    static let activityBackground = Color(
        light: UIColor.white.withAlphaComponent(0.86), dark: UIColor(red: 0.04, green: 0.04, blue: 0.06, alpha: 0.92)
    )
    /// A Live Activity's text and lines, at full strength or faded with `opacity`.
    static let activityInk = Color(light: UIColor(hex: "#1C1C1E"), dark: UIColor.white)
    /// The square behind a symbol standing in for a poster: black on dark, near black on light. Its
    /// symbol is drawn `onSymbolSquare()`.
    static let symbolSquare = Color(light: "#1C1C1E", dark: "#000000")
    /// Text or a symbol over a color that is bright on a dark screen (Radarr's, Sonarr's): dark
    /// there, white on a light screen, where that color deepens.
    static let inkOnBright = Color(light: "#FFFFFF", dark: "#0B0B0F")
    /// Text or a symbol over a color that is deep in both appearances (most services').
    static let inkOnDeep = Color.white
    /// What a floating element casts, with its own `opacity`.
    static let shadow = Color.black

    /// The colour of each service's logo, by the name the API gives it: a little brighter where the
    /// logo is too dark for a dark screen, deeper where it's too pale for a light one.
    static let services: [String: Color] = [
        "radarr": Color(light: "#A86400", dark: "#FFC230"), "sonarr": Color(light: "#0076A3", dark: "#00CCFF"),
        "prowlarr": trackers, "qbittorrent": Color(light: "#356EBF", dark: "#356EBF"),
        "jellyfin": Color(light: "#8E44AD", dark: "#AA5CC3"), "plex": Color(light: "#B8860B", dark: "#E5A00D"), "silo": Color(light: "#2232C8", dark: "#5B74FF"), "seerr": Color(light: "#7B4FD8", dark: "#C395FC"),
        "reclaimerr": Color(light: "#4F46E5", dark: "#6366F1"), "maintainerr": Color(light: "#B45309", dark: "#F59E0B"),
        "cleanuparr": Color(light: "#8A3FCB", dark: "#9B4DDB"),
        "transmission": Color(light: "#B50D0D", dark: "#E0392F"), "deluge": Color(light: "#2E5C8A", dark: "#5B9BD5"),
        "rtorrent": Color(light: "#2E7D32", dark: "#5CB860"), "sabnzbd": Color(light: "#A66F00", dark: "#FFB300"), "nzbget": Color(light: "#2E7D4F", dark: "#37D134"),
        "gluetun": Color(light: "#0E7C86", dark: "#3FC1C9"),
        "bazarr": Color(light: "#A21CAF", dark: "#D65BE0"), "spotarr": Color(light: "#A66A00", dark: "#E9A020"),
    ]

    // Text
    static let primaryText = Color(light: "#1C1C1E", dark: "#F5F5F7")
    static let secondaryText = Color(light: "#6C6C70", dark: "#A1A1A6")
    static let tertiaryText = Color(light: "#7C7C80", dark: "#8E8E93")
    /// A chip's label while not selected.
    static let chipText = Color(light: "#3A3A3C", dark: "#D1D1D6")

    /// Progress bars' track inside a tile.
    static var barTrack: Color { theme.barTrack }

    // What a tile is about
    static let downloads = Color(light: "#A86400", dark: "#FFC230")
    static let requests = Color(light: "#5251D6", dark: "#8B8CF8")
    static let releases = Color(light: "#0A72B0", dark: "#4FC3F7")
    static let toFix = Color(light: "#C2500A", dark: "#FF8A3D")
    static let playback = Color(light: "#8A45BC", dark: "#B57EDC")
    static let alert = Color(light: "#D2362B", dark: "#FF6B5B")
    /// The library's new titles (Added to library).
    static let library = Color(light: "#C73B74", dark: "#F78FB3")
    /// The disks (Storage).
    static let storage = Color(light: "#55708F", dark: "#8FA8C8")
    /// What the download clients take and send (Transfers).
    static let transfers = Color(light: "#1F4E96", dark: "#7DAEEE")
    /// The machine Quai Home runs on, and its processor.
    static let machine = Color(light: "#8A5A2B", dark: "#E3AC7C")
    /// The trackers (Trackers): the color of Prowlarr's logo, which searches them.
    static let trackers = Color(light: "#C2470F", dark: "#E0592A")
    /// What a tracker gives for seeding (Bonus points): a gain, never in an orange that warns.
    static let bonusPoints = Color(light: "#4A7F00", dark: "#A3E635")
    /// All good (services that answer, connected, space freed, in the library): Quai's own
    /// green, whatever the theme, rather than a second, system one beside it.
    static let ok = Color(light: "#0E8070", dark: "#6FD3C2")

    /// The "wanted" badge on a poster.
    static let wantedFill = Color(light: "#FFEDD9", dark: "#3A2A1E")
    static let wantedText = Color(light: "#A65200", dark: "#FFB36B")
    /// The "downloading" badge on a poster.
    static let downloadingFill = Color(light: "#FFF1D1", dark: "#3A3220")
    /// A poster fact's badge: dark in both appearances, to read over any image.
    static let posterFactFill = Color.black.opacity(0.75)
    /// The circle behind the home's initial (Settings).
    static var avatarFill: Color { theme.avatarFill }

    /// An activity's tint: its flow's color while active, grey when stalled, green when done.
    /// `tone` is the raw value both the ActivityKit state and the API client carry.
    static func tint(tone: String, color: String) -> Color {
        switch tone {
        case "stalled": stalled
        case "done": ready
        default: flow(color)
        }
    }

    /// A flow's color, as saved and sent ("#FFC230"): chosen for a dark screen, so on a light one
    /// it shows as its light twin.
    static func flow(_ hex: String) -> Color { Color(light: lightTwin(of: hex), dark: hex) }

    /// The flow colors (`FlowEditing.palette`) are the category colors above: each has its light
    /// value. Another hex (an older flow, one set through the API) is darkened enough to read.
    static func lightTwin(of hex: String) -> String {
        let key = hex.uppercased()
        if let twin = lightTwins[key] { return twin }
        guard let rgb = RGB(hex: key) else { return accentLight }
        return String(format: "#%02X%02X%02X", Int(Double(rgb.red) * 0.62), Int(Double(rgb.green) * 0.62), Int(Double(rgb.blue) * 0.62))
    }

    private static let accentLight = "#0E8070"

    private static let lightTwins = [
        "#FFC230": "#A86400", "#FF8A3D": "#C2500A", "#FF6B5B": "#D2362B", "#B57EDC": "#8A45BC",
        "#8B8CF8": "#5251D6", "#4FC3F7": "#0A72B0", "#6FD3C2": accentLight, "#F78FB3": "#C73B74",
        "#8FA8C8": "#55708F", "#A3E635": "#4A7F00",
    ]
}

/// A theme's colors, ready to draw: the three it is made of, and the shades between its surfaces,
/// worked out from them so that a grey never sits on a tinted tile.
struct ThemeColors: Equatable {
    let background: Color
    let tile: Color
    let raised: Color
    let poster: Color
    let field: Color
    let barTrack: Color
    let accent: Color
    let onAccent: Color
    let avatarFill: Color

    init(_ choice: ThemeChoice) {
        let light = choice.light, dark = choice.dark
        background = Color(light: light.background, dark: dark.background)
        tile = Color(light: light.tile, dark: dark.tile)
        accent = Color(light: light.accent, dark: dark.accent)
        if choice.theme == .quai {
            // Quai's own, chosen by hand: its look before there were themes.
            raised = Color(light: "#EBEBF0", dark: "#24242B")
            poster = Color(light: "#E3E3E8", dark: "#1F1F26")
            field = Color(light: "#EBEBF0", dark: "#16161C")
            barTrack = Color(light: "#E5E5EA", dark: "#34343C")
        } else {
            raised = Color(light: light.background.mixed(with: .black, 0.03), dark: dark.tile.mixed(with: .white, 0.05))
            poster = Color(light: light.background.mixed(with: .black, 0.06), dark: dark.tile.mixed(with: .white, 0.025))
            field = Color(light: light.background.mixed(with: .black, 0.03), dark: dark.background.mixed(with: RGB(hex: dark.tile) ?? .black, 0.7))
            barTrack = Color(light: light.background.mixed(with: .black, 0.055), dark: dark.tile.mixed(with: .white, 0.12))
        }
        if choice == ThemeChoice() {
            onAccent = Color(light: "#FFFFFF", dark: "#04201B")
            avatarFill = Color(light: "#D5F2EC", dark: "#1E3A35")
        } else {
            onAccent = Color(light: "#FFFFFF", dark: dark.background)
            avatarFill = Color(light: light.accent.mixed(with: .white, 0.84), dark: dark.tile.mixed(with: RGB(hex: dark.accent) ?? .white, 0.17))
        }
    }
}

private extension String {
    /// This "#RRGGBB" moved toward another color, 0 to 1 of the way.
    func mixed(with other: RGB, _ part: Double) -> String { RGB(hex: self)?.mixed(with: other, part).hex ?? self }
}

extension ThemeChoice {
    /// The custom color as it was picked, for the picker: not lightened nor darkened.
    var picked: Color? { customColor.map { Color(hex: $0) } }
}

/// A color's three channels, 0 to 255.
struct RGB: Equatable {
    let red: Int
    let green: Int
    let blue: Int

    /// "#RRGGBB"; nil when it isn't one.
    init?(hex: String) {
        let digits = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
        red = Int(value >> 16 & 0xFF)
        green = Int(value >> 8 & 0xFF)
        blue = Int(value & 0xFF)
    }

    /// Quai's teal, for a color that isn't one.
    static let teal = RGB(red: 0x6F, green: 0xD3, blue: 0xC2)

    static let black = RGB(red: 0, green: 0, blue: 0)
    static let white = RGB(red: 255, green: 255, blue: 255)

    var hex: String { String(format: "#%02X%02X%02X", red, green, blue) }

    /// This color moved toward another, 0 to 1 of the way.
    func mixed(with other: RGB, _ part: Double) -> RGB {
        func channel(_ from: Int, _ to: Int) -> Int { Int((Double(from) + Double(to - from) * part).rounded()) }
        return RGB(red: channel(red, other.red), green: channel(green, other.green), blue: channel(blue, other.blue))
    }

    /// WCAG's contrast between two colors, 1 to 21.
    func contrast(with other: RGB) -> Double {
        let (one, two) = (luminance, other.luminance)
        return (max(one, two) + 0.05) / (min(one, two) + 0.05)
    }

    private var luminance: Double {
        func linear(_ channel: Int) -> Double {
            let value = Double(channel) / 255
            return value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    /// This color, moved toward black or white only as far as text in it reads (4.5:1) on each of
    /// these.
    func readable(on behind: [RGB], toward end: RGB) -> RGB {
        let steps = 50
        for step in 0..<steps {
            let shade = mixed(with: end, Double(step) / Double(steps))
            if behind.allSatisfy({ shade.contrast(with: $0) >= 4.5 }) { return shade }
        }
        return end
    }

    private init(red: Int, green: Int, blue: Int) {
        self.red = red
        self.green = green
        self.blue = blue
    }
}

extension View {
    /// A symbol on `Palette.symbolSquare`, which stays dark on a light screen: its color resolves
    /// as on a dark one, the bright value, which reads there (a light value is too deep to).
    func onSymbolSquare() -> some View { environment(\.colorScheme, .dark) }
}

extension Color {
    /// "#RRGGBB"; falls back to Quai's teal. The same in light and dark.
    init(hex: String) {
        self.init(uiColor: UIColor(hex: hex))
    }

    /// One color per appearance, resolved by the iPhone (and dark in the Dynamic Island).
    init(light: String, dark: String) {
        self.init(light: UIColor(hex: light), dark: UIColor(hex: dark))
    }

    init(light: UIColor, dark: UIColor) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }

    static var quaiAccent: Color { Palette.accent }
}

extension UIColor {
    /// "#RRGGBB", a color out of the screen's common range (the picker gives some) brought into it.
    var hex: String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        getRed(&red, green: &green, blue: &blue, alpha: nil)
        let channels = [red, green, blue].map { Int((min(max($0, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", channels[0], channels[1], channels[2])
    }

    /// "#RRGGBB"; falls back to Quai's teal.
    convenience init(hex: String) {
        let rgb = RGB(hex: hex) ?? .teal
        self.init(red: CGFloat(rgb.red) / 255, green: CGFloat(rgb.green) / 255, blue: CGFloat(rgb.blue) / 255, alpha: 1)
    }
}
