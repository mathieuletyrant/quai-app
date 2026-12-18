import SwiftUI
import UIKit

/// The Settings tab: this iPhone's Live Activities (its flows), its notifications (Alerts, To fix,
/// Upcoming; Alerts also holds the home's), what else is set on this iPhone (appearance, theme, requester),
/// the posters, the connection, disconnecting.
struct SettingsView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var confirmDisconnect = false
    /// The diagnostics were just copied: the button says so for a moment.
    @State private var copiedDiagnostics = false
    /// The bytes of the posters kept on this iPhone; nil until read.
    @State private var postersBytes: Int?
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.automatic

    private var host: String { connection.serverURL?.host() ?? connection.serverURL?.absoluteString ?? "—" }

    /// The demo home is left, for a home of one's own.
    private var isDemo: Bool { PairingLink.isDemo(connection.serverURL) }

    /// "umbrel.local:3078", "quai.example.com".
    private static func address(_ url: URL) -> String {
        guard let host = url.host() else { return url.absoluteString }
        return url.port.map { "\(host):\($0)" } ?? host
    }

    private var statusColor: Color {
        switch connection.status {
        case .connecting: Palette.secondaryText
        case .connected: Palette.ok
        case .unreachable: Palette.toFix
        }
    }

    /// The header names, never their values: "CF-Access-Client-Id, CF-Access-Client-Secret".
    private var headerSummary: String {
        let names = connection.accessHeaders.map(\.name)
        return names.isEmpty ? "None" : names.joined(separator: ", ")
    }

    /// A flow's row: how many players a playback flow follows, else nothing (a flow
    /// listed is shown; one this iPhone doesn't want is deleted).
    static func state(of flow: Components.Schemas.IphoneFlow) -> String {
        guard flow.subject == .playback, let devices = flow.filter.devices, !devices.isEmpty else { return "" }
        return devices.count == 1 ? "1 player" : "\(devices.count) players"
    }

    /// "3.15.2", or nothing until Quai Home answered.
    private var homeVersion: String { connection.health?.version ?? "" }

    /// "3.16.0 is out" when a newer Quai Home is.
    nonisolated static func updateLabel(_ update: Components.Schemas.HomeUpdate?) -> String? {
        update.map { "\($0.version) is out" }
    }

    /// "2 of 3", "None"; nil until the preferences are read: the row then shows no value rather
    /// than a wrong one.
    private func notificationSummary(_ page: NotificationPage) -> String? {
        guard let preferences = connection.devicePreferences else { return nil }
        let services = connection.alerts?.services?.map(\.rawValue)
        return NotificationRows.summary(NotificationRows.count(
            page,
            preferences: preferences,
            services: services,
            alerts: connection.alertSettings,
            fixes: connection.fixSettings
        ))
    }

    var body: some View {
        NavigationStack {
            Screen {
                TabHeader(eyebrow: "\(connection.status.label) · \(host)", title: "Settings")
            } content: {
                VStack(alignment: .leading, spacing: 18) {
                    GroupedSection {
                        HStack(spacing: 12) {
                            Text("Q")
                                .font(.system(size: 17, weight: .bold))
                                .foregroundStyle(Palette.accent)
                                .frame(width: 40, height: 40)
                                .background(Palette.avatarFill, in: Circle())
                            TitleAndValue {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Quai Cloud").font(QuaiFont.bodyEmphasized).foregroundStyle(Palette.primaryText)
                                    Text(host).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).lineLimit(1)
                                }
                            } value: {
                                Text(connection.status.label.lowercased())
                                    .font(QuaiFont.subheadline)
                                    .foregroundStyle(statusColor)
                            }
                        }
                        .padding(.horizontal, 14)
                        .rowHeight(64)
                        // The one place, with the Home title's red dot, that says why the server is out of reach.
                        if let error = connection.lastError {
                            Text(error)
                                .font(QuaiFont.caption)
                                .foregroundStyle(Palette.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 14)
                                .padding(.bottom, 12)
                        }
                    }

                    GroupedSection(header: "Live Activities") {
                        NavigationLink {
                            FlowsView()
                        } label: {
                            ListRow(
                                title: "Flows",
                                systemImage: "bolt.horizontal.fill",
                                iconColor: Palette.downloads,
                                value: connection.flows.map { "\($0.count)" } ?? "",
                                chevron: true
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    GroupedSection(header: "Notifications") {
                        ForEach(NotificationPage.allCases, id: \.self) { page in
                            NavigationLink {
                                NotificationSettingsView(page: page)
                            } label: {
                                ListRow(title: page.title, systemImage: page.systemImage, iconColor: page.color, value: notificationSummary(page) ?? "", chevron: true)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // The Home is arranged on the Home.
                    GroupedSection(header: "On this iPhone") {
                        Menu {
                            Picker("Appearance", selection: $appearance) {
                                ForEach(Appearance.allCases) { Text($0.label).tag($0) }
                            }
                        } label: {
                            ListRow(title: "Appearance", systemImage: "circle.lefthalf.filled", iconColor: Palette.accent) {
                                HStack(spacing: 4) {
                                    Text(appearance.label)
                                    Image(systemName: "chevron.up.chevron.down").font(.system(.caption2, weight: .semibold))
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("appearance")
                        NavigationLink {
                            ThemeView()
                        } label: {
                            ListRow(title: "Theme", systemImage: "paintpalette.fill", value: CurrentTheme.shared.choice.theme.label, chevron: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("theme")
                        // Who requests in Seerr: nothing to choose without Seerr.
                        if connection.reaches(.seerr) {
                            NavigationLink {
                                RequesterSettingsView()
                            } label: {
                                ListRow(title: "Request as", systemImage: "person.crop.circle", iconColor: Palette.requests, chevron: true)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    GroupedSection(header: "Posters") {
                        ListRow(title: "Kept", value: postersBytes.map { Format.bytes(Double($0)) } ?? "…")
                        Button {
                            Posters.shared.clear()
                            postersBytes = 0
                        } label: {
                            HStack {
                                Text("Clear posters").font(QuaiFont.body).foregroundStyle(Palette.accent)
                                Spacer()
                            }
                            .padding(.horizontal, 14)
                            .rowHeight(48)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(postersBytes == 0)
                        .accessibilityIdentifier("clear-posters")
                    }

                    if !connection.consoleURLs.isEmpty {
                        GroupedSection {
                            Button {
                                Task { if let console = await connection.consoleToOpen() { openURL(console) } }
                            } label: {
                                ListRow(title: "Open the console", systemImage: "macwindow", iconColor: Palette.accent, chevron: true)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    GroupedSection(header: "Connection") {
                        ForEach(connection.serverURLs, id: \.self) { url in
                            ListRow(title: Self.address(url)) {
                                if url == connection.serverURL { Text("In use") }
                            }
                        }
                        NavigationLink {
                            AccessHeadersView()
                        } label: {
                            ListRow(title: "Access headers", chevron: true) {
                                Text(headerSummary).lineLimit(1)
                            }
                        }
                        .buttonStyle(.plain)
                        ListRow(title: "Push server", value: Connection.apnsEnvironment == .development ? "Development (Xcode)" : "Production")
                    }

                    GroupedSection(header: "About") {
                        ListRow(title: "Quai app", value: Diagnostics.appVersion(.main))
                        WhatsNewRow()
                        ListRow(title: "Quai Home") {
                            if let update = Self.updateLabel(connection.health?.update) {
                                Text(update).foregroundStyle(Palette.toFix)
                            } else {
                                Text(homeVersion)
                            }
                        }
                        if connection.health?.update != nil {
                            Text("A newer Quai Home is out. Update it where you installed it: your server's app store, or its new image. This iPhone stays paired.")
                                .font(QuaiFont.caption)
                                .foregroundStyle(Palette.secondaryText)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 14)
                                .padding(.bottom, 12)
                        }
                        ListRow(title: "Quai Cloud", value: connection.health?.cloudVersion ?? "—")
                        Button {
                            UIPasteboard.general.string = connection.diagnostics()
                            copiedDiagnostics = true
                            Task {
                                try? await Task.sleep(for: .seconds(2))
                                copiedDiagnostics = false
                            }
                        } label: {
                            HStack {
                                Text(copiedDiagnostics ? "Copied" : "Copy diagnostics").font(QuaiFont.body).foregroundStyle(Palette.accent)
                                Spacer()
                            }
                            .padding(.horizontal, 14)
                            .rowHeight(48)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("copy-diagnostics")
                    }

                    GroupedSection {
                        Button { confirmDisconnect = true } label: {
                            HStack {
                                Text(isDemo ? "Leave the demo home" : "Disconnect this iPhone").font(QuaiFont.body).foregroundStyle(Palette.alert)
                                Spacer()
                            }
                            .padding(.horizontal, 14)
                            .rowHeight(48)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .confirmationDialog(isDemo ? "Leave the demo home?" : "Disconnect from the server?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button(isDemo ? "Leave" : "Disconnect", role: .destructive) { connection.leave() }
            }
            // Which services Quai Home reaches decides the settings worth offering.
            .task { await connection.loadAlerts() }
            .task { try? await connection.loadAlertSettings() }
            .task { try? await connection.loadFixSettings() }
            .task { postersBytes = await Posters.shared.keptBytes() }
            .task { await connection.loadHealth() }
            // Again on coming back from a flow, to say what it changed there.
            .onAppear { Task { await connection.loadPreferences() } }
        }
    }
}
