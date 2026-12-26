import SwiftUI

/// The Home's Services tile: large, a dot per service Quai Home reaches, how many answer,
/// the home's VPN and the first that doesn't answer; small, how many answer out of how many, the dots or the
/// first that doesn't by name, and under them the VPN. Always on the Home, unless this iPhone hid
/// it. It opens the Services screen, where each service's site is one tap away.
struct ServicesTile: View {
    let overview: Components.Schemas.ServicesOverview
    var small = false

    private var color: Color { overview.notAnswering.isEmpty ? Palette.ok : Palette.alert }
    /// One more that doesn't answer, or one that answers again, the VPN down or up again: the
    /// header's symbol bounces.
    private var bouncesOn: [String] { overview.notAnswering.map(\.id) + (overview.vpn?.up == false ? ["vpn"] : []) }
    @Environment(\.dynamicTypeSize) private var textSize
    /// Four names on a line, two at the accessibility text sizes: they are read, not guessed.
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .leading), count: textSize.isAccessibilitySize ? 2 : 4)
    }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: String(localized: "Services"), systemImage: "server.rack", color: color, bouncesOn: bouncesOn)
            Spacer(minLength: 6)
            TileCount(count: overview.items.count - overview.notAnswering.count, total: overview.items.count, color: color)
            if let first = overview.notAnswering.first {
                TileCaption(text: String(localized: "\(first.name) down"), alert: true)
            } else {
                dots.padding(.top, 4)
            }
            if let vpn = overview.vpn {
                VpnLine(vpn: vpn, small: true).padding(.top, 10)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(overview.spoken)
    }

    private var dots: some View {
        HStack(spacing: 5) {
            ForEach(overview.items) { item in
                Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 8, height: 8).animation(.smooth, value: item.answers)
            }
        }
        .accessibilityHidden(true)
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: String(localized: "Services"), systemImage: "server.rack", color: color, opens: true, bouncesOn: bouncesOn)
            Text(overview.headline)
                .font(TileFont.headline)
                .foregroundStyle(TileInk.text)
                .rolls(with: overview.headline)
            LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
                ForEach(overview.items) { item in
                    HStack(spacing: 6) {
                        Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 8, height: 8).animation(.smooth, value: item.answers)
                        Text(item.name)
                            .font(TileFont.caption)
                            .foregroundStyle(item.answers ? TileInk.muted : TileInk.alert)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                }
            }
            if let vpn = overview.vpn { VpnLine(vpn: vpn) }
            if let footnote = overview.footnote {
                TileFootnote(text: footnote.text, color: footnote.color)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
