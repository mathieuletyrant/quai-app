import SwiftUI
import UIKit

/// Where to ask for help with Quai: the same addresses as quai.stream's support page.
enum Help {
    static let email = "support@quai.stream"
    static let discord = URL(string: "https://discord.gg/ytrjjGXTKZ")
    static let mail = URL(string: "mailto:\(email)")
}

/// Settings' Help group: where to ask, and the diagnostics to paste there.
struct HelpSection: View {
    @Environment(Connection.self) private var connection
    /// The diagnostics were just copied: the row says so for a moment.
    @State private var copied = false

    var body: some View {
        GroupedSection(header: "Help") {
            if let discord = Help.discord {
                Link(destination: discord) {
                    ListRow(title: "Ask on Discord", systemImage: "bubble.left.and.bubble.right.fill", chevron: true)
                }
                .accessibilityIdentifier("help-discord")
            }
            if let mail = Help.mail {
                Link(destination: mail) {
                    ListRow(title: "Send an email", systemImage: "envelope.fill", chevron: true)
                }
                .accessibilityIdentifier("help-email")
            }
            Button {
                UIPasteboard.general.string = connection.diagnostics()
                copied = true
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    copied = false
                }
            } label: {
                ListRow(title: copied ? "Copied" : "Copy diagnostics", systemImage: copied ? "checkmark" : "doc.on.doc.fill")
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("copy-diagnostics")
        }
    }
}

/// The same help before pairing, in one discreet button: Settings can't be reached yet.
struct HelpMenu: View {
    @Environment(Connection.self) private var connection

    var body: some View {
        Menu {
            if let discord = Help.discord {
                Link(destination: discord) { Label("Ask on Discord", systemImage: "bubble.left.and.bubble.right") }
            }
            if let mail = Help.mail {
                Link(destination: mail) { Label("Send an email", systemImage: "envelope") }
            }
            Button("Copy diagnostics", systemImage: "doc.on.doc") {
                UIPasteboard.general.string = connection.diagnostics()
            }
        } label: {
            Text("Get help")
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.accent)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("help")
    }
}
