import SwiftUI

/// The Settings tab: this iPhone's Live Activities (its flows), its notifications (Alerts, To fix,
/// Upcoming; Alerts also holds the home's), what else is set on this iPhone (Home tiles, requester),
/// the posters, the connection, disconnecting.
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

    /// A flow's row: how many Jellyfin devices a playback flow follows, else nothing (a flow
    /// listed is shown; one this iPhone doesn't want is deleted).
    static func state(of flow: Components.Schemas.IphoneFlow) -> String {
        guard flow.subject == .playback, let devices = flow.filter.devices, !devices.isEmpty else { return "" }
        return devices.count == 1 ? "1 device" : "\(devices.count) devices"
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

                    GroupedSection(header: "On this iPhone") {
                        NavigationLink {
                            HomeTilesView()
                        } label: {
                            ListRow(title: "Home tiles", systemImage: "square.grid.2x2.fill", iconColor: Palette.accent, chevron: true)
                        }
                        .buttonStyle(.plain)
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
            .task { try? await connection.loadAlertSettings() }
            .task { try? await connection.loadFixSettings() }
            .task { postersBytes = await Posters.shared.keptBytes() }
            // Again on coming back from a flow, to say what it changed there.
            .onAppear { Task { await connection.loadPreferences() } }
        }
    }
}
