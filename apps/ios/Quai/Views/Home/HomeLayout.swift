import SwiftUI

/// One tile of the Home tab, by the name the iPhone's preferences keep (GLOSSARY: Home tiles).
enum HomeTile: String, CaseIterable, Identifiable {
    case upcoming, recentlyAdded, wanted, forYou, storage, services, transfers, trackers

    var id: String { rawValue }

    var title: String {
        switch self {
        case .upcoming: "Upcoming"
        case .recentlyAdded: "Recently added"
        case .wanted: "Wanted"
        case .storage: "Storage"
        case .services: "Services"
        case .transfers: "Transfers"
        case .trackers: "Trackers"
        case .forYou: "For you"
        }
    }
}

/// The Home as this iPhone arranged it, on the Home itself (GLOSSARY: Home tiles, Board): its boards
/// and their tiles in order, the ones it hid, and the ones it shows small, half the width.
struct HomeLayout: Equatable {
    /// Its boards, left to right: each one's tiles top to bottom, hidden ones included where they
    /// were. Every tile is on one board, and every board has a tile shown: an iPhone that made no
    /// second board has one.
    let boards: [[HomeTile]]
    let hidden: Set<HomeTile>
    let small: Set<HomeTile>

    /// Small before any choice: Recently added and Wanted, side by side as they always were.
    static let defaultSmall: Set<HomeTile> = [.recentlyAdded, .wanted]
    static let standard = HomeLayout(nil)

    /// From the iPhone's preferences: its boards (one, its order, when it says none), then any tile
    /// it doesn't list yet (a tile added since) in the app's order; names it doesn't know skipped.
    init(_ tiles: Components.Schemas.HomeTiles?) {
        let listed = tiles?.boards ?? [tiles?.order ?? []]
        self.init(
            boards: listed.map { $0.compactMap(HomeTile.init(rawValue:)) },
            hidden: Set((tiles?.hidden ?? []).compactMap(HomeTile.init(rawValue:))),
            small: tiles?.small.map { Set($0.compactMap(HomeTile.init(rawValue:))) } ?? Self.defaultSmall
        )
    }

    /// One board, in this order.
    init(order: [HomeTile], hidden: Set<HomeTile>, small: Set<HomeTile>) {
        self.init(boards: [order], hidden: hidden, small: small)
    }

    init(boards: [[HomeTile]], hidden: Set<HomeTile>, small: Set<HomeTile>) {
        self.boards = Self.kept(boards, hidden: hidden)
        self.hidden = hidden
        self.small = small
    }

    /// The boards as the Home keeps them: a tile once, on the first board that lists it; a tile no
    /// board lists at the end of the first; and a board left with no tile shown gone, its hidden
    /// tiles on the board before it (after it, for the first).
    private static func kept(_ boards: [[HomeTile]], hidden: Set<HomeTile>) -> [[HomeTile]] {
        var placed: Set<HomeTile> = []
        var once = boards.map { board in board.filter { placed.insert($0).inserted } }
        if once.isEmpty { once = [[]] }
        once[0] += HomeTile.allCases.filter { !placed.contains($0) }

        var kept: [[HomeTile]] = []
        var waiting: [HomeTile] = []
        for board in once {
            if board.contains(where: { !hidden.contains($0) }) {
                kept.append(waiting + board)
                waiting = []
            } else if kept.isEmpty {
                waiting += board
            } else {
                kept[kept.count - 1] += board
            }
        }
        // Every tile hidden: one board still, to put them back on.
        return kept.isEmpty ? [waiting] : kept
    }

    /// Every tile, board after board, hidden ones included where they were.
    var order: [HomeTile] { boards.flatMap(\.self) }

    /// The tiles on the Home, in order.
    var shown: [HomeTile] { order.filter { !hidden.contains($0) } }

    /// The hidden tiles, in order, to put back.
    var hiddenTiles: [HomeTile] { order.filter(hidden.contains) }

    func isSmall(_ tile: HomeTile) -> Bool { small.contains(tile) }

