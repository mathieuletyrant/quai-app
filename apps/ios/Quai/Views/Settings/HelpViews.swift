import SwiftUI
import UIKit

/// Where to ask for help with Quai: the same addresses as quai.stream's support page.
enum Help {
    static let email = "support@quai.stream"
    static let discord = URL(string: "https://discord.gg/ytrjjGXTKZ")
    static let mail = URL(string: "mailto:\(email)")
}

/// Settings' Help group: where to ask, and the report to send there (the diagnostics are in it).
struct HelpSection: View {
    @Environment(Connection.self) private var connection
    @State private var report = ReportSharing()

    var body: some View {
        GroupedSection(header: String(localized: "Help")) {
            if let discord = Help.discord {
                Link(destination: discord) {
                    ListRow(title: String(localized: "Ask on Discord"), systemImage: "bubble.left.and.bubble.right.fill", chevron: true)
                }
                .accessibilityIdentifier("help-discord")
            }
            if let mail = Help.mail {
                Link(destination: mail) {
                    ListRow(title: String(localized: "Send an email"), systemImage: "envelope.fill", chevron: true)
                }
                .accessibilityIdentifier("help-email")
            }
            Button {
                Task { await report.make(for: connection) }
            } label: {
                ListRow(title: report.making ? String(localized: "Making the report…") : String(localized: "Share report"), systemImage: "doc.text.fill") {
                    if report.making { ProgressView() }
                }
            }
            .buttonStyle(.plain)
            .disabled(report.making)
            .accessibilityIdentifier("share-report")
        }
        .sharesReport(report)
    }
}

/// The same help before pairing, in one discreet button: Settings can't be reached yet.
struct HelpMenu: View {
    @Environment(Connection.self) private var connection
    @State private var report = ReportSharing()

    var body: some View {
        Menu {
            if let discord = Help.discord {
                Link(destination: discord) { Label("Ask on Discord", systemImage: "bubble.left.and.bubble.right") }
            }
            if let mail = Help.mail {
                Link(destination: mail) { Label("Send an email", systemImage: "envelope") }
            }
            Button("Share report", systemImage: "doc.text") {
                Task { await report.make(for: connection) }
            }
            .disabled(report.making)
        } label: {
            Text("Get help")
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.accent)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("help")
        .sharesReport(report)
    }
}

/// A report being made, then shared: the share sheet opens once its file is written.
@MainActor @Observable
final class ReportSharing {
    private(set) var making = false
    var shared: SharedReport?

    func make(for connection: Connection) async {
        guard !making else { return }
        making = true
        defer { making = false }
        // The iPhone's disk full: the diagnostics alone, as text, rather than nothing.
        shared = await ReportFile.write(for: connection).map(SharedReport.file) ?? .text(connection.diagnostics())
    }
}

extension View {
    /// Opens the share sheet for the report `sharing` made.
    func sharesReport(_ sharing: ReportSharing) -> some View {
        @Bindable var sharing = sharing
        return sheet(item: $sharing.shared) { report in
            ShareSheet(item: report.item)
                .presentationDetents([.medium, .large])
                .ignoresSafeArea()
        }
    }
}

/// iOS's share sheet: Mail, Messages, Files, Discord…
struct ShareSheet: UIViewControllerRepresentable {
    let item: Any

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [item], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
