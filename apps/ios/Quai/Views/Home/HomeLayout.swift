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

/// The Home as this iPhone arranged it, on the Home itself (GLOSSARY: Home tiles): its tiles in
/// order, the ones it hid, and the ones it shows small, half the width.
struct HomeLayout: Equatable {
    /// Every tile, top to bottom, hidden ones included where they were.
    let order: [HomeTile]
    let hidden: Set<HomeTile>
    let small: Set<HomeTile>

    /// Small before any choice: Recently added and Wanted, side by side as they always were.
    static let defaultSmall: Set<HomeTile> = [.recentlyAdded, .wanted]
    static let standard = HomeLayout(nil)

    /// From the iPhone's preferences: its order, then any tile it doesn't list yet (a tile added
    /// since) in the app's order; names it doesn't know skipped.
    init(_ tiles: Components.Schemas.HomeTiles?) {
        let listed = (tiles?.order ?? []).compactMap(HomeTile.init(rawValue:))
        var order: [HomeTile] = []
        for tile in listed + HomeTile.allCases where !order.contains(tile) {
            order.append(tile)
        }
        self.order = order
        hidden = Set((tiles?.hidden ?? []).compactMap(HomeTile.init(rawValue:)))
        small = tiles?.small.map { Set($0.compactMap(HomeTile.init(rawValue:))) } ?? Self.defaultSmall
    }

    init(order: [HomeTile], hidden: Set<HomeTile>, small: Set<HomeTile>) {
        self.order = order
        self.hidden = hidden
        self.small = small
    }

    /// The tiles on the Home, in order.
    var shown: [HomeTile] { order.filter { !hidden.contains($0) } }

    /// The hidden tiles, in order, to put back.
    var hiddenTiles: [HomeTile] { order.filter(hidden.contains) }

    func isSmall(_ tile: HomeTile) -> Bool { small.contains(tile) }

    /// The Home's rows, of the tiles shown that have something to show (`has`): a large tile alone;
    /// a small one beside the next if it is small too, else alone on its half. Nothing moves to
    /// fill a half: the order is this iPhone's.
    func rows(showing has: (HomeTile) -> Bool = { _ in true }) -> [[HomeTile]] {
        var rows: [[HomeTile]] = []
        for tile in shown where has(tile) {
            if isSmall(tile), let last = rows.last, last.count == 1, isSmall(last[0]) {
                rows[rows.count - 1].append(tile)
            } else {
                rows.append([tile])
            }
        }
        return rows
    }

    func hiding(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(order: order, hidden: hidden.union([tile]), small: small)
    }

    func showing(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(order: order, hidden: hidden.subtracting([tile]), small: small)
    }

    /// Small made large, large made small.
    func resizing(_ tile: HomeTile) -> HomeLayout {
        HomeLayout(order: order, hidden: hidden, small: small.symmetricDifference([tile]))
    }

    /// With `tile` moved to where `target` is: before it when it comes from below, after it when
    /// from above, as a dragged tile takes the place it is dropped on.
    func moving(_ tile: HomeTile, to target: HomeTile) -> HomeLayout {
        guard tile != target, let from = order.firstIndex(of: tile), let to = order.firstIndex(of: target) else { return self }
        var moved = order
        moved.remove(at: from)
        moved.insert(tile, at: to)
        return HomeLayout(order: moved, hidden: hidden, small: small)
    }

    /// As the preferences keep it: every tile in order, the hidden and the small ones by name.
    var preferences: Components.Schemas.HomeTiles {
        .init(
            order: order.map(\.rawValue),
            hidden: HomeTile.allCases.filter(hidden.contains).map(\.rawValue),
            small: HomeTile.allCases.filter(small.contains).map(\.rawValue)
        )
    }
}
