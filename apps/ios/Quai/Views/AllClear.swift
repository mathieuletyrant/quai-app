import SwiftUI

/// The reads behind the Home's All clear, each as how many things it has: `nil` while it isn't
/// known (not read yet, or its last read failed).
struct HomeChecks: Equatable {
    var fixes: Int?
    var requests: Int?
    var dueToday: Int?
    var alerts: Int?

    /// Nothing needs you: every read answered, and none has anything. A read that failed is never
    /// taken for an empty one.
    var allClear: Bool {
        [fixes, requests, dueToday, alerts].allSatisfy { $0 == 0 }
    }

    /// What was checked, in words, for the popover.
    static let lines = ["No fixes", "No requests", "No alerts", "Nothing due today"]
}

/// Right of the Home's title when nothing needs you: a glass button; a tap shows what was checked.
struct AllClearButton: View {
    @State private var showsChecks: Bool

    /// `showsChecks`: opened at once, for the screenshots.
    init(showsChecks: Bool = false) {
        _showsChecks = State(initialValue: showsChecks)
    }

    var body: some View {
        Button {
            showsChecks = true
        } label: {
            Label("All clear", systemImage: "checkmark")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
        }
        .buttonStyle(.glass)
        .fixedSize()
        .accessibilityHint("Shows what was checked")
        .accessibilityIdentifier("all-clear")
        .popover(isPresented: $showsChecks) {
            AllClearChecks()
                .presentationCompactAdaptation(.popover)
        }
    }
}

/// The popover's lines: each thing the Home checked, with a green tick.
private struct AllClearChecks: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(HomeChecks.lines, id: \.self) { line in
                Label {
                    Text(line)
                        .font(QuaiFont.body)
                        .foregroundStyle(Palette.primaryText)
                } icon: {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(Palette.ok)
                }
                .padding(.vertical, 10)
                if line != HomeChecks.lines.last {
                    Divider()
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .fixedSize()
    }
}
