import SwiftUI

/// What arranging the Home does (GLOSSARY: Home tiles, Board): start or end editing, a tile resized,
/// hidden, shown again, moved to where another one is, or moved to another board (one past the
/// last makes it).
enum HomeEdit {
    case start, done, reset
    case resize(HomeTile)
    case hide(HomeTile)
    case show(HomeTile)
    case move(HomeTile, to: HomeTile)
    case moveToBoard(HomeTile, Int)
}

/// A board a tile can move to, in its menu: one of the Home's others, or a new one.
struct BoardMove: Identifiable {
    let label: String
    let systemImage: String
    /// Its place among the iPhone's boards; one past the last for a new board.
    let board: Int

    var id: Int { board }
}

extension String {
    /// The tile a drag carries, by its name.
    var draggedTile: HomeTile? { HomeTile(rawValue: self) }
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
    /// The boards it can move to, in its menu.
    var boardMoves: [BoardMove] = []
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
                        ForEach(boardMoves) { move in
                            Button(move.label, systemImage: move.systemImage) { edit(.moveToBoard(tile, move.board)) }
                        }
                        Button("Hide", systemImage: "eye.slash", role: .destructive) { edit(.hide(tile)) }
                    }
            }
        }
        .dropDestination(for: String.self) { names, _ in
            guard editing, let moved = names.first?.draggedTile else { return false }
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

/// At the Home's foot while it isn't edited, wherever its tiles end: edits it, as a tile's long press does.
struct EditHomeButton: View {
    let edit: (HomeEdit) -> Void

    var body: some View {
        Button { edit(.start) } label: {
            Label("Edit Home", systemImage: "square.grid.2x2")
                .font(QuaiFont.caption.weight(.semibold))
                .foregroundStyle(Palette.secondaryText)
                // Its text only, not the page's width: a swipe to another board that ends beside it isn't a tap on it.
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // A 44-point touch that takes its text's height only, and sits in the room the screen already leaves at its foot.
        .padding(.top, -14)
        .padding(.bottom, -22)
        // The room a short board leaves is over it: it doesn't move from a board to another.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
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

/// The Home's boards beside its title, once there are two: a dot each, the one on screen marked; a
/// tap goes to a board. While the Home is edited, a + after them is the new board, and a tile
/// dropped on a dot moves to that board.
struct BoardDots: View {
    /// The boards on the Home, left to right, by their place among the iPhone's boards.
    let boards: [Int]
    /// The new board's place, while the Home is edited.
    let new: Int?
    let current: Int?
    let select: (Int) -> Void
    let drop: (HomeTile, Int) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(boards.enumerated()), id: \.element) { place, board in
                BoardDot(isCurrent: board == current, isNew: false, label: "Board \(place + 1) of \(boards.count)") {
                    select(board)
                } drop: { drop($0, board) }
            }
            if let new {
                BoardDot(isCurrent: new == current, isNew: true, label: "New board") { select(new) } drop: { drop($0, new) }
            }
        }
        .padding(.bottom, 8)
    }
}

private struct BoardDot: View {
    let isCurrent: Bool
    let isNew: Bool
    let label: String
    let select: () -> Void
    let drop: (HomeTile) -> Void
    @State private var isTargeted = false

    var body: some View {
        Button(action: select) {
            Group {
                if isNew {
                    Image(systemName: "plus").font(.system(size: 11, weight: .bold))
                } else {
                    Circle().frame(width: 8, height: 8)
                }
            }
            .foregroundStyle(isTargeted ? Palette.accent : isCurrent ? Palette.primaryText : Palette.tertiaryText)
            .scaleEffect(isTargeted ? 1.6 : 1)
            // A finger, and a dragged tile, find it beyond the dot.
            .frame(width: 24, height: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(.smooth(duration: 0.15), value: isTargeted)
        .dropDestination(for: String.self) { names, _ in
            guard let tile = names.first?.draggedTile else { return false }
            drop(tile)
            return true
        } isTargeted: { isTargeted = $0 }
        .accessibilityLabel(label)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }
}

/// The board after the last one, while the Home is edited: empty until a tile is dropped on it.
struct NewBoard: View {
    let drop: (HomeTile) -> Void
    @State private var isTargeted = false

    var body: some View {
        RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous)
            .strokeBorder(isTargeted ? Palette.accent : Palette.tertiaryText, style: StrokeStyle(lineWidth: 1.5, dash: [6, 6]))
            .frame(height: 220)
            .overlay {
                Image(systemName: "plus")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(isTargeted ? Palette.accent : Palette.tertiaryText)
            }
            .contentShape(Rectangle())
            .dropDestination(for: String.self) { names, _ in
                guard let tile = names.first?.draggedTile else { return false }
                drop(tile)
                return true
            } isTargeted: { isTargeted = $0 }
            .accessibilityElement()
            .accessibilityLabel("New board")
    }
}

/// An edge of the Home while it is edited: a tile dragged there and dropped moves to the board on
/// that side. Narrow, at the very edge: the tiles' corner buttons reach into the gutter.
struct BoardEdge: View {
    let edge: HorizontalEdge
    let drop: (HomeTile) -> Void
    @State private var isTargeted = false

    var body: some View {
        Capsule()
            .fill(Palette.accent.opacity(isTargeted ? 1 : 0))
            .frame(width: 4)
            .padding(.vertical, 24)
            .frame(width: 12, alignment: edge == .leading ? .leading : .trailing)
            .contentShape(Rectangle())
            .dropDestination(for: String.self) { names, _ in
                guard let tile = names.first?.draggedTile else { return false }
                drop(tile)
                return true
            } isTargeted: { isTargeted = $0 }
            .animation(.smooth(duration: 0.15), value: isTargeted)
            .accessibilityHidden(true)
    }
}
