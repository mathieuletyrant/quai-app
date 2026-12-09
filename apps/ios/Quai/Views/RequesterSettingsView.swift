import SwiftUI

/// Settings → Request as: nobody, and this iPhone adds titles straight to Radarr and Sonarr (GLOSSARY:
/// Add); or the Seerr user its requests are made for, through Seerr. Saved on the server, per
/// iPhone, so each person of the house requests as themselves.
struct RequesterSettingsView: View {
    @Environment(Connection.self) private var connection
    @State private var status: String?

    /// As Connection keeps them: shown at once, read again behind.
    private var preferences: Components.Schemas.DevicePreferences? { connection.devicePreferences }
    private var users: Components.Schemas.SeerrUsers? { connection.seerrUsers }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let users, let preferences {
                    switch users.status {
                    case .ok:
                        GroupedSection(footer: footer) {
                            RequesterRow(name: "Nobody", detail: "Add straight to Radarr and Sonarr", selected: preferences.seerrUserId == nil) {
                                choose(nil)
                            }
                            ForEach(users.items, id: \.id) { user in
                                RequesterRow(name: user.name, selected: preferences.seerrUserId == user.id) { choose(user.id) }
                            }
                        }
                    case .notConfigured:
                        MessageTile(title: "No Seerr", message: "Add Seerr in the console.", systemImage: "person.crop.circle.badge.questionmark", color: Palette.toFix)
                    case .outdated:
                        MessageTile(title: "Update Quai Home", message: "Update Quai Home to request.", systemImage: "arrow.down.circle.fill", color: Palette.toFix)
                    case .unavailable:
                        MessageTile(title: "Seerr didn't answer", message: "Come back in a moment.", systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                    }
                } else if status == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                }
                if let status {
                    Text(status)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.toFix)
                        .padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle("Request as")
        .navigationBarTitleDisplayMode(.large)
        .toolbar(.visible, for: .navigationBar)
        .task { await refresh() }
    }

    private var footer: String {
        "Nobody: titles go straight to Radarr and Sonarr, now, for later or for a series' next seasons. Someone: requested through Seerr as them; their approvals and quotas apply."
    }

    /// Reads them again; a failure is said only when nothing was read.
    private func refresh() async {
        do {
            try await connection.readPreferences()
            try await connection.loadSeerrUsers()
            status = nil
        } catch {
            if preferences == nil || users == nil { status = error.message(replacing: status) }
        }
    }

    private func choose(_ userId: Int?) {
        guard var next = preferences, next.seerrUserId != userId else { return }
        next.seerrUserId = userId
        let saved = next
        Task {
            do {
                try await connection.save(saved)
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }
}

private struct RequesterRow: View {
    let name: String
    var detail: String?
    let selected: Bool
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    if let detail {
                        Text(detail).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                    }
                }
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Palette.accent)
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
