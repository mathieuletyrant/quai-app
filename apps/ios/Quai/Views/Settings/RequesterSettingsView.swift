import SwiftUI

/// Settings → Add or request, as profiles to pick: straight to Radarr and Sonarr (GLOSSARY: Add), or
/// requested through Seerr as one of its users (GLOSSARY: Requester). Saved on the server, per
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
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 12)], spacing: 12) {
                            RequesterTile(name: "Directly", detail: "Radarr · Sonarr", selected: preferences.seerrUserId == nil) {
                                ServiceDot(services: ["radarr", "sonarr"], size: requesterDisc)
                                    .overlay {
                                        Image(systemName: "arrow.down")
                                            .font(.system(size: 26, weight: .bold))
                                            .foregroundStyle(Palette.inkOnDeep)
                                    }
                            } choose: {
                                choose(nil)
                            }
                            ForEach(users.items, id: \.id) { user in
                                RequesterTile(name: user.name, detail: "Seerr", selected: preferences.seerrUserId == user.id) {
                                    Text(Avatar.initials(user.name))
                                        .font(.system(size: 24, weight: .bold))
                                        .foregroundStyle(ServiceLook.color("seerr"))
                                        .frame(width: requesterDisc, height: requesterDisc)
                                        .background(ServiceLook.color("seerr").opacity(0.18), in: Circle())
                                } choose: {
                                    choose(user.id)
                                }
                            }
                        }
                    case .notConfigured:
                        MessageTile(title: "No Seerr", message: "Add Seerr in the console.", systemImage: "person.crop.circle.badge.questionmark", color: Palette.toFix)
                    case .outdated:
                        MessageTile(title: "Update Quai Home", message: "Update Quai Home to request.", systemImage: "arrow.down.circle.fill", color: Palette.toFix)
                    case .unavailable:
                        MessageTile.failure("Seerr didn't answer", "Come back in a moment.")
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
        .navigationTitle("Add or request")
        .navigationBarTitleDisplayMode(.large)
        .toolbar(.visible, for: .navigationBar)
        .task { await refresh() }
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

/// A tile's disc: the same size for Directly and each user.
private let requesterDisc: CGFloat = 64

/// One way to add, as a profile: its disc, its name, where it goes; the one chosen ringed and ticked.
private struct RequesterTile<Disc: View>: View {
    let name: String
    let detail: String
    let selected: Bool
    @ViewBuilder let face: Disc
    let choose: () -> Void

    var body: some View {
        Button(action: choose) {
            VStack(spacing: 10) {
                face
                    .overlay(alignment: .bottomTrailing) {
                        if selected {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 22, weight: .semibold))
                                .symbolRenderingMode(.palette)
                                .foregroundStyle(Palette.onAccent, Palette.accent)
                                .background(Palette.tile, in: Circle())
                                .offset(x: 4, y: 4)
                        }
                    }
                VStack(spacing: 2) {
                    Text(name)
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                    Text(detail)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18)
            .padding(.horizontal, 8)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous)
                    .strokeBorder(selected ? Palette.accent : .clear, lineWidth: 2)
            }
            .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        }
        .buttonStyle(.plain)
        .animation(.snappy, value: selected)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
