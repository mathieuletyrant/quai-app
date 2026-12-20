import SwiftUI

/// Settings → Add or request, a menu like Appearance's: added straight to Radarr and Sonarr
/// (GLOSSARY: Add), or requested through Seerr as one of its users (GLOSSARY: Requester). Saved on
/// the server, per iPhone, so each person of the house requests as themselves.
struct RequesterPicker: View {
    @Environment(Connection.self) private var connection
    /// Why the last choice couldn't be saved: said in an alert.
    @State private var failure: String?

    private var users: [Components.Schemas.SeerrUser] { connection.seerrUsers?.items ?? [] }
    private var chosen: Int? { connection.devicePreferences?.seerrUserId }

    var body: some View {
        Menu {
            Picker("Add or request", selection: Binding(get: { chosen }, set: choose)) {
                Text("Add via Radarr & Sonarr").tag(Int?.none)
                Section("Request via Seerr as") {
                    ForEach(Self.requesters(users: users, chosen: chosen), id: \.self) { id in
                        Text(Self.name(id, users: users)).tag(Optional(id))
                    }
                }
            }
        } label: {
            ListRow(title: "Add or request", systemImage: "person.crop.circle", iconColor: Palette.requests) {
                HStack(spacing: 4) {
                    Text(Self.value(chosen, users: users))
                    Image(systemName: "chevron.up.chevron.down").font(.system(.caption2, weight: .semibold))
                }
            }
        }
        .buttonStyle(.plain)
        // Nothing to save the choice in until the preferences are read.
        .disabled(connection.devicePreferences == nil)
        .accessibilityIdentifier("add-or-request")
        .alert("Couldn't save", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
        // Read on each visit: a user added in Seerr since shows.
        .task { try? await connection.loadSeerrUsers() }
    }

    /// Seerr's users as it lists them; the one chosen kept while they aren't read (or Seerr no
    /// longer lists it), so the menu still ticks it.
    nonisolated static func requesters(users: [Components.Schemas.SeerrUser], chosen: Int?) -> [Int] {
        let listed = users.map(\.id)
        guard let chosen, !listed.contains(chosen) else { return listed }
        return listed + [chosen]
    }

    /// "Julie"; a user not read (yet) is said without a name.
    nonisolated static func name(_ id: Int, users: [Components.Schemas.SeerrUser]) -> String {
        users.first { $0.id == id }?.name ?? "A Seerr user"
    }

    /// The row's value: where a title goes, "Radarr & Sonarr" or "Seerr · Julie".
    nonisolated static func value(_ chosen: Int?, users: [Components.Schemas.SeerrUser]) -> String {
        guard let chosen else { return "Radarr & Sonarr" }
        return users.first { $0.id == chosen }.map { "Seerr · \($0.name)" } ?? "Seerr"
    }

    private func choose(_ userId: Int?) {
        guard var next = connection.devicePreferences, next.seerrUserId != userId else { return }
        let before = next.seerrUserId
        next.seerrUserId = userId
        let saved = next
        Task {
            do {
                try await connection.save(saved)
            } catch {
                // `save` showed the choice at once: back to the one the server keeps.
                if connection.devicePreferences?.seerrUserId == userId { connection.devicePreferences?.seerrUserId = before }
                failure = error.message(replacing: failure)
            }
        }
    }
}
