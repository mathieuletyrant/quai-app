import SwiftUI

extension Components.Schemas.FollowedViewers {
    /// Everyone: what an iPhone follows until it names a viewer (GLOSSARY: Viewer).
    static let everyone = Self(names: [], notNamed: false)

    /// The row's value: "Everyone", or those followed, "marc, léa, Not named".
    var value: String {
        let followed = names + (notNamed ? [String(localized: "Not named")] : [])
        return followed.isEmpty ? String(localized: "Everyone") : followed.joined(separator: ", ")
    }

    /// One viewer followed or no longer, the others as they were.
    func following(_ name: String, _ followed: Bool) -> Self {
        var next = self
        next.names = names.filter { $0 != name } + (followed ? [name] : [])
        return next
    }
}

/// The rows that choose viewers (GLOSSARY: Viewer): none of them on is Everyone, its first row.
struct ViewerRows: View {
    let offered: [String]
    @Binding var followed: Components.Schemas.FollowedViewers

    var body: some View {
        ToggleRow(title: String(localized: "Everyone"), isOn: Binding { followed == .everyone } set: { on in if on { followed = .everyone } })
            .disabled(followed == .everyone)
            .accessibilityIdentifier("viewer-everyone")
        ForEach(offered, id: \.self) { name in
            ToggleRow(title: name, isOn: Binding { followed.names.contains(name) } set: { on in followed = followed.following(name, on) })
                .accessibilityIdentifier("viewer-\(name)")
        }
        ToggleRow(title: String(localized: "Not named"), isOn: Binding { followed.notNamed } set: { on in followed.notNamed = on })
            .accessibilityIdentifier("viewer-not-named")
    }
}

/// Temporary (docs/temporary-code.md): Settings → Viewers, on a Quai Home from before a playback
/// flow chose its viewers: whose playbacks this iPhone follows, saved in its preferences.
struct ViewersView: View {
    @Environment(Connection.self) private var connection
    @State private var asking = Asking()

    private var followed: Components.Schemas.FollowedViewers { connection.followedViewers }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Viewers"))
        } content: {
            GroupedSection(header: String(localized: "Show playbacks of")) {
                ViewerRows(
                    offered: Self.offered(connection.viewers, followed: followed),
                    followed: Binding { followed } set: { choose($0) }
                )
            }
        }
        // Nothing to save the choice in until the preferences are read.
        .disabled(connection.devicePreferences == nil)
        .task { try? await connection.loadViewers() }
        .failureAlert(asking)
    }

    /// The viewers to choose from, as Quai Home lists them (those followed first); while they aren't
    /// read, those followed, so each can still be taken off.
    nonisolated static func offered(_ viewers: [Components.Schemas.Viewer]?, followed: Components.Schemas.FollowedViewers) -> [String] {
        let listed = viewers?.map(\.name) ?? []
        return listed + followed.names.filter { !listed.contains($0) }
    }

    private func choose(_ viewers: Components.Schemas.FollowedViewers) {
        asking.run(failing: String(localized: "Couldn't save"), felt: false) { try await connection.follow(viewers) }
    }
}
