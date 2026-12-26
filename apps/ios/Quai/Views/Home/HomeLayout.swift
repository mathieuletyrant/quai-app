import SwiftUI

/// One tile of the Home tab, by the name the iPhone's preferences keep (GLOSSARY: Home tiles): the
/// ten kinds, then the other views of some, each placed as a tile of its own (`upcoming:calendar`),
/// a service tile among them for each service (`services:radarr`).
enum HomeTile: String, CaseIterable, Identifiable {
    case upcoming
    /// Named as it was first called: the name iPhones' preferences hold.
    case addedToLibrary = "recentlyAdded"
    case wanted, downloaded, forYou, spotted, storage, services, transfers, trackers
    case upcomingCalendar = "upcoming:calendar"
    case transfersSpeeds = "transfers:speeds"
    case trackersRatio = "trackers:ratio"
    case storageTrend = "storage:trend"
    case storageFills = "storage:fills"
    case spottedLatest = "spotted:latest"
    // The service tiles (GLOSSARY), in the Services tile's order.
    case radarr = "services:radarr"
    case sonarr = "services:sonarr"
    case prowlarr = "services:prowlarr"
    case qbittorrent = "services:qbittorrent"
    case transmission = "services:transmission"
    case deluge = "services:deluge"
    case rtorrent = "services:rtorrent"
    case jellyfin = "services:jellyfin"
    case plex = "services:plex"
    case silo = "services:silo"
    case seerr = "services:seerr"
    case reclaimerr = "services:reclaimerr"
    case maintainerr = "services:maintainerr"
    case cleanuparr = "services:cleanuparr"
    case bazarr = "services:bazarr"
    case spotarr = "services:spotarr"
    case gluetun = "services:gluetun"

    var id: String { rawValue }

    /// The service a service tile is of, by the name the API gives it ("radarr"); nil for any other tile.
    var service: String? {
        let prefix = "services:"
        return rawValue.hasPrefix(prefix) ? String(rawValue.dropFirst(prefix.count)) : nil
    }

    /// The tile this is a view of: itself, for a kind.
    var kind: HomeTile {
        if service != nil { return .services }
        return switch self {
        case .upcomingCalendar: .upcoming
        case .transfersSpeeds: .transfers
        case .trackersRatio: .trackers
        case .storageTrend, .storageFills: .storage
        case .spottedLatest: .spotted
        default: self
        }
    }

    /// Another view of a kind: on the Home only once added from the gallery, and gone when removed.
    var isOtherView: Bool { kind != self }

    /// A view that needs the whole width: never small.
    var isLargeOnly: Bool { self == .storageTrend || self == .spottedLatest }

    /// A view drawn as a square alone: a service tile, never large.
    var isSmallOnly: Bool { service != nil }

    /// Whether it has two sizes to choose from.
    var resizes: Bool { !isLargeOnly && !isSmallOnly }

    /// The ten kinds, in the app's order: each is on a board, shown or hidden.
    static let kinds = allCases.filter { !$0.isOtherView }

    /// Every view of this tile's kind, the kind's own first.
    var views: [HomeTile] { Self.allCases.filter { $0.kind == kind } }

    var title: String {
        switch kind {
        case .upcoming: String(localized: "Upcoming")
        case .addedToLibrary: String(localized: "Added to library")
        case .downloaded: String(localized: "Downloaded")
        case .wanted: String(localized: "Wanted")
        case .storage: String(localized: "Storage")
        case .services: String(localized: "Services")
        case .transfers: String(localized: "Transfers")
        case .trackers: String(localized: "Trackers")
        case .spotted: String(localized: "Spotted")
        default: String(localized: "For you")
        }
    }

    /// What this view is called in the gallery and in a tile's menu; nil for a kind with one view.
    var viewName: String? {
        if let service { return ServiceLook.name(service) }
        return switch self {
        // The services, not "All" of anything else: a key of its own.
        case .services: String(localized: "All.services", defaultValue: "All")
        case .upcoming: String(localized: "List")
        case .upcomingCalendar: String(localized: "Calendar")
        case .transfers: String(localized: "24 Hours")
        case .transfersSpeeds: String(localized: "Speeds")
        case .trackers: String(localized: "Downloads")
        case .trackersRatio: "Ratio"
        case .storage: String(localized: "Now")
        case .storageTrend: String(localized: "Trend")
        case .storageFills: String(localized: "What Fills It")
        case .spotted: String(localized: "Posters")
        case .spottedLatest: String(localized: "Latest.title", defaultValue: "Latest")
        default: nil
        }
    }

    var viewSymbol: String {
        if let service { return ServiceLook.symbol(service) }
        return switch self {
        case .services: "server.rack"
        case .upcoming: "list.bullet"
        case .upcomingCalendar: "calendar"
        case .transfers: "chart.bar.xaxis"
        case .transfersSpeeds: "speedometer"
        case .trackers: "arrow.down.to.line"
        case .trackersRatio: "arrow.up.arrow.down"
        case .storage: "internaldrive"
        case .storageTrend: "chart.xyaxis.line"
        case .storageFills: "square.stack.3d.up"
        case .spotted: "rectangle.grid.1x2"
        case .spottedLatest: "star"
        default: "square"
        }
    }
}

/// The Home as this iPhone arranged it, on the Home itself (GLOSSARY: Home tiles, Board): its boards
/// and their tiles in order, the ones it hid, and the ones it shows small, half the width.
struct HomeLayout: Equatable {
    /// Its boards, left to right: each one's tiles top to bottom, hidden ones included where they
    /// were. Every kind is on one board, another view only once added, and every board has a tile
    /// shown: an iPhone that made no second board has one.
    let boards: [[HomeTile]]
    let hidden: Set<HomeTile>
    let small: Set<HomeTile>

