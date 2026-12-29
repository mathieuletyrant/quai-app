import SwiftUI

/// The top of the Services screen in a home with a VPN: how many services answer, and Gluetun's VPN beside it,
/// square tiles as the Home's.
struct ServicesSummary: View {
    let services: Components.Schemas.ServicesOverview
    let vpn: Components.Schemas.VpnState
    @State private var unfolded = false

    var body: some View {
        VStack(spacing: Metrics.tileSpacing) {
            TileRow {
                AnsweringTile(services: services)
                gluetun
            }
            if unfolded, vpn.unfolds {
                GroupedSection {
                    if let address = vpn.address { ListRow(title: String(localized: "Address"), value: address).textSelection(.enabled) }
                    if let port = vpn.port { ListRow(title: String(localized: "Forwarded port"), value: port).textSelection(.enabled) }
                }
            }
        }
    }

    /// Down, it opens the Alerts, where Restart the VPN is; up, it unfolds to its address and the port forwarded.
    @ViewBuilder private var gluetun: some View {
        if !vpn.up {
            NavigationLink { AlertsView() } label: { GluetunTile(vpn: vpn) }
                .buttonStyle(TileButtonStyle())
                .accessibilityHint("Opens the alerts, where the VPN restarts")
        } else if vpn.unfolds {
            Button { withAnimation(.snappy) { unfolded.toggle() } } label: { GluetunTile(vpn: vpn) }
                .buttonStyle(TileButtonStyle())
                .accessibilityHint("Shows its address and the port forwarded")
        } else {
            GluetunTile(vpn: vpn)
        }
    }
}

extension Components.Schemas.VpnState {
    /// Up, with an address or a port Gluetun said: something to unfold.
    var unfolds: Bool { up && (address != nil || port != nil) }

    /// The city it comes out at, then its country: "Amsterdam", "Netherlands".
    var placeLines: (city: String, country: String?)? {
        guard let place, let city = place.split(separator: ",").first else { return nil }
        let country = place.dropFirst(city.count + 1).trimmingCharacters(in: .whitespaces)
        return (String(city), country.isEmpty ? nil : country)
    }
}

extension Components.Schemas.ServicesOverview {
    /// The summary's figure and its words.
    struct Summary: Equatable {
        /// The services that don't answer, else all of them.
        let count: Int
        /// What the figure counts.
        let caption: String
        /// With some down, how many answer.
        var note: String?
        var alert = false
    }

    var summary: Summary {
        let down = notAnswering.count
        let answering = items.count - down
        guard down > 0 else {
            return Summary(count: answering, caption: answering == 1 ? String(localized: "answers") : String(localized: "answer"))
        }
        return Summary(
            count: down,
            caption: down == 1 ? String(localized: "doesn't answer") : String(localized: "don't answer"),
            note: answering == 0 ? nil : String(localized: "\(answering) answer"),
            alert: true
        )
    }
}

/// How many services answer, or how many don't.
private struct AnsweringTile: View {
    let services: Components.Schemas.ServicesOverview

    var body: some View {
        let summary = services.summary
        let color = summary.alert ? Palette.alert : Palette.ok
        SummaryTile(title: String(localized: "Services"), systemImage: "server.rack", color: color, caption: summary.caption, note: summary.note) {
            TileCount(count: summary.count, color: color)
        }
    }
}

/// Gluetun's VPN: up, the city and the country it comes out at; down, its status and since when.
private struct GluetunTile: View {
    let vpn: Components.Schemas.VpnState

    var body: some View {
        let color = vpn.up ? ServiceLook.color("gluetun") : Palette.alert
        SummaryTile(
            title: ServiceLook.name("gluetun"), systemImage: ServiceLook.symbol("gluetun"), color: color,
            caption: vpn.up ? vpn.placeLines?.city ?? String(localized: "VPN up") : vpn.status,
            note: vpn.up ? vpn.placeLines?.country : vpn.since
        ) {
            Text(vpn.up ? String(localized: "Up") : String(localized: "Down"))
                .font(TileFont.figure)
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
        }
    }
}

/// A figure, what it says under it as readable as a name, and a line more.
private struct SummaryTile<Figure: View>: View {
    let title: String
    let systemImage: String
    let color: Color
    let caption: String
    let note: String?
    @ViewBuilder let figure: Figure

    var body: some View {
        SquareTile {
            TileHeader(title: title, systemImage: systemImage, color: color)
            Spacer(minLength: 6)
            figure
            Text(caption)
                .font(TileFont.headline)
                .foregroundStyle(TileInk.text)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            if let note { TileCaption(text: note) }
        }
        .accessibilityElement(children: .combine)
    }
}
