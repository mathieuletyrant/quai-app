import SwiftUI

/// What arranging the Home does (GLOSSARY: Home tiles): start or end editing, a tile resized,
/// hidden, shown again, or moved to where another one is.
enum HomeEdit {
    case start, done, reset
    case resize(HomeTile)
    case hide(HomeTile)
    case show(HomeTile)
    case move(HomeTile, to: HomeTile)
}

/// A tile's "Show as" choices in its menu, kept on the iPhone: Upcoming as a list or a calendar,
/// Trackers as downloads or ratio.
struct TileShowAs {
    struct Choice: Identifiable {
        let id: String
        let label: String
        let systemImage: String
    }

    let choices: [Choice]
    let selection: Binding<String>

    init<Shown: RawRepresentable & CaseIterable>(
        _ shown: Binding<Shown>,
        label: (Shown) -> String,
        systemImage: (Shown) -> String
    ) where Shown.RawValue == String {
        choices = Shown.allCases.map { Choice(id: $0.rawValue, label: label($0), systemImage: systemImage($0)) }
        // Through a key path, not closures: a generic binding can't be captured in a Sendable one.
        selection = shown.tileChoice
    }
}

private extension RawRepresentable where Self: CaseIterable, RawValue == String {
    /// Its name, as the menu tags it; an unknown name keeps the choice.
    var tileChoice: String {
        get { rawValue }
        set { self = Self(rawValue: newValue) ?? self }
    }
}

/// One tile on the Home. Long-pressed, its menu resizes or hides it, or edits the Home (and shows
/// Upcoming as a list or as a calendar, Trackers as downloads or ratio). While the
/// Home is edited, it wobbles, can't be opened, hides with −, resizes with its corner arrows, and
/// is dragged onto another tile to take its place.
struct HomeTileCell<Content: View>: View {
    let tile: HomeTile
    let small: Bool
    let editing: Bool
    let edit: (HomeEdit) -> Void
    /// The tile's view, chosen from its menu: Upcoming's and Trackers'; the other tiles have none.
    var showAs: TileShowAs?
    @ViewBuilder var content: Content

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if editing {
                editable
            } else {
                content
                    .contextMenu {
                        Button("Edit Home", systemImage: "square.grid.2x2") { edit(.start) }
                        Button(small ? "Make Large" : "Make Small", systemImage: resizeSymbol) { edit(.resize(tile)) }
                        if let showAs {
                            Picker("Show as", selection: showAs.selection) {
                                ForEach(showAs.choices) { Label("Show as \($0.label)", systemImage: $0.systemImage).tag($0.id) }
                            }
                        }
                        Button("Hide", systemImage: "eye.slash", role: .destructive) { edit(.hide(tile)) }
                    }
            }
        }
        .dropDestination(for: String.self) { names, _ in
            guard editing, let moved = names.first.flatMap(HomeTile.init(rawValue:)) else { return false }
            edit(.move(moved, to: tile))
            return true
        }
    }

    private var resizeSymbol: String {
        small ? "arrow.up.left.and.arrow.down.right" : "arrow.down.right.and.arrow.up.left"
    }

    private var editable: some View {
        // Nothing in the tile opens while the Home is edited, yet the tile still takes the finger:
        // where no view takes a touch, the drag never begins.
        wobbling(content.allowsHitTesting(false).contentShape(Rectangle()))
            // − on the top left corner, the size arrows on the bottom right one: both just outside the
            // tile, so they hide nothing of it, and two small tiles side by side keep them apart.
            .overlay(alignment: .topLeading) {
                CornerButton(systemImage: "minus", label: "Hide \(tile.title)", offset: CGSize(width: -20, height: -20)) {
                    edit(.hide(tile))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                CornerButton(
                    systemImage: resizeSymbol,
                    label: small ? "Make \(tile.title) large" : "Make \(tile.title) small",
                    offset: CGSize(width: 20, height: 20)
                ) {
                    edit(.resize(tile))
                }
            }
            .draggable(tile.rawValue) {
                Text(tile.title)
                    .font(QuaiFont.bodyEmphasized)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Palette.raised, in: Capsule())
            }
    }

    /// A slight rocking, as Home Screen icons do while they are arranged; still with Reduce Motion.
    @ViewBuilder private func wobbling(_ view: some View) -> some View {
        if reduceMotion {
            view
        } else {
            view.phaseAnimator([-0.7, 0.7]) { rocked, angle in
                rocked.rotationEffect(.degrees(angle))
            } animation: { _ in .easeInOut(duration: 0.14) }
        }
    }
}

/// A round button on a tile's corner while the Home is edited.
private struct CornerButton: View {
    let systemImage: String
    let label: String
    /// From its corner: out over the tile's edge.
    let offset: CGSize
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Palette.primaryText)
                .frame(width: 28, height: 28)
                .background(Palette.raised, in: Circle())
                .overlay(Circle().stroke(Palette.background, lineWidth: 2))
                // A finger finds it beyond the drawn circle.
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .offset(offset)
        .accessibilityLabel(label)
    }
}

/// Over the tiles while the Home is edited: what to do, Reset, Done; under them, the hidden tiles to put back.
struct HomeEditBar: View {
    let isStandard: Bool
    let status: String?
    let edit: (HomeEdit) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Text("Drag a tile onto another to move it. The corner arrows make it large or small.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Button("Done") { edit(.done) }
                    .font(QuaiFont.bodyEmphasized)
                    .foregroundStyle(Palette.onAccent)
                    .padding(.horizontal, 18)
                    .frame(minHeight: 44)
                    .background(Palette.accent, in: Capsule())
                    .buttonStyle(.plain)
            }
            if !isStandard {
                Button("Reset to the default Home") { edit(.reset) }
                    .font(QuaiFont.caption.weight(.semibold))
                    .foregroundStyle(Palette.accent)
                    .frame(minHeight: 44)
                    .buttonStyle(.plain)
            }
            if let status {
                Text(status)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.toFix)
            }
        }
    }
}

/// Under the tiles while the Home is edited: each hidden tile, put back with +.
struct HiddenTilesBar: View {
    let tiles: [HomeTile]
    let edit: (HomeEdit) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("HIDDEN")
                .font(QuaiFont.eyebrow)
                .foregroundStyle(Palette.tertiaryText)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8, alignment: .leading)], alignment: .leading, spacing: 8) {
                ForEach(tiles) { tile in
                    Button { edit(.show(tile)) } label: {
                        Label(tile.title, systemImage: "plus")
                            .font(QuaiFont.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.primaryText)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 44)
                            .background(Palette.tile, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Show \(tile.title)")
                }
            }
        }
        .padding(.top, 8)
    }
}
