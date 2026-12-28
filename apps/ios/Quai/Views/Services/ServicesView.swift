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

    /// Whether Quai Home found its container (GLOSSARY): Restart is offered.
    var canRestart: Bool { container != nil }

    /// A restart was asked from Quai, and it doesn't answer again yet.
    var isRestarting: Bool { isRestarting(at: Date()) }

    /// For 2 minutes at most, as Quai Home says it: an answer kept from before, read again later, restarts nothing.
    func isRestarting(at now: Date) -> Bool {
        guard let since = container?.restartingSince else { return false }
        return now.timeIntervalSince1970 * 1000 - since < 120_000
    }

    /// What its row says under its name, and whether in the alert red: that it restarts, since when it doesn't
    /// answer, or Gluetun's VPN. Nothing for a service that answers and has no more to say.
    func rowLine(vpn: Components.Schemas.VpnState?, restarting: Bool) -> (text: String, alert: Bool)? {
        if restarting { return (String(localized: "Restarting…"), false) }
        if !answers { return (stateLine, true) }
        guard service == .gluetun, let vpn else { return nil }
        return (vpn.stateLine, !vpn.up)
    }
}

/// The Services screen's groups, in its order, as the console's Services page has them: what fills the library,
/// what downloads, what plays, the VPN.
enum ServiceGroups {
    static let all: [[String]] = [
        ["radarr", "sonarr", "prowlarr", "bazarr", "seerr", "reclaimerr", "maintainerr", "cleanuparr", "spotarr"],
        ["qbittorrent", "transmission", "deluge", "rtorrent", "sabnzbd", "nzbget"],
        ["jellyfin", "plex", "silo"],
        ["gluetun"],
    ]
}

extension Components.Schemas.ServicesOverview {
    var notAnswering: [ServiceState] { items.filter { !$0.answers } }

    /// The Services screen's list: the services that don't answer first, then the others by group
    /// (`ServiceGroups`). One that restarts keeps its place among those, answering or not: its row doesn't move twice.
    var groups: [[ServiceState]] {
        let down = items.filter { !$0.answers && !$0.isRestarting }
        let others = items.filter { $0.answers || $0.isRestarting }
        let known = Set(ServiceGroups.all.joined())
        let grouped = ServiceGroups.all.map { group in others.filter { group.contains($0.id) } }
        return ([down] + grouped + [others.filter { !known.contains($0.id) }]).filter { !$0.isEmpty }
    }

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

extension View {
    /// Restart (GLOSSARY) is confirmed each time, in a dialog hung on the view it was asked from.
    func confirmsRestart(of name: String, isPresented: Binding<Bool>, restart: @escaping () -> Void) -> some View {
        confirmationDialog("Restart \(name)?", isPresented: isPresented, titleVisibility: .visible) {
            Button("Restart", action: restart)
            Button("Cancel", role: .cancel) {}
        }
    }
}

extension Asking {
    /// Has Docker restart a service's container: it takes a few seconds, what asked waits, a refusal is said.
    func restart(_ item: ServiceState, on connection: Connection) {
        run(item.id, failing: String(localized: "\(item.name) wasn't restarted")) { try await connection.restart(item.service) }
    }
}

/// The Services screen, behind the tile: a list, the services that don't answer first, then the others by what
/// they do. A row: the service's state, its version, its site in a tap (at its address at home when it answers
/// there, else from outside), and its menu, where Restart is.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var siteOpening = SiteOpening()
    /// One for every row: a row that changes group while Docker works still has its refusal said.
    @State private var asking = Asking()

