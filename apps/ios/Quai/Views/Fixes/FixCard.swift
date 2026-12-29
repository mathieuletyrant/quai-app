import SwiftUI

enum FixCardAction {
    case keep, letGo, searchReleases, importAnyway, monitor
    /// A tracker's indexer in Prowlarr: Low ratio disables it, Ratio back enables it again.
    case disable, enable
    /// Confirmed on the card, like Remove.
    case delete
    /// Confirmed on the card: the dialog points at its Remove button.
    case remove(blocklist: Bool)
    /// `nil`: until a release is grabbed.
    case ignoreAndWait(days: Int?)
}

/// The title's poster with the kind's symbol on its corner; the symbol alone without a poster.
struct FixPoster: View {
    let fix: Fix
    var width: CGFloat = 52
    var fallbackSize: CGFloat = 34

    /// A thumbnail too small for a badge goes without.
    private var badge: (systemImage: String, color: Color)? {
        guard width >= 40 else { return nil }
        return (systemImage: fix.symbol.name, color: fix.symbol.color)
    }

    var body: some View {
        if fix.isAboutTracker {
            // A tracker has no poster: its symbol in a square tinted with the kind's color.
            Image(systemName: fix.symbol.name)
                .font(.system(size: width * 0.4, weight: .semibold))
                .foregroundStyle(fix.symbol.color)
                .frame(width: width, height: width)
                .background(fix.symbol.color.opacity(0.16), in: RoundedRectangle(cornerRadius: width * 0.24, style: .continuous))
                .accessibilityHidden(true)
        } else {
            PosterThumbnail(url: PosterSize.small.url(fix.posterUrl), width: width, cornerRadius: width * 0.2, badge: badge) {
                SymbolSquare(systemImage: fix.symbol.name, color: fix.symbol.color, size: fallbackSize)
            }
        }
    }
}

/// One problem: its poster, what's wrong, and its buttons (the main one in the accent).
struct FixCard: View {
    let fix: Fix
    let busy: Bool
    let act: (FixCardAction) -> Void
    @State private var confirmingRemove = false
    @State private var confirmingDelete = false

    var body: some View {
        Card(spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                FixPoster(fix: fix)
                VStack(alignment: .leading, spacing: 3) {
                    Text(fix.headline)
                        .font(.system(.callout, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(fix.detail)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if busy { ProgressView() }
            }
            .accessibilityElement(children: .combine)
            ButtonRow { buttons }
                .disabled(busy)
        }
    }

    @ViewBuilder private var buttons: some View {
        switch fix.kind {
        case .plannedDeletion, .stuckRemoval:
            if fix.offers(.keep) { Button("Keep") { act(.keep) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.letGo) { Button("Let it go") { act(.letGo) }.buttonStyle(FixButtonStyle(prominent: false)) }
        case .noSource:
            if fix.offers(.searchReleases) { Button("Interactive search") { act(.searchReleases) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.ignoreAndWait) {
                Menu {
                    Button("Until a release is grabbed") { act(.ignoreAndWait(days: nil)) }
                    Button("For a day") { act(.ignoreAndWait(days: 1)) }
                    Button("For a week") { act(.ignoreAndWait(days: 7)) }
                } label: {
                    Text("Ignore and wait").modifier(FixButtonLabel(prominent: false))
                }
            }
        case .notMonitored:
            if fix.offers(.monitor) { Button("Monitor") { act(.monitor) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.delete) { deleteButton }
            if fix.offers(.letGo) { Button("Let it go") { act(.letGo) }.buttonStyle(FixButtonStyle(prominent: false)) }
        case .importBlocked:
            if fix.offers(.importAnyway) { Button("Import anyway") { act(.importAnyway) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.remove) { removeButton }
        case .lowRatio:
            if fix.offers(.disable) { Button("Disable") { act(.disable) }.buttonStyle(FixButtonStyle()) }
        case .ratioBack:
            if fix.offers(.enable) { Button("Enable") { act(.enable) }.buttonStyle(FixButtonStyle()) }
        }
    }
}

extension FixCard {
    /// Like Remove, confirmed in a dialog hung on the button.
    private var deleteButton: some View {
        Button("Delete") {
            // Its own confirmation says what goes; without a library id (an older Quai), the one here.
            if fix.libraryId == nil { confirmingDelete = true } else { act(.delete) }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .confirmationDialog("Delete from \(fix.serviceName)?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { act(.delete) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its files, if any, stay on the disk. It can be requested again later.")
        }
    }

    /// Attached to the button itself: on iOS 26 the dialog is a popover pointing at the view it hangs on.
    private var removeButton: some View {
        Button("Remove") { confirmingRemove = true }
            .buttonStyle(FixButtonStyle(prominent: !fix.offers(.importAnyway)))
            .confirmationDialog("Remove this download?", isPresented: $confirmingRemove, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { act(.remove(blocklist: false)) }
                Button("Remove and blocklist", role: .destructive) { act(.remove(blocklist: true)) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Blocklisting keeps \(fix.serviceName) from grabbing it again.")
            }
    }
}

/// A card's capsule button: 40 pt, the accent for the main action, raised for the others.
struct FixButtonStyle: ButtonStyle {
    var prominent = true
    /// Prominent, in the color of a loss: what it removes doesn't come back.
    var destructive = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .modifier(FixButtonLabel(prominent: prominent, destructive: destructive))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct FixButtonLabel: ViewModifier {
    var prominent: Bool
    var destructive = false

    private var ink: Color {
        guard prominent else { return Palette.primaryText }
        return destructive ? Palette.inkOnBright : Palette.onAccent
    }

    private var fill: Color {
        guard prominent else { return Palette.raised }
        return destructive ? Palette.alert : Palette.accent
    }

    func body(content: Content) -> some View {
        content
            .scaledFont(14, weight: .semibold)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 40)
            .foregroundStyle(ink)
            .background(fill, in: Capsule())
            .contentShape(Capsule())
    }
}
