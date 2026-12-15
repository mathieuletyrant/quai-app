import SwiftUI
import UIKit

/// Colors shared by the app and the Live Activity. Each follows the iPhone's appearance: the dark
/// value is Quai's original look; the light one is the same hue, darker where it's text or a symbol
/// on a light surface, so it still reads (4.5:1 on white).
enum Palette {
    static let accent = Color(light: "#0E8070", dark: "#6FD3C2")
    /// Text and symbols drawn on the accent.
    static let onAccent = Color(light: "#FFFFFF", dark: "#04201B")
    /// A Live Activity that reached its end: Quai's own green, like every "all good" in the app.
    static let ready = accent
    static let stalled = Color(light: "#8A8A8E", dark: "#8C8C8C")
    /// A Live Activity's empty bar, on its own background.
    static let track = Color(light: UIColor.black.withAlphaComponent(0.1), dark: UIColor.white.withAlphaComponent(0.14))

    // Surfaces
    static let background = Color(light: "#F2F2F7", dark: backgroundDark)
    private static let backgroundDark = "#0B0B0F"
    /// Tiles and grouped lists.
    static let tile = Color(light: "#FFFFFF", dark: "#1A1A20")
    /// Controls inside a tile (buttons, the selected segment, empty posters).
    static let raised = Color(light: "#EBEBF0", dark: "#24242B")
    static let poster = Color(light: "#E3E3E8", dark: "#1F1F26")
    static let separator = Color(light: UIColor.black.withAlphaComponent(0.08), dark: UIColor.white.withAlphaComponent(0.06))
    /// A text field's well.
    static let field = Color(light: "#EBEBF0", dark: "#16161C")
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
    static let inkOnBright = Color(light: "#FFFFFF", dark: backgroundDark)
    /// Text or a symbol over a color that is deep in both appearances (most services').
    static let inkOnDeep = Color.white
    /// What a floating element casts, with its own `opacity`.
    static let shadow = Color.black

    /// The colour of each service's logo, by the name the API gives it: a little brighter where the
    /// logo is too dark for a dark screen, deeper where it's too pale for a light one.
    static let services: [String: Color] = [
        "radarr": Color(light: "#A86400", dark: "#FFC230"), "sonarr": Color(light: "#0076A3", dark: "#00CCFF"),
        "prowlarr": Color(light: "#C2470F", dark: "#E0592A"), "qbittorrent": Color(light: "#356EBF", dark: "#356EBF"),
        "jellyfin": Color(light: "#8E44AD", dark: "#AA5CC3"), "plex": Color(light: "#B8860B", dark: "#E5A00D"), "seerr": Color(light: "#7B4FD8", dark: "#C395FC"),
        "reclaimerr": Color(light: "#4F46E5", dark: "#6366F1"), "cleanuparr": Color(light: "#8A3FCB", dark: "#9B4DDB"),
        "transmission": Color(light: "#B50D0D", dark: "#E0392F"), "deluge": Color(light: "#2E5C8A", dark: "#5B9BD5"),
        "rtorrent": Color(light: "#2E7D32", dark: "#5CB860"),
    ]

    // Text
    static let primaryText = Color(light: "#1C1C1E", dark: "#F5F5F7")
    static let secondaryText = Color(light: "#6C6C70", dark: "#A1A1A6")
    static let tertiaryText = Color(light: "#7C7C80", dark: "#8E8E93")
    /// A chip's label while not selected.
    static let chipText = Color(light: "#3A3A3C", dark: "#D1D1D6")

    /// Progress bars' track inside a tile.
    static let barTrack = Color(light: "#E5E5EA", dark: "#34343C")

    // What a tile is about
    static let downloads = Color(light: "#A86400", dark: "#FFC230")
    static let requests = Color(light: "#5251D6", dark: "#8B8CF8")
    static let releases = Color(light: "#0A72B0", dark: "#4FC3F7")
    static let toFix = Color(light: "#C2500A", dark: "#FF8A3D")
    static let playback = Color(light: "#8A45BC", dark: "#B57EDC")
    static let alert = Color(light: "#D2362B", dark: "#FF6B5B")
    /// The library's new titles (Recently added).
    static let library = Color(light: "#C73B74", dark: "#F78FB3")
    /// The disks (Storage).
    static let storage = Color(light: "#55708F", dark: "#8FA8C8")
    /// The trackers' ratios.
    static let trackers = Color(light: "#4A7F00", dark: "#A3E635")
    /// All good (services that answer, connected, space freed, in the library): Quai's own
    /// green, one green for the whole app rather than a second, system one beside it.
    static let ok = accent

    /// The "wanted" badge on a poster.
    static let wantedFill = Color(light: "#FFEDD9", dark: "#3A2A1E")
    static let wantedText = Color(light: "#A65200", dark: "#FFB36B")
    /// The "downloading" badge on a poster.
    static let downloadingFill = Color(light: "#FFF1D1", dark: "#3A3220")
    /// The circle behind the home's initial (Settings).
    static let avatarFill = Color(light: "#D5F2EC", dark: "#1E3A35")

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

    static let quaiAccent = Palette.accent
}

extension UIColor {
    /// "#RRGGBB"; falls back to Quai's teal.
    convenience init(hex: String) {
        let rgb = RGB(hex: hex) ?? .teal
        self.init(red: CGFloat(rgb.red) / 255, green: CGFloat(rgb.green) / 255, blue: CGFloat(rgb.blue) / 255, alpha: 1)
    }
}
