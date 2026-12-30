import SwiftUI

/// The services of the stack as the app shows them: their name, and the colour of their logo
/// (`Palette.services`). Keyed by the name the API gives a service ("radarr"), which every list of
/// services shares.
enum ServiceLook {
    private static let knownNames: [String: String] = [
        "radarr": "Radarr", "sonarr": "Sonarr", "prowlarr": "Prowlarr", "qbittorrent": "qBittorrent", "transmission": "Transmission",
        "deluge": "Deluge", "rtorrent": "rTorrent", "sabnzbd": "SABnzbd", "nzbget": "NZBGet",
        "jellyfin": "Jellyfin", "plex": "Plex", "silo": "Silo", "seerr": "Seerr", "reclaimerr": "Reclaimerr", "maintainerr": "Maintainerr", "cleanuparr": "Cleanuparr",
        "gluetun": "Gluetun", "bazarr": "Bazarr", "spotarr": "Spotarr",
        "apple": "Apple", "home": "Quai Home", "cloud": "Quai Cloud",
    ]

    /// A service's name; for one of its instances after the first ("qbittorrent-2"), "qBittorrent 2".
    static func name(_ service: String) -> String {
        let parts = service.split(separator: "-", maxSplits: 1).map(String.init)
        guard parts.count == 2, let name = knownNames[parts[0]] else { return knownNames[service] ?? service }
        return "\(name) \(parts[1])"
    }

    /// The service an instance's id is of: "qbittorrent" for "qbittorrent-2", itself for a service's.
    private static func service(of id: String) -> String { id.split(separator: "-").first.map(String.init) ?? id }

    private static let symbols: [String: String] = [
        "radarr": "film", "sonarr": "tv", "prowlarr": "magnifyingglass",
        "qbittorrent": "arrow.up.arrow.down", "transmission": "arrow.up.arrow.down", "deluge": "arrow.up.arrow.down",
        "rtorrent": "arrow.up.arrow.down",
        // Usenet only comes down.
        "sabnzbd": "arrow.down", "nzbget": "arrow.down",
        "jellyfin": "play.rectangle", "plex": "play.rectangle", "silo": "play.rectangle",
        "seerr": "person.crop.circle.badge.questionmark", "bazarr": "captions.bubble", "spotarr": "sparkle.magnifyingglass",
        "reclaimerr": "trash", "maintainerr": "trash", "cleanuparr": "wand.and.sparkles", "gluetun": "lock.shield",
    ]

    /// What a service does, as a symbol: its service tile's.
    static func symbol(_ service: String) -> String { symbols[Self.service(of: service)] ?? "server.rack" }

    /// Quai's own parts (Quai Home, Quai Cloud) and Apple are grey.
    static func color(_ service: String) -> Color { Palette.services[Self.service(of: service)] ?? Palette.secondaryText }

    /// "Radarr, Sonarr"; no service: "Any service".
    static func names(_ services: [String]) -> String {
        services.isEmpty ? String(localized: "Any service") : services.map(name).joined(separator: ", ")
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
    /// Its instance's own name (GLOSSARY: Instance), in its service's place.
    var name: String?
    var detail: Text?

    var body: some View {
        HStack(spacing: 6) {
            ServiceDot(services: services)
            line
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
                .oneLineUnlessLarge()
        }
    }

    /// One text, so it wraps as one at a large text size.
    private var line: Text {
        let names = name ?? ServiceLook.names(services)
        return detail.map { Text("\(names) · \($0)") } ?? Text(names)
    }
}
