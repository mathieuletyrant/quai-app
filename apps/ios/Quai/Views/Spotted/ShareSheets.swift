import SwiftUI

/// The sheet a link is pasted in, to send it to Spotarr: its Share then shows in Spotted, identifying.
struct NewShareSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var asking = Asking()
    @FocusState private var typing: Bool

    private var trimmed: String { link.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// What was typed as a web link Spotarr takes; nil for anything else, which Quai Home would refuse.
    private var typed: URL? { URL(string: trimmed).flatMap { SpottedLimits.takes($0) ? $0 : nil } }
    private var canSend: Bool { typed != nil && !asking.isWaiting }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            FormField(label: String(localized: "Link")) {
                TextField("Link", text: $link, prompt: Text(verbatim: "https://"))
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($typing)
                    .accessibilityIdentifier("new-share-link")
            }
            if let failure = asking.failure {
                MessageTile.failure(String(localized: "Couldn't send it"), failure)
            }
            Button("Send") { send() }
                .buttonStyle(PillButtonStyle())
                .disabled(!canSend)
                .opacity(canSend ? 1 : 0.5)
                .accessibilityIdentifier("new-share-send")
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.top, 8)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar(String(localized: "Link"), subtitle: "")
        .interactiveDismissDisabled(asking.isWaiting)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
        .onAppear { typing = true }
    }

    private func send() {
        guard let url = typed?.absoluteString else { return }
        asking.run {
            try await connection.sendShare(url)
        } then: { _ in
            dismiss()
        }
    }
}

/// Retry's sheet: a Hint to help the Identification and how hard Spotarr tries, then it starts again.
struct RetryIdentificationSheet: View {
    let share: Components.Schemas.Share
    /// The Share as Spotarr answered it, its Identification on its way again.
    let retried: (Components.Schemas.Share) -> Void
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var hint: String
    @State private var effort: IdentificationEffort
    @State private var asking = Asking()

    /// Starts from the Hint and the effort of the Identification before.
    init(share: Components.Schemas.Share, retried: @escaping (Components.Schemas.Share) -> Void) {
        self.share = share
        self.retried = retried
        _hint = State(initialValue: share.hint ?? "")
        _effort = State(initialValue: share.effort ?? .medium)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            FormField(label: String(localized: "Hint")) {
                TextField("Hint", text: $hint, prompt: Text("The Korean show"))
                    .accessibilityIdentifier("retry-hint")
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Effort").font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
                SegmentedPicker(title: String(localized: "Effort"), selection: $effort, options: IdentificationEffort.inOrder, label: \.label)
            }
            if let failure = asking.failure {
                MessageTile.failure(String(localized: "Couldn't retry"), failure)
            }
            Button("Retry") { retry() }
                .buttonStyle(PillButtonStyle())
                .disabled(asking.isWaiting)
                .opacity(asking.isWaiting ? 0.5 : 1)
                .accessibilityIdentifier("retry-send")
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.top, 8)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar(String(localized: "Retry"), subtitle: "")
        .interactiveDismissDisabled(asking.isWaiting)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
    }

    private func retry() {
        // Spotarr takes no longer a Hint; none typed, none sent.
        let typed = String(hint.trimmingCharacters(in: .whitespacesAndNewlines).prefix(SpottedLimits.hint))
        asking.run {
            try await connection.retry(share.id, hint: typed.isEmpty ? nil : typed, effort: effort)
        } then: { answered in
            retried(answered)
            dismiss()
        }
    }
}
