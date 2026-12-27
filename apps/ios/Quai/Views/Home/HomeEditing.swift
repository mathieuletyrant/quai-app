import SwiftUI

/// What arranging the Home does (GLOSSARY: Home tiles, Board, Tile gallery): start or end editing,
/// open the gallery, a tile added from it, given another size, removed, shown as another view of its kind, moved
/// to where another one is, or moved to another board (one past the last makes it).
enum HomeEdit {
    case start, done, reset, gallery
    case size(HomeTile, TileSize)
    case hide(HomeTile)
    /// From the gallery, at the size it drew it.
    case add(HomeTile, TileSize)
    case showAs(HomeTile, HomeTile)
    case move(HomeTile, to: HomeTile)
    case moveToBoard(HomeTile, Int)
}

/// A board a tile can move to, in its menu: one of the Home's others, or a new one.
struct BoardMove: Identifiable {
    /// "Board 2", "New Board": among others in the menu.
    let name: String
    /// "Move to Board 2", "Move to New Board": alone in the menu.
    let alone: String
    let systemImage: String
    /// Its place among the iPhone's boards; one past the last for a new board.
    let board: Int

    var id: Int { board }
}

extension String {
    /// The tile a drag carries, by its name.
    var draggedTile: HomeTile? { HomeTile(rawValue: self) }
}

/// One tile on the Home. Long-pressed, its menu has what it looks like first (its size and its view,
/// the one it has checked), then where it is (moved to another board, removed), then the Home's own
/// (edited, the gallery opened). While the
/// Home is edited, it wobbles, can't be opened, is removed with −, resizes with its corner arrows, and
/// is dragged onto another tile to take its place.
struct HomeTileCell<Content: View>: View {
    let tile: HomeTile
    /// What it is called: its kind's name, or its Seerr list's.
    let name: String
    let size: TileSize
    /// The sizes it can have, the smallest first; one alone, and it doesn't resize.
    let sizes: [TileSize]
    let editing: Bool
    let edit: (HomeEdit) -> Void
    /// The views it can be shown as, in its menu, its own among them; none when it has no choice.
    var views: [HomeTile] = []
    /// What a view is called in its menu.
    var viewName: (HomeTile) -> String = { $0.viewName ?? $0.title }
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
                        looks
                        place
                        Section {
                            Button("Edit Home", systemImage: "square.grid.2x2") { edit(.start) }
                            Button("Add a Tile", systemImage: "plus.square.on.square") { edit(.gallery) }
                        }
                    }
            }
        }
        .dropDestination(for: String.self) { names, _ in
            guard editing, let moved = names.first?.draggedTile else { return false }
            edit(.move(moved, to: tile))
            return true
        }
    }

    /// What the tile looks like: its size, then its view, each a choice with the one it has checked.
    @ViewBuilder private var looks: some View {
        if sizes.count > 1 {
            Picker("Size", selection: Binding(get: { size }, set: { if $0 != size { edit(.size(tile, $0)) } })) {
                ForEach(sizes) { Label($0.label, systemImage: $0.symbol).tag($0) }
            }
            .pickerStyle(.inline)
        }
        if !views.isEmpty {
            Picker("View", selection: Binding(get: { tile }, set: { if $0 != tile { edit(.showAs(tile, $0)) } })) {
                ForEach(views) { Label(viewName($0), systemImage: $0.viewSymbol).tag($0) }
            }
            .pickerStyle(.inline)
        }
    }

    /// Where the tile is: moved to another board (one line, whatever their number), or removed.
    private var place: some View {
        Section {
            if boardMoves.count == 1, let only = boardMoves.first {
                Button(only.alone, systemImage: only.systemImage) { edit(.moveToBoard(tile, only.board)) }
            } else if !boardMoves.isEmpty {
                Menu("Move to Board", systemImage: "rectangle.on.rectangle") {
                    ForEach(boardMoves) { move in
                        Button(move.name, systemImage: move.systemImage) { edit(.moveToBoard(tile, move.board)) }
                    }
                }
            }
            Button("Remove", systemImage: "minus.circle", role: .destructive) { edit(.hide(tile)) }
        }
    }

    /// The size the corner arrows give it: the next one up, and from its largest back to its smallest.
    private var nextSize: TileSize { size.next(among: sizes) }

    private var resizeSymbol: String {
        nextSize == sizes.first ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right"
    }

    private var resizeLabel: String {
        switch nextSize {
        case .small: String(localized: "Make \(name) small")
        case .large: String(localized: "Make \(name) large")
        case .extraLarge: String(localized: "Make \(name) extra large")
        }
    }

    private var editable: some View {
        // Nothing in the tile opens while the Home is edited, yet the tile still takes the finger:
        // where no view takes a touch, the drag never begins.
        wobbling(content.allowsHitTesting(false).contentShape(Rectangle()))
            // − on the top left corner, the size arrows on the bottom right one: both just outside the
            // tile, so they hide nothing of it, and two small tiles side by side keep them apart.
            .overlay(alignment: .topLeading) {
                CornerButton(systemImage: "minus", label: String(localized: "Remove \(name)"), offset: CGSize(width: -20, height: -20)) {
                    edit(.hide(tile))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if sizes.count > 1 {
                    CornerButton(systemImage: resizeSymbol, label: resizeLabel, offset: CGSize(width: 20, height: 20)) {
                        edit(.size(tile, nextSize))
                    }
                }
            }
            .draggable(tile.rawValue) {
                Text(name)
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

/// Over the tiles while the Home is edited: what to do, + for the gallery, Done, and Reset.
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
                Button { edit(.gallery) } label: {
                    Image(systemName: "plus")
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                        .frame(width: 44, height: 44)
                        .background(Palette.tile, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Add a tile")
                .accessibilityIdentifier("add-tile")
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
                BoardDot(isCurrent: board == current, isNew: false, label: String(localized: "Board \(place + 1) of \(boards.count)")) {
                    select(board)
                } drop: { drop($0, board) }
            }
            if let new {
                BoardDot(isCurrent: new == current, isNew: true, label: String(localized: "New board")) { select(new) } drop: { drop($0, new) }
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
