import SwiftUI

/// The services of the stack as the app shows them: their name, and the colour of their logo
/// (a little brighter where the logo is too dark for a dark screen, deeper where it's too pale for
/// a light one). Keyed by the name the API
/// gives a service ("radarr"), which every list of services shares.
enum ServiceLook {
    private static let knownNames: [String: String] = [
        "radarr": "Radarr", "sonarr": "Sonarr", "prowlarr": "Prowlarr", "qbittorrent": "qBittorrent",
        "jellyfin": "Jellyfin", "seerr": "Seerr", "reclaimerr": "Reclaimerr", "cleanuparr": "Cleanuparr",
        "apple": "Apple", "home": "Quai Home", "cloud": "Quai Cloud",
    ]

    private static let knownColors: [String: Color] = [
        "radarr": Color(light: "#A86400", dark: "#FFC230"), "sonarr": Color(light: "#0076A3", dark: "#00CCFF"),
        "prowlarr": Color(light: "#C2470F", dark: "#E0592A"), "qbittorrent": Color(light: "#356EBF", dark: "#356EBF"),
        "jellyfin": Color(light: "#8E44AD", dark: "#AA5CC3"), "seerr": Color(light: "#7B4FD8", dark: "#C395FC"),
        "reclaimerr": Color(light: "#4F46E5", dark: "#6366F1"), "cleanuparr": Color(light: "#8A3FCB", dark: "#9B4DDB"),
    ]

    static func name(_ service: String) -> String { knownNames[service] ?? service }

    /// Quai's own parts (Quai Home, Quai Cloud) and Apple are grey.
    static func color(_ service: String) -> Color { knownColors[service] ?? Palette.secondaryText }

    /// "Radarr, Sonarr"; no service: "Any service".
    static func names(_ services: [String]) -> String {
        services.isEmpty ? "Any service" : services.map(name).joined(separator: ", ")
    }
}

/// A small dot in a service's colour; for several services, shared between them like a pie. No
/// service: grey.
struct ServiceDot: View {
    let services: [String]
    var size: CGFloat = 8

    var body: some View {
        Canvas { context, canvas in
            let colors = services.isEmpty ? [Palette.secondaryText] : services.map(ServiceLook.color)
            let center = CGPoint(x: canvas.width / 2, y: canvas.height / 2)
            let radius = min(canvas.width, canvas.height) / 2
            let share = 360 / Double(colors.count)
            for (index, color) in colors.enumerated() {
                var wedge = Path()
                wedge.move(to: center)
                wedge.addArc(
                    center: center,
                    radius: radius,
                    startAngle: .degrees(share * Double(index) - 90),
                    endAngle: .degrees(share * Double(index + 1) - 90),
                    clockwise: false
                )
                wedge.closeSubpath()
                context.fill(wedge, with: .color(color))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The quiet line under a row: who it's about (its dot and name), then when.
struct ServiceLine: View {
    let services: [String]
    var detail: Text?

    var body: some View {
        HStack(spacing: 6) {
            ServiceDot(services: services)
            HStack(spacing: 0) {
                Text(ServiceLook.names(services))
                if let detail {
                    Text(" · ")
                    detail
                }
            }
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.secondaryText)
            .lineLimit(1)
        }
    }
}
