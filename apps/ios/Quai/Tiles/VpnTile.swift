import SwiftUI

extension Components.Schemas.VpnState {
    /// "Up · Amsterdam, Netherlands"; down, its status as Gluetun says it ("Down · stopped") or "Down · no way out".
    var headline: String { up ? "\(String(localized: "Up")) · \(place ?? status)" : "\(String(localized: "Down")) · \(status)" }

    /// "since 4:31 PM"; nil while it is up, or when the home doesn't watch VPN down.
    var since: String? {
        guard !up, let downSince else { return nil }
        let time = Date(timeIntervalSince1970: downSince / 1000).formatted(date: .omitted, time: .shortened)
        return String(localized: "since \(time)")
    }

    /// The port its provider forwards, in digits alone ("51413"); nil when it forwards none.
    var port: String? { forwardedPort.map { String(Int($0)) } }

    /// The Services tile's line, small, beside the shield: the city it comes out at ("VPN · Amsterdam"), "VPN down".
    var shortLine: String {
        guard up else { return String(localized: "VPN down") }
        let city = place?.prefix { $0 != "," } ?? ""
        return city.isEmpty ? String(localized: "VPN up") : "VPN · \(city)"
    }

    /// The Services tile's line, large: "VPN up · Amsterdam, Netherlands", "VPN down · stopped".
    var longLine: String { up ? [String(localized: "VPN up"), place].compactMap(\.self).joined(separator: " · ") : "\(String(localized: "VPN down")) · \(status)" }

    /// Under Gluetun's name on the Services screen: `longLine`, and since when it is down.
    var stateLine: String { [longLine, since].compactMap(\.self).joined(separator: " · ") }
}

/// The Home's VPN tile, over the others and only while Gluetun's VPN is down: its status and since
/// when, in the alert red. It opens the Alerts, where Restart the VPN is. Up, the VPN is a line of
/// the Services tile (GLOSSARY: VPN).
struct VpnTile: View {
    let vpn: Components.Schemas.VpnState

    var body: some View {
        Tile {
            TileHeader(title: "VPN", systemImage: "lock.shield.fill", color: Palette.alert, opens: true)
            Text(vpn.headline)
                .font(TileFont.headline)
                .foregroundStyle(TileInk.alert)
                .rolls(with: vpn.headline)
            if let since = vpn.since {
                TileFootnote(text: since)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the alerts, where the VPN restarts")
    }
}

/// The home's VPN on the Services tile: one line, in the alert red while it is down.
struct VpnLine: View {
    let vpn: Components.Schemas.VpnState
    var small = false

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "lock.shield.fill")
                .font(TileFont.symbol)
                .foregroundStyle(vpn.up ? Palette.ok : Palette.alert)
            TileCaption(text: small ? vpn.shortLine : vpn.longLine, alert: !vpn.up)
        }
    }
}
