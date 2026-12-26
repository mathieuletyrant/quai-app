import SwiftUI
import UIKit

/// Quai's share sheet, whatever was shared: Quai's icon and name, Done, then the sheet of the feature that takes it.
/// An iPhone that isn't paired is told so instead.
struct ShareSheetView: View {
    let pairing: ShareSheetPairing
    /// Reads what the other app handed over.
    let receive: @MainActor () async -> Received
    let done: @MainActor () -> Void
    /// Opens Quai on one of its links.
    let open: @MainActor (URL) -> Void
    /// What was handed over; nil while it is read.
    @State private var received: Received?

    var body: some View {
        ShareSheetFrame(name: name, done: done) { content }
            .tint(.quaiAccent)
            .task { received = await receive() }
    }

    /// The feature that takes what was received, else Quai.
    private var name: String {
        received.flatMap(ShareSheetFeature.init)?.name ?? "Quai"
    }

    @ViewBuilder private var content: some View {
        if let line = pairing.line {
            ShareSheetLine(text: line)
        } else if case let .paired(session) = pairing, let received {
            switch ShareSheetFeature(received) {
            case let .spotted(link)?: SpottedSheetView(link: link, session: session, open: open)
            case nil: ShareSheetLine(text: "Nothing here for Quai: share a link.")
            }
        }
    }
}

/// The sheet itself, whatever it holds: Quai's icon, a name and Done, then its content, from the top of the sheet
/// iOS gives a share extension. That sheet is iOS's, full height and opaque: nothing shows through it.
struct ShareSheetFrame<Content: View>: View {
    let name: String
    let done: @MainActor () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            header
            content()
            Spacer(minLength: 0)
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.background.ignoresSafeArea())
    }

    private var header: some View {
        HStack(spacing: 10) {
            if let icon {
                Image(uiImage: icon)
                    .resizable()
                    .frame(width: 32, height: 32)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .accessibilityHidden(true)
            }
            Text(verbatim: name)
                .font(.headline)
                .foregroundStyle(Palette.primaryText)
            Spacer()
            Button("Done", action: done)
                .fontWeight(.semibold)
                .accessibilityIdentifier("share-sheet-done")
        }
    }

    /// The app's icon, read in the app this extension is part of (Quai.app/PlugIns/QuaiShareSheet.appex), or in the
    /// app itself when it shows the sheet (its screenshots).
    private var icon: UIImage? {
        let app = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        return [Bundle(url: app), Bundle.main].lazy
            .compactMap { $0.flatMap { UIImage(named: "AppIcon60x60", in: $0, compatibleWith: nil) } }
            .first
    }
}

/// One line of the share sheet: a state, in words.
struct ShareSheetLine: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.body.weight(.semibold))
            .foregroundStyle(Palette.primaryText)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 20)
    }
}
