import SwiftUI

extension Components.Schemas.FollowedViewers {
    /// Everyone: what an iPhone follows until it names a viewer (GLOSSARY: Viewer).
    static let everyone = Self(names: [], notNamed: false)

    /// The row's value: "Everyone", or those followed, "marc, léa, Not named".
    var value: String {
        let followed = names + (notNamed ? ["Not named"] : [])
        return followed.isEmpty ? "Everyone" : followed.joined(separator: ", ")
    }

    /// One viewer followed or no longer, the others as they were.
    func following(_ name: String, _ followed: Bool) -> Self {
        var next = self
        next.names = names.filter { $0 != name } + (followed ? [name] : [])
        return next
    }
}

/// Settings → Viewers: whose playbacks this iPhone follows (GLOSSARY: Viewer), among those its
/// media servers name, and those no server names. None of them on is Everyone, its first row. Saved on
/// the server, per iPhone.
struct ViewersView: View {
    @Environment(Connection.self) private var connection
    @State private var asking = Asking()

    private var followed: Components.Schemas.FollowedViewers { connection.followedViewers }

    var body: some View {
        Screen {
            ScreenHeader(title: "Viewers")
        } content: {
            GroupedSection(header: "Show playbacks of") {
                // On while no one is chosen; choosing someone turns it off, and it brings everyone back.
                ToggleRow(title: "Everyone", isOn: Binding { followed == .everyone } set: { on in if on { choose(.everyone) } })
                    .disabled(followed == .everyone)
                    .accessibilityIdentifier("viewer-everyone")
                ForEach(Self.offered(connection.viewers, followed: followed), id: \.self) { name in
                    ToggleRow(title: name, isOn: follows(name))
                        .accessibilityIdentifier("viewer-\(name)")
                }
                ToggleRow(title: "Not named", isOn: Binding {
                    followed.notNamed
                } set: { on in
                    var next = followed
                    next.notNamed = on
                    choose(next)
                })
                .accessibilityIdentifier("viewer-not-named")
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

    private func follows(_ name: String) -> Binding<Bool> {
        Binding { followed.names.contains(name) } set: { on in choose(followed.following(name, on)) }
    }

    private func choose(_ viewers: Components.Schemas.FollowedViewers) {
        asking.run(failing: "Couldn't save", felt: false) { try await connection.follow(viewers) }
    }
}
