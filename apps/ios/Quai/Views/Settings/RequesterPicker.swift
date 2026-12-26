import SwiftUI

/// Settings → Add or request, a menu like Appearance's: added straight to Radarr and Sonarr
/// (GLOSSARY: Add), or requested through Seerr as one of its users (GLOSSARY: Requester). Saved on
/// the server, per iPhone, so each person of the house requests as themselves. Shown while
/// Seerr lists its users, or once one is chosen (`Connection.offersRequester`).
struct RequesterPicker: View {
    @Environment(Connection.self) private var connection
    @State private var asking = Asking()

    private var users: [Components.Schemas.SeerrUser] { connection.seerrUsers?.items ?? [] }
    private var chosen: Int? { connection.devicePreferences?.seerrUserId }

    var body: some View {
        // Each choice says where a title goes, under its name: Toggles, as a menu shows them with a
        // tick and a subtitle.
        Menu {
            Toggle(isOn: picks(nil)) {
                Text("Radarr & Sonarr")
                Text("Add directly")
            }
            Divider()
            ForEach(Self.requesters(users: users, chosen: chosen), id: \.self) { id in
                Toggle(isOn: picks(id)) {
                    Text(Self.name(id, users: users))
                    Text("Request via Seerr")
                }
            }
        } label: {
            ListRow(title: String(localized: "Add or request"), systemImage: "person.crop.circle", iconColor: Palette.requests) {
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
        .failureAlert(asking)
    }

    /// Ticked while `userId` is the requester (nil: adds directly); picking it saves it.
    private func picks(_ userId: Int?) -> Binding<Bool> {
        Binding { chosen == userId } set: { on in if on { choose(userId) } }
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
        users.first { $0.id == id }?.name ?? String(localized: "A Seerr user")
    }

    /// The row's value: where a title goes, "Radarr & Sonarr" or "Seerr · Julie".
    nonisolated static func value(_ chosen: Int?, users: [Components.Schemas.SeerrUser]) -> String {
        guard let chosen else { return "Radarr & Sonarr" }
        return users.first { $0.id == chosen }.map { "Seerr · \($0.name)" } ?? "Seerr"
    }

    private func choose(_ userId: Int?) {
        asking.run(failing: String(localized: "Couldn't save"), felt: false) { try await connection.chooseRequester(userId) }
    }
}