    /// Small before any choice: Added to library and Wanted, side by side as they always were.
    static let defaultSmall: Set<HomeTile> = [.addedToLibrary, .wanted]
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

    /// The boards as the Home keeps them: a tile once, on the first board that lists it; a kind no
    /// board lists at the end of the first (another view no board lists isn't on the Home); and a board
    /// left with no tile shown gone, its hidden tiles on the board before it (after it, for the first).
    private static func kept(_ boards: [[HomeTile]], hidden: Set<HomeTile>) -> [[HomeTile]] {
        var placed: Set<HomeTile> = []
        var once = boards.map { board in board.filter { placed.insert($0).inserted } }
        if once.isEmpty { once = [[]] }
        once[0] += HomeTile.kinds.filter { !placed.contains($0) }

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

    /// Whether a tile is on the Home: on a board, and not hidden. The gallery adds the others.
    func isOn(_ tile: HomeTile) -> Bool { !hidden.contains(tile) && order.contains(tile) }

    /// The views of a kind the gallery offers: each of them, or one alone while they draw the same
    /// (`differ` false): the one on the Home, else the kind's own. Only those `offered`: a service tile
    /// for a service the home has.
    func galleryViews(of kind: HomeTile, differ: Bool, among offered: (HomeTile) -> Bool = { _ in true }) -> [HomeTile] {
        guard !differ else { return kind.views.filter(offered) }
        let onHome = kind.views.filter(isOn)
        return [onHome.count == 1 ? onHome[0] : kind.kind]
    }

    /// The views a tile's menu offers to show it as: its own and those of its kind not on the Home,
    /// in the kind's order. None while they draw the same (`differ` false), or with no other to offer.
    func menuViews(of tile: HomeTile, differ: Bool, among offered: (HomeTile) -> Bool = { _ in true }) -> [HomeTile] {
        let views = tile.views.filter { $0 == tile || (!isOn($0) && offered($0)) }
        return differ && views.count > 1 ? views : []
    }

    func isSmall(_ tile: HomeTile) -> Bool { tile.isSmallOnly || (small.contains(tile) && !tile.isLargeOnly) }

    /// Whether a tile is on the Home at this size: the gallery marks the size it has, not its other one.
    func isOn(_ tile: HomeTile, small: Bool) -> Bool { isOn(tile) && isSmall(tile) == small }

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

    /// Off the Home: a kind hidden where it is, another view gone from its board.
    func hiding(_ tile: HomeTile) -> HomeLayout {
        guard tile.isOtherView else { return HomeLayout(boards: boards, hidden: hidden.union([tile]), small: small) }
        return HomeLayout(boards: boards.map { $0.filter { $0 != tile } }, hidden: hidden, small: small.subtracting([tile]))
    }

    /// With a tile the gallery adds, at the end of `board`; the board just past the last one (the new
    /// board, while the Home is edited) is made for it, and any other that isn't there is the first.
    /// As it is when already on the Home.
    func adding(_ tile: HomeTile, toBoard board: Int) -> HomeLayout {
        guard !isOn(tile) else { return self }
        var moved = boards.map { $0.filter { $0 != tile } }
        if board == moved.count {
            moved.append([tile])
        } else {
            moved[moved.indices.contains(board) ? board : 0].append(tile)
        }
        return HomeLayout(boards: moved, hidden: hidden.subtracting([tile]), small: small)
    }

    /// With a tile the gallery adds at the size it draws it: one already on the Home takes that size,
    /// where it is. A view that needs the whole width stays large.
    func adding(_ tile: HomeTile, small: Bool, toBoard board: Int) -> HomeLayout {
        let added = adding(tile, toBoard: board)
        return added.isSmall(tile) == small ? added : added.resizing(tile)
    }

    /// With `tile` shown as `other`, another view of its kind: `other` takes its place and its size,
    /// and `tile` leaves the Home.
    func replacing(_ tile: HomeTile, with other: HomeTile) -> HomeLayout {
        guard tile != other, isOn(tile), let board = board(of: tile) else { return self }
        var moved = boards.map { $0.filter { $0 != other } }
        guard let place = moved[board].firstIndex(of: tile) else { return self }
        moved[board].insert(other, at: place)
        let sized = isSmall(tile) && other.resizes ? small.union([other]) : small.subtracting([other])
        return HomeLayout(boards: moved, hidden: hidden.subtracting([other]), small: sized).hiding(tile)
    }

    /// With the views an iPhone chose before each was a tile of its own: its Upcoming tile shown as a
    /// calendar, its Trackers tile as ratios, by the names the app kept them under.
    func keeping(upcomingShownAs: String?, trackersShownAs: String?) -> HomeLayout {
        var next = self
        if upcomingShownAs == UpcomingShownAs.calendar.rawValue { next = next.replacing(.upcoming, with: .upcomingCalendar) }
        if trackersShownAs == TrackersShownAs.ratio.rawValue { next = next.replacing(.trackers, with: .trackersRatio) }
        return next
    }

    /// Small made large, large made small; a view that needs the whole width stays large, a service tile small.
    func resizing(_ tile: HomeTile) -> HomeLayout {
        guard tile.resizes else { return self }
        return HomeLayout(boards: boards, hidden: hidden, small: small.symmetricDifference([tile]))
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
