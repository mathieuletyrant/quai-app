import SwiftUI
import UIKit

/// Where to ask for help with Quai: the same addresses as quai.stream's support page.
enum Help {
    static let email = "support@quai.stream"
    static let discord = URL(string: "https://discord.gg/ytrjjGXTKZ")
    static let mail = URL(string: "mailto:\(email)")
}

/// Settings' Help group: where to ask, the diagnostics to paste there and the report to send.
struct HelpSection: View {
    @Environment(Connection.self) private var connection
    /// The diagnostics were just copied: the row says so for a moment.
    @State private var copied = false
    @State private var report = ReportSharing()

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
            Button {
                Task { await report.make(for: connection) }
            } label: {
                ListRow(title: report.making ? "Making the report…" : "Share report", systemImage: "doc.text.fill") {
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
            Button("Copy diagnostics", systemImage: "doc.on.doc") {
                UIPasteboard.general.string = connection.diagnostics()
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
    /// Couldn't be written (the iPhone's disk full): said in an alert.
    var failed = false

    func make(for connection: Connection) async {
        guard !making else { return }
        making = true
        defer { making = false }
        if let url = await ReportFile.write(for: connection) {
            shared = SharedReport(url: url)
        } else {
            failed = true
        }
    }
}

extension View {
    /// Opens the share sheet for the report `sharing` made, or says it couldn't be.
    func sharesReport(_ sharing: ReportSharing) -> some View {
        @Bindable var sharing = sharing
        return sheet(item: $sharing.shared) { report in
            ShareSheet(url: report.url)
                .presentationDetents([.medium, .large])
                .ignoresSafeArea()
        }
        .alert("The report couldn't be made", isPresented: $sharing.failed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("This iPhone couldn't write its file. Copy the diagnostics instead.")
        }
    }
}

/// iOS's share sheet: Mail, Messages, Files, Discord…
struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