    /// The board a tile is on.
    func board(of tile: HomeTile) -> Int? { boards.firstIndex { $0.contains(tile) } }

    /// The boards the Home shows, left to right: those with a tile that has something to show (`has`).
    func boardsShown(showing has: (HomeTile) -> Bool = { _ in true }) -> [Int] {
        boards.indices.filter { boards[$0].contains { !hidden.contains($0) && has($0) } }
    }

    /// A board's rows, of its tiles shown that have something to show (`has`): a large tile alone;
    /// a small one beside the next if it is small too, else alone on its half. Nothing moves to
    /// fill a half: the order is this iPhone's.
    func rows(on board: Int = 0, showing has: (HomeTile) -> Bool = { _ in true }) -> [[HomeTile]] {
        guard boards.indices.contains(board) else { return [] }
        var rows: [[HomeTile]] = []
        for tile in boards[board] where !hidden.contains(tile) && has(tile) {
            if isSmall(tile), let last = rows.last, last.count == 1, isSmall(last[0]) {
                rows[rows.count - 1].append(tile)
            } else {
                rows.append([tile])
            }
        }
        return rows
    }

    func hiding(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(boards: boards, hidden: hidden.union([tile]), small: small)
    }

    func showing(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(boards: boards, hidden: hidden.subtracting([tile]), small: small)
    }

    /// Small made large, large made small.
    func resizing(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(boards: boards, hidden: hidden, small: small.symmetricDifference([tile]))
    }

    /// With `tile` moved to where `target` is, on `target`'s board: before it when it comes from
    /// below or from another board, after it when from above, as a dragged tile takes the place it
    /// is dropped on.
    func moving(_ tile: HomeTile, to target: HomeTile) -> HomeLayout {
        guard tile != target, let from = board(of: tile), let to = board(of: target),
              let index = boards[to].firstIndex(of: target) else { return self }
        var moved = boards
        moved[from].removeAll { $0 == tile }
        moved[to].insert(tile, at: index)
        return HomeLayout(boards: moved, hidden: hidden, small: small)
    }

    /// With `tile` moved to the end of another board; a board past the last one is made for it. The
    /// board it leaves empty goes.
    func moving(_ tile: HomeTile, toBoard board: Int) -> HomeLayout {
        guard let from = self.board(of: tile), board != from, board >= 0 else { return self }
        var moved = boards
        moved[from].removeAll { $0 == tile }
        if moved.indices.contains(board) {
            moved[board].append(tile)
        } else {
            moved.append([tile])
        }
        return HomeLayout(boards: moved, hidden: hidden, small: small)
    }

    /// Whether a tile can leave its board for a new one: alone on its board, it would only make the same board again.
    func canStartBoard(with tile: HomeTile) -> Bool {
        guard let from = board(of: tile) else { return false }
        return boards[from].contains { $0 != tile && !hidden.contains($0) }
    }

    /// The board a swipe goes to, among those on the Home: the next one for a swipe to the left, the one
    /// before for one to the right. None for a swipe that goes up or down as much, a short one, or past the last board.
    static func boardSwiped(to translation: CGSize, from board: Int?, among boards: [Int]) -> Int? {
        guard abs(translation.width) >= 60, abs(translation.width) > 2 * abs(translation.height),
              let place = board.flatMap(boards.firstIndex(of:)) else { return nil }
        let next = translation.width < 0 ? place + 1 : place - 1
        return boards.indices.contains(next) ? boards[next] : nil
    }

    /// As the preferences keep it: every tile in order, the hidden and the small ones by name, and
    /// its boards once it has a second one.
    var preferences: Components.Schemas.HomeTiles {
        .init(
            order: order.map(\.rawValue),
            hidden: HomeTile.allCases.filter(hidden.contains).map(\.rawValue),
            small: HomeTile.allCases.filter(small.contains).map(\.rawValue),
            boards: boards.count > 1 ? boards.map { $0.map(\.rawValue) } : nil
        )
    }
}
