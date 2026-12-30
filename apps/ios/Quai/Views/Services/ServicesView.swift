import SwiftUI

typealias ServiceState = Components.Schemas.ServiceState

extension Components.Schemas.ServiceState: Identifiable {
    /// Its instance's (GLOSSARY) when the home has several of the service: "qbittorrent-2", "Seedbox".
    var id: String { instance?.id ?? service.rawValue }
    var name: String { instance?.name ?? ServiceLook.name(service.rawValue) }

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

    /// What its row says under its name, and whether in the alert red: that it restarts, or since when it doesn't
    /// answer. Nothing for a service that answers.
    func rowLine(restarting: Bool) -> (text: String, alert: Bool)? {
        if restarting { return (String(localized: "Restarting…"), false) }
        return answers ? nil : (stateLine, true)
    }
}

/// A group of the Services screen: the services that do the same, under its title.
struct ServiceGroup: Identifiable {
    let title: String
    let services: [String]
    var items: [ServiceState] = []
    var id: String { title }

    /// In the screen's order, as the console's Services page has them: what fills the library, what downloads,
    /// what plays, the VPN.
    static var all: [ServiceGroup] {
        [
            .init(title: String(localized: "Library"), services: ["radarr", "sonarr", "prowlarr", "bazarr", "seerr", "reclaimerr", "maintainerr", "cleanuparr", "spotarr"]),
            .init(title: String(localized: "Downloads"), services: ["qbittorrent", "transmission", "deluge", "rtorrent", "sabnzbd", "nzbget"]),
            .init(title: String(localized: "Media servers"), services: ["jellyfin", "plex", "silo"]),
            .init(title: "VPN", services: ["gluetun"]),
        ]
    }
}

extension Components.Schemas.ServicesOverview {
    var notAnswering: [ServiceState] { items.filter { !$0.answers } }

    /// The VPN the screen's summary shows: Gluetun answers, and said it.
    var summedUpVpn: Components.Schemas.VpnState? {
        items.contains { $0.service == .gluetun && $0.answers } ? vpn : nil
    }

    /// The Services screen's list, by group. A service that doesn't answer comes first in its group, and its group
    /// before the others; one that restarts keeps its place. Gluetun is in the summary, when that shows its VPN.
    var groups: [ServiceGroup] {
        let listed = items.filter { summedUpVpn == nil || $0.service != .gluetun }
        func isDown(_ item: ServiceState) -> Bool { !item.answers && !item.isRestarting }
        let filled = ServiceGroup.all.compactMap { group -> ServiceGroup? in
            var group = group
            let own = group.services.flatMap { service in listed.filter { $0.service.rawValue == service } }
            group.items = own.filter(isDown) + own.filter { !isDown($0) }
            return own.isEmpty ? nil : group
        }
        return filled.filter { $0.items.contains(where: isDown) } + filled.filter { !$0.items.contains(where: isDown) }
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
        run(item.id, failing: String(localized: "\(item.name) wasn't restarted")) { try await connection.restart(item) }
    }
}

/// The Services screen, behind the tile: how many services answer and the home's VPN (`ServicesSummary`), then every
/// service by what it does. A row: its site in a tap (at its address at home when it answers there, else from
/// outside), and its menu, where Restart is; not answering, since when, and Restart itself.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var siteOpening = SiteOpening()
    /// One for every row: a row that changes group while Docker works still has its refusal said.
    @State private var asking = Asking()

    private var restarting: Bool { connection.services?.items.contains(where: \.isRestarting) ?? false }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Services"), subtitle: connection.services.flatMap { $0.summedUpVpn == nil ? $0.headline : nil })
        } content: {
            // Never empty: its notes are its services.
            ReadStates(\.services, failing: String(localized: "Can't load the services"), isEmpty: false) {
                if let services = connection.services {
                    if let vpn = services.summedUpVpn { ServicesSummary(services: services, vpn: vpn) }
                    ForEach(services.groups) { group in
                        GroupedSection(header: group.title) {
                            ForEach(group.items) { item in
                                ServiceRow(
                                    item: item,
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

/// One service on the Services screen: its symbol, its name, and its menu (Open, Restart), a long press away too.
/// A tap opens its site. Not answering, since when in the alert red, and Restart in the menu's place.
private struct ServiceRow: View {
    let item: ServiceState
    let opening: Bool
    /// Docker restarts it, or it doesn't answer again yet.
    let restarting: Bool
    let open: (ServiceState) -> Void
    let restart: () -> Void
    @State private var confirmingRestart = false

    private var hasActions: Bool { item.hasSite || item.canRestart }
    private var offersRestart: Bool { !item.answers && !restarting && item.canRestart }

    var body: some View {
        HStack(spacing: 0) {
            main
            if offersRestart {
                Button("Restart") { confirmingRestart = true }
                    .buttonStyle(FixButtonStyle(prominent: false))
                    .fixedSize()
                    .padding(.trailing, 14)
                    .accessibilityLabel("Restart \(item.name)")
            } else if hasActions {
                menu
            }
        }
        // The row alone lifts under a long press, with the tile's own colour behind it.
        .background(Palette.tile)
        .contentShape(.contextMenuPreview, Rectangle())
        .contextMenu { actions }
        .confirmsRestart(of: item.name, isPresented: $confirmingRestart, restart: restart)
    }

    /// The row but its menu: what a tap is for.
    @ViewBuilder private var main: some View {
        if item.hasSite {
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
            SymbolSquare(systemImage: ServiceLook.symbol(item.id), color: ServiceLook.color(item.id), size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(QuaiFont.body.weight(.semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                if let line = item.rowLine(restarting: restarting) {
                    HStack(spacing: 6) {
                        if line.alert { Circle().fill(Palette.alert).frame(width: 7, height: 7) }
                        Text(line.text)
                    }
                    .font(QuaiFont.caption)
                    .foregroundStyle(line.alert ? Palette.alert : Palette.secondaryText)
                }
            }
            Spacer(minLength: 8)
            if opening || restarting { ProgressView().controlSize(.small) }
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
}
