import SwiftUI

/// The Settings tab: what is set on this iPhone (flows, Home tiles, alerts, Upcoming's notifications,
/// requester), the posters, the connection, disconnecting.
struct SettingsView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var confirmDisconnect = false
    /// The bytes of the posters kept on this iPhone; nil until read.
    @State private var postersBytes: Int?

    private var host: String { connection.serverURL?.host() ?? connection.serverURL?.absoluteString ?? "—" }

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

    /// A flow's row: "On", "Off", "Off in the console", or how many Jellyfin devices it follows.
    static func state(of flow: Components.Schemas.FlowSummary, _ preference: Components.Schemas.FlowPreference) -> String {
        if !flow.enabled { return "Off in the console" }
        if !preference.enabled { return "Off" }
        guard flow.subject == .playback, let devices = preference.devices else { return "On" }
        switch devices.count {
        case 0: return "No device"
        case 1: return "1 device"
        default: return "\(devices.count) devices"
        }
    }

    /// "3 on", "Off": a row's summary of what is on behind it.
    nonisolated static func onSummary(_ count: Int) -> String {
        count == 0 ? "Off" : "\(count) on"
    }

    /// A flow this iPhone shows: on in the console and here.
    nonisolated static func isOn(_ flow: Components.Schemas.FlowSummary, _ preference: Components.Schemas.FlowPreference) -> Bool {
        flow.enabled && preference.enabled
    }

    /// Nil until the preferences are read: the row then shows no value rather than a wrong one.
    private func notificationSummary(_ page: NotificationPage) -> String? {
        guard let preferences = connection.devicePreferences else { return nil }
        let home = connection.alerts?.services?.map(\.rawValue)
        return Self.onSummary(NotificationRows.onCount(page, preferences: preferences, enabled: connection.alerts?.enabled, home: home))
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
                                .background(Color(hex: "#1E3A35"), in: Circle())
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Quai Cloud").font(QuaiFont.bodyEmphasized).foregroundStyle(Palette.primaryText)
                                Text(host).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            Text(connection.status.label.lowercased())
                                .font(QuaiFont.subheadline)
                                .foregroundStyle(statusColor)
                        }
                        .padding(.horizontal, 14)
                        .frame(minHeight: 64)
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

                    GroupedSection(header: "On this iPhone") {
                        if let flows = connection.flows, !flows.isEmpty {
                            NavigationLink {
                                FlowsView()
                            } label: {
                                ListRow(
                                    title: "Flows",
                                    systemImage: "bolt.horizontal.fill",
                                    iconColor: Palette.downloads,
                                    value: Self.onSummary(flows.filter { Self.isOn($0, connection.flowPreference($0.id)) }.count),
                                    chevron: true
                                )
                            }
                            .buttonStyle(.plain)
                        }
                        NavigationLink {
                            HomeTilesView()
                        } label: {
                            ListRow(title: "Home tiles", systemImage: "square.grid.2x2.fill", iconColor: Palette.accent, chevron: true)
                        }
                        .buttonStyle(.plain)
                        ForEach(NotificationPage.allCases, id: \.self) { page in
                            NavigationLink {
                                NotificationSettingsView(page: page)
                            } label: {
                                ListRow(title: page.title, systemImage: page.systemImage, iconColor: page.color, value: notificationSummary(page) ?? "", chevron: true)
                            }
                            .buttonStyle(.plain)
                        }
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
                            .frame(minHeight: 48)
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

                    GroupedSection {
                        Button { confirmDisconnect = true } label: {
                            HStack {
                                Text("Disconnect this iPhone").font(QuaiFont.body).foregroundStyle(Palette.alert)
                                Spacer()
                            }
                            .padding(.horizontal, 14)
                            .frame(minHeight: 48)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .confirmationDialog("Disconnect from the server?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) { connection.disconnect() }
            }
            // Which services Quai Home reaches decides the settings worth offering.
            .task { await connection.loadAlerts() }
            .task { postersBytes = await Posters.shared.keptBytes() }
            // Again on coming back from a flow, to say what it changed there.
            .onAppear { Task { await connection.loadPreferences() } }
        }
    }
}
