import SwiftUI

typealias ServiceState = Components.Schemas.ServiceState

extension Components.Schemas.ServiceState: Identifiable {
    var id: String { service.rawValue }
    var name: String { ServiceLook.name(service.rawValue) }

    /// "no answer since 4:31 PM", "didn't answer".
    var notAnswering: String {
        guard let since = notAnsweringSince else { return String(localized: "didn't answer") }
        let time = Date(timeIntervalSince1970: since / 1000).formatted(date: .omitted, time: .shortened)
        return String(localized: "no answer since \(time)")
    }

    /// Whether Quai Home gave a web address to open its site at.
    var hasSite: Bool { !(webUrls ?? []).isEmpty }

    /// Under its name on the Services screen when it doesn't answer: "No answer since 4:31 PM".
    var stateLine: String { notAnswering.prefix(1).uppercased() + notAnswering.dropFirst() }
}

extension Components.Schemas.ServicesOverview {
    var notAnswering: [ServiceState] { items.filter { !$0.answers } }

    /// The Services screen's grid: the services that answer, each a tap from its site. Gluetun is
    /// the VPN's card when it says its VPN, unless it has a site to open.
    var answering: [ServiceState] {
        items.filter { $0.answers && !($0.service == .gluetun && vpn != nil && !$0.hasSite) }
    }

    /// Whether a service of the grid has no arrow: the note under it says why.
    var missesASite: Bool { answering.contains { !$0.hasSite } }

    /// "All 7 answer", "6 of 7 answer".
    var headline: String {
        if notAnswering.isEmpty { return items.count == 1 ? String(localized: "It answers") : String(localized: "All \(items.count) answer") }
        let answer = items.count - notAnswering.count
        return String(localized: "\(answer) of \(items.count) answer")
    }

    /// The small tile, said by VoiceOver: "Services, All 9 answer, VPN up · Amsterdam, Netherlands".
    var spoken: String {
        ([String(localized: "Services"), headline] + notAnswering.map { String(localized: "\($0.name) down") } + [vpn?.longLine].compactMap(\.self)).joined(separator: ", ")
    }

    /// The tile's last line: the first service that doesn't answer.
    var footnote: (text: String, color: Color)? {
        notAnswering.first.map { (String(localized: "\($0.name): \($0.notAnswering)"), TileInk.alert) }
    }
}

/// The Services screen, behind the tile: the services that don't answer first, then the home's VPN,
/// then the others in a grid, each one's site in one tap, at its address at home when it answers
/// there, else from outside.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var siteOpening = SiteOpening()

    /// Two services on a line, one at the accessibility text sizes: a name is read whole.
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Metrics.tileSpacing), count: textSize.isAccessibilitySize ? 1 : 2)
    }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Services"), subtitle: connection.services?.headline)
        } content: {
            // Never empty: its notes are its services.
            ReadStates(\.services, failing: String(localized: "Can't load the services"), isEmpty: false) {
                if let services = connection.services { sections(services) }
            } empty: {
                EmptyView()
            }
        }
        .refreshable { await connection.loadServices(now: true) }
        .task { await connection.loadServices() }
    }

    @ViewBuilder private func sections(_ services: Components.Schemas.ServicesOverview) -> some View {
        if !services.notAnswering.isEmpty {
            GroupedSection {
                ForEach(services.notAnswering) { item in
                    ServiceButton(item: item, opening: siteOpening.isOpening(item.id), open: open) { NotAnsweringRow(item: item, opening: $0) }
                }
            }
        }
        if let vpn = services.vpn { VpnSection(vpn: vpn) }
        if !services.answering.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                LazyVGrid(columns: columns, spacing: Metrics.tileSpacing) {
                    ForEach(services.answering) { item in
                        ServiceButton(item: item, opening: siteOpening.isOpening(item.id), open: open) { ServiceCell(item: item, opening: $0) }
                    }
                }
                if services.missesASite {
                    Text("A service without an arrow has no site set. Set it in the console's Services page.")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .padding(.horizontal, 16)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func open(_ item: ServiceState) {
        Task {
            await siteOpening.open(item.id, finding: {
                await connection.siteToOpen(item.webUrls)
            }, open: { openURL($0) })
        }
    }
}

/// A service on the Services screen: a tap opens its site, when it has one.
private struct ServiceButton<Label: View>: View {
    let item: ServiceState
    let opening: Bool
    let open: (ServiceState) -> Void
    /// Drawn with whether its site is being opened.
    @ViewBuilder let label: (_ opening: Bool) -> Label

    var body: some View {
        if item.hasSite {
            Button { open(item) } label: { label(opening) }
                .buttonStyle(TileButtonStyle(isPart: !item.answers))
                .disabled(opening)
                .accessibilityHint("Opens \(item.name)'s site")
                .accessibilityIdentifier("open-site-\(item.id)")
        } else {
            label(false)
                .accessibilityElement(children: .combine)
                .accessibilityHint("No site set")
        }
    }
}

/// The arrow of a service whose site opens in a tap, a spinner while Quai finds which address answers.
struct SiteArrow: View {
    let item: ServiceState
    let opening: Bool

    var body: some View {
        if opening {
            ProgressView().controlSize(.small)
        } else if item.hasSite {
            Image(systemName: "arrow.up.right")
                .font(.system(.footnote, weight: .semibold))
                .foregroundStyle(Palette.tertiaryText)
                .accessibilityHidden(true)
        }
    }
}

/// A service that answers: its dot, its name.
private struct ServiceCell: View {
    let item: ServiceState
    let opening: Bool

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Palette.ok).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(item.name)
                .font(QuaiFont.body)
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 4)
            SiteArrow(item: item, opening: opening)
        }
        .padding(.horizontal, 14)
        .rowHeight(56)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .contentShape(Rectangle())
    }
}

/// A service that doesn't answer: since when, in the alert red.
private struct NotAnsweringRow: View {
    let item: ServiceState
    let opening: Bool

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Palette.alert).frame(width: 10, height: 10).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
                Text(item.stateLine)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.alert)
            }
            Spacer(minLength: 8)
            SiteArrow(item: item, opening: opening)
        }
        .padding(.horizontal, 14)
        .rowHeight(60)
        .contentShape(Rectangle())
    }
}

/// The home's VPN, under Gluetun's name as the services around it: up, where it comes out, its address
/// and the port forwarded; down, its status and since when, opening the Alerts, where Restart the VPN is.
private struct VpnSection: View {
    let vpn: Components.Schemas.VpnState

    var body: some View {
        GroupedSection {
            if vpn.up {
                state
                if let address = vpn.address { ListRow(title: String(localized: "Address"), value: address).textSelection(.enabled) }
                if let port = vpn.port { ListRow(title: String(localized: "Forwarded port"), value: port).textSelection(.enabled) }
            } else {
                NavigationLink { AlertsView() } label: { state }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the alerts, where the VPN restarts")
            }
        }
        .accessibilityIdentifier("vpn-section")
    }

    private var state: some View {
        HStack(spacing: 12) {
            Image(systemName: "lock.shield.fill")
                .font(.system(.body, weight: .semibold))
                .foregroundStyle(vpn.up ? Palette.ok : Palette.alert)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(ServiceLook.name("gluetun"))
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
                Text(vpn.stateLine)
                    .font(QuaiFont.caption)
                    .foregroundStyle(vpn.up ? Palette.secondaryText : Palette.alert)
            }
            Spacer(minLength: 8)
            if !vpn.up {
                Image(systemName: "chevron.right")
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(.horizontal, 14)
        .rowHeight(60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
