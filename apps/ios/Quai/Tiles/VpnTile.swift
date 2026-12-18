import SwiftUI

extension Components.Schemas.VpnState {
    /// "Up", "Down".
    var word: String { up ? "Up" : "Down" }

    /// Under the word: where the VPN comes out, else its status as Gluetun says it ("stopped").
    var caption: String { up ? (place ?? status) : status }

    /// "port 51413 forwarded"; nil when its provider forwards none.
    var forwarded: String? { forwardedPort.map { "port \(Int($0)) forwarded" } }

    /// "since 4:31 PM"; nil when the home doesn't watch VPN down.
    var since: String? {
        downSince.map { "since \(Date(timeIntervalSince1970: $0 / 1000).formatted(date: .omitted, time: .shortened))" }
    }

    /// The large tile's line: "Up · Amsterdam, Netherlands", "Down · stopped".
    var headline: String { "\(word) · \(caption)" }

    /// The small tile's last line: the port forwarded, else its address; down, since when.
    var smallFootnote: String? { up ? (forwarded ?? address) : since }

    /// The large tile's last line: "185.107.56.20 · port 51413 forwarded"; down, since when.
    var largeFootnote: String? {
        guard up else { return since }
        let parts = [address, forwarded].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// The Home's VPN tile, for a home with Gluetun: whether its VPN is up, where it comes out and the
/// port forwarded; down, since when, in the alert red. Up it opens the Services screen, down the
/// Alerts, where Restart the VPN is (GLOSSARY: VPN).
struct VpnTile: View {
    let vpn: Components.Schemas.VpnState
    var small = false

    private var color: Color { vpn.up ? Palette.ok : Palette.alert }
    private var hint: String { vpn.up ? "Opens Services" : "Opens the alerts, where the VPN restarts" }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "VPN", systemImage: "lock.shield.fill", color: color, bouncesOn: [vpn.word])
            Spacer(minLength: 8)
            Text(vpn.word)
                .font(TileFont.reading)
                .foregroundStyle(color)
                .rolls(with: vpn.word)
            TileCaption(text: vpn.caption, alert: !vpn.up)
            if let footnote = vpn.smallFootnote {
                TileFootnote(text: footnote)
                    .padding(.top, 8)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint)
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "VPN", systemImage: "lock.shield.fill", color: color, opens: true, bouncesOn: [vpn.word])
            Text(vpn.headline)
                .font(TileFont.headline)
                .foregroundStyle(vpn.up ? TileInk.text : TileInk.alert)
                .rolls(with: vpn.headline)
            if let footnote = vpn.largeFootnote {
                TileFootnote(text: footnote)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint)
    }
}
