import SwiftUI

/// The Settings tab: this iPhone's Live Activities (its flows), its notifications (Alerts, To fix,
/// Upcoming; Alerts also holds the home's), what else is set on this iPhone (appearance, theme, requester),
/// the posters, the connection, help, disconnecting.
struct SettingsView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var confirmDisconnect = false
    /// The bytes of the posters kept on this iPhone; nil until read.
    @State private var postersBytes: Int?
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.automatic

    private var host: String { connection.serverURL?.host() ?? connection.serverURL?.absoluteString ?? "—" }

    /// The demo home is left, for a home of one's own.
    private var isDemo: Bool { PairingLink.isDemo(connection.serverURL) }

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
            fixes: connection.fixSettings,
            homeVersion: connection.health?.version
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

                    // Until Spotted has its Home tile: reached from here, in a home that has Spotarr.
                    if connection.offersSpotted {
                        GroupedSection {
                            NavigationLink {
                                SpottedView()
                            } label: {
                                ListRow(title: "Spotted", systemImage: ServiceLook.symbol("spotarr"), iconColor: ServiceLook.color("spotarr"), chevron: true)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("spotted")
                        }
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
                        MenuPickerRow(title: "Appearance", systemImage: "circle.lefthalf.filled", selection: $appearance, options: Array(Appearance.allCases), label: \.label)
                            .accessibilityIdentifier("appearance")
                        NavigationLink {
                            ThemeView()
                        } label: {
                            ListRow(title: "Theme", systemImage: "paintpalette.fill", value: CurrentTheme.shared.choice.theme.label, chevron: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("theme")
                        // Straight to Radarr and Sonarr, or requested in Seerr: nothing to choose without Seerr.
                        if connection.offersRequester { RequesterPicker() }
                        // Whose playbacks it follows: nothing to choose without a media server.
                        // Temporary (docs/temporary-code.md): a Quai Home from before a playback flow chose its viewers.
                        if connection.offersViewers, !connection.playbackFlowsFollow {
                            NavigationLink {
                                ViewersView()
                            } label: {
                                ListRow(title: "Viewers", systemImage: "person.2.fill", iconColor: Palette.secondaryText, chevron: true) {
                                    Text(connection.followedViewers.value).lineLimit(1)
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("viewers")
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
                            ListRow(title: url.hostAndPort) {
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

                    HelpSection()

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
            .task(id: connection.reaches(.seerr)) {
                if connection.reaches(.seerr) { try? await connection.loadSeerrUsers() }
            }
            // Again on coming back from a flow, to say what it changed there.
            .onAppear { Task { await connection.loadPreferences() } }
        }
    }
}