    private var restarting: Bool { connection.services?.items.contains(where: \.isRestarting) ?? false }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Services"), subtitle: connection.services?.headline)
        } content: {
            // Never empty: its notes are its services.
            ReadStates(\.services, failing: String(localized: "Can't load the services"), isEmpty: false) {
                if let services = connection.services {
                    ForEach(services.groups, id: \.first?.id) { group in
                        GroupedSection {
                            ForEach(group) { item in
                                ServiceRow(
                                    item: item,
                                    vpn: services.vpn,
                                    opening: siteOpening.isOpening(item.id),
                                    restarting: item.isRestarting || asking.isWaiting(for: item.id),
                                    open: open,
                                    restart: { asking.restart(item, on: connection) }
                                )
                            }
                        }
                    }
                }
            } empty: {
                EmptyView()
            }
        }
        .failureAlert(asking)
        .refreshable { await connection.loadServices(now: true) }
        .task { await connection.loadServices() }
        // A restart, asked from here or from another iPhone: read again until the service answers.
        .task(id: restarting) {
            while restarting, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if Task.isCancelled { return }
                await connection.loadServices(now: true)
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

/// One service on the Services screen: its symbol with a dot for its state, its name, what it has to say under
/// it, its version, and its menu (Open, Restart), a long press away too. A tap opens its site; Gluetun's row
/// unfolds to its VPN's address and the port forwarded, and, its VPN down, opens the Alerts, where Restart the VPN is.
private struct ServiceRow: View {
    let item: ServiceState
    /// The home's VPN, which Gluetun's row says.
    let vpn: Components.Schemas.VpnState?
    let opening: Bool
    /// Docker restarts it, or it doesn't answer again yet.
    let restarting: Bool
    let open: (ServiceState) -> Void
    let restart: () -> Void
    @State private var confirmingRestart = false
    @State private var unfolded = false

    private var ownVpn: Components.Schemas.VpnState? { item.service == .gluetun ? vpn : nil }
    private var line: (text: String, alert: Bool)? { item.rowLine(vpn: vpn, restarting: restarting) }
    private var hasActions: Bool { item.hasSite || item.canRestart }
    /// What unfolds: where the VPN comes out, while it is up and Gluetun said it.
    private var unfolds: Bool { ownVpn?.up == true && (ownVpn?.address != nil || ownVpn?.port != nil) }

    private var dot: Color {
        if restarting { return Palette.tertiaryText }
        return item.answers && ownVpn?.up != false ? Palette.ok : Palette.alert
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                main
                if hasActions { menu }
            }
            // The row alone lifts under a long press, with the tile's own colour behind it.
            .background(Palette.tile)
            .contentShape(.contextMenuPreview, Rectangle())
            .contextMenu { actions }
            .confirmsRestart(of: item.name, isPresented: $confirmingRestart, restart: restart)
            if unfolded, unfolds, let ownVpn {
                if let address = ownVpn.address { detail(String(localized: "Address"), address) }
                if let port = ownVpn.port { detail(String(localized: "Forwarded port"), port) }
            }
        }
    }

    /// The row but its menu: what a tap is for.
    @ViewBuilder private var main: some View {
        if unfolds {
            Button { withAnimation(.snappy) { unfolded.toggle() } } label: { label }
                .buttonStyle(TileButtonStyle(isPart: true))
                .accessibilityHint("Shows its address and the port forwarded")
                .accessibilityAddTraits(unfolded ? .isSelected : [])
        } else if let ownVpn, !ownVpn.up, item.answers {
            NavigationLink { AlertsView() } label: { label }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the alerts, where the VPN restarts")
        } else if item.hasSite {
            Button { open(item) } label: { label }
                .buttonStyle(TileButtonStyle(isPart: true))
                .disabled(opening)
                .accessibilityHint("Opens \(item.name)'s site")
                .accessibilityIdentifier("open-site-\(item.id)")
        } else {
            label.accessibilityElement(children: .combine)
        }
    }

    private var label: some View {
        HStack(spacing: 12) {
            ServiceSymbol(service: item.id, dot: dot)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                if let line {
                    Text(line.text)
                        .font(QuaiFont.caption)
                        .foregroundStyle(line.alert ? Palette.alert : Palette.secondaryText)
                }
            }
            Spacer(minLength: 8)
            if opening || restarting {
                ProgressView().controlSize(.small)
            } else if let version = item.shownVersion {
                ServiceVersion(version: version, font: QuaiFont.caption, arrow: .system(.caption2, weight: .semibold), ink: Palette.secondaryText)
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, hasActions ? 0 : 14)
        .rowHeight(60)
        .contentShape(Rectangle())
    }

    private var menu: some View {
        Menu { actions } label: {
            Image(systemName: "ellipsis")
                .font(.system(.body, weight: .semibold))
                .foregroundStyle(Palette.secondaryText)
                .frame(width: 48, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(verbatim: "\(item.name), \(String(localized: "More"))"))
        .accessibilityIdentifier("service-menu-\(item.id)")
    }

    @ViewBuilder private var actions: some View {
        if item.hasSite {
            Button { open(item) } label: { Label("Open", systemImage: "arrow.up.right") }
        }
        if item.canRestart {
            Button { confirmingRestart = true } label: { Label("Restart", systemImage: "arrow.clockwise") }
                .disabled(restarting)
        }
    }

    private func detail(_ title: String, _ value: String) -> some View {
        VStack(spacing: 0) {
            Rectangle().fill(Palette.separator).frame(height: 1)
            ListRow(title: title, value: value).textSelection(.enabled)
        }
    }
}

/// A service's symbol in its colour, with a dot for its state at its corner.
private struct ServiceSymbol: View {
    let service: String
    let dot: Color

    var body: some View {
        Image(systemName: ServiceLook.symbol(service))
            .font(.system(.subheadline, weight: .semibold))
            .foregroundStyle(ServiceLook.color(service))
            .frame(width: 34, height: 34)
            .background(ServiceLook.color(service).opacity(0.16), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(alignment: .bottomTrailing) {
                Circle().fill(dot)
                    .frame(width: 10, height: 10)
                    .overlay(Circle().strokeBorder(Palette.tile, lineWidth: 2))
                    .offset(x: 3, y: 3)
            }
            .accessibilityHidden(true)
    }
}
