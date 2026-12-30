import SwiftUI

/// One tile of the Home tab, by the name the iPhone's preferences keep (GLOSSARY: Home tiles): the
/// kinds, then the other views of some, each placed as a tile of its own (`upcoming:calendar`),
/// a service tile among them for each service (`services:radarr`), and a tile for each Seerr list
/// (`seerr:trending`).
/// What the Home had to show the last time Quai Home had answered everything: its tiles by name and the
/// counts' row, a line each, kept on this iPhone. At the next launch each keeps its place while Quai Home is
/// waited for. A Seerr list's tile and an instance's carry the name the
/// home gives them after a tab: their header says it while it waits.
struct HomeShown: Equatable {
    static let storageKey = "homeShown"
    /// Not a tile's name: none is a single word starting so.
    private static let counts = "counts-row"

    let names: String

    init(names: String) { self.names = names }

    init(tiles: [HomeTile], counts: Bool, givenName: (HomeTile) -> String? = { _ in nil }) {
        let lines = tiles.map { tile in
            // On one line, whatever the home calls it.
            let name = givenName(tile)?.split(whereSeparator: { $0.isNewline || $0 == "\t" }).joined(separator: " ")
            return name.map { "\(tile.id)\t\($0)" } ?? tile.id
        }
        names = (lines + (counts ? [Self.counts] : [])).joined(separator: "\n")
    }

    /// Each line's name from the home by its tile's name; none is an empty one.
    private var lines: [Substring: Substring] {
        names.split(separator: "\n").reduce(into: [:]) { lines, line in
            let parts = line.split(separator: "\t", maxSplits: 1)
            if let id = parts.first { lines[id] = parts.count > 1 ? parts[1] : "" }
        }
    }

    func had(_ tile: HomeTile) -> Bool { lines[Substring(tile.id)] != nil }
    var hadCounts: Bool { lines[Substring(Self.counts)] != nil }

    /// The name the home gave a tile, when it was kept.
    func givenName(of tile: HomeTile) -> String? {
        lines[Substring(tile.id)].flatMap { $0.isEmpty ? nil : String($0) }
    }
}

enum HomeTile: Hashable, Identifiable {
    case upcoming, addedToLibrary, wanted, downloaded
    /// The first Seerr list of the home, where For you was: it holds that list's place on a Home that
    /// never chose a Seerr list, and is never drawn itself (`HomeLayout.placing`).
    case seerrLists
    case forYou, collections, spotted, storage, services, transfers, trackers, machine
    case upcomingCalendar, transfersSpeeds, trackersRatio, storageTrend, storageFills, spottedLatest
    // The service tiles (GLOSSARY), in the Services tile's order.
    case radarr, sonarr, prowlarr, qbittorrent, transmission, deluge, rtorrent, sabnzbd, nzbget, jellyfin, plex, silo, seerr
    case reclaimerr, maintainerr, cleanuparr, bazarr, spotarr, gluetun
    /// The service tile of a download client's instance (GLOSSARY) after its first, by its id: "qbittorrent-2".
    case instance(String)
    /// One Seerr list's tile (GLOSSARY: Seerr list), by the list's id.
    case seerrList(String)

    /// Every tile but a Seerr list's, with its name, in the app's order.
    private static let named: [(tile: HomeTile, name: String)] = [
        (.upcoming, "upcoming"),
        // Named as it was first called: the name iPhones' preferences hold.
        (.addedToLibrary, "recentlyAdded"),
        (.wanted, "wanted"), (.downloaded, "downloaded"), (.seerrLists, "seerr"), (.forYou, "forYou"),
        (.collections, "collections"), (.spotted, "spotted"), (.storage, "storage"), (.services, "services"), (.transfers, "transfers"),
        (.trackers, "trackers"), (.machine, "machine"),
        (.upcomingCalendar, "upcoming:calendar"), (.transfersSpeeds, "transfers:speeds"),
        (.trackersRatio, "trackers:ratio"), (.storageTrend, "storage:trend"), (.storageFills, "storage:fills"),
        (.spottedLatest, "spotted:latest"),
        (.radarr, "services:radarr"), (.sonarr, "services:sonarr"), (.prowlarr, "services:prowlarr"),
        (.qbittorrent, "services:qbittorrent"), (.transmission, "services:transmission"), (.deluge, "services:deluge"),
        (.rtorrent, "services:rtorrent"), (.sabnzbd, "services:sabnzbd"), (.nzbget, "services:nzbget"), (.jellyfin, "services:jellyfin"), (.plex, "services:plex"),
        (.silo, "services:silo"), (.seerr, "services:seerr"), (.reclaimerr, "services:reclaimerr"),
        (.maintainerr, "services:maintainerr"), (.cleanuparr, "services:cleanuparr"), (.bazarr, "services:bazarr"),
        (.spotarr, "services:spotarr"), (.gluetun, "services:gluetun"),
    ]
    private static let tiles = Dictionary(uniqueKeysWithValues: named.map { ($0.name, $0.tile) })
    private static let names = Dictionary(uniqueKeysWithValues: named.map { ($0.tile, $0.name) })
    private static let seerrListPrefix = "seerr:"
    private static let servicePrefix = "services:"

    /// Every tile the app has by itself: an instance's is known only once its home's services are read, a Seerr list's once
    /// its lists are.
    static let allCases = named.map(\.tile)

    /// Nil for a name the app doesn't know (a tile of a newer app).
    init?(rawValue: String) {
        if let tile = Self.tiles[rawValue] {
            self = tile
        } else if rawValue.hasPrefix(Self.servicePrefix), let instance = HomeTile(laterInstance: String(rawValue.dropFirst(Self.servicePrefix.count))) {
            self = instance
        } else if rawValue.hasPrefix(Self.seerrListPrefix), rawValue.count > Self.seerrListPrefix.count {
            self = .seerrList(String(rawValue.dropFirst(Self.seerrListPrefix.count)))
        } else {
            return nil
        }
    }

    /// The tile of a service's instance (GLOSSARY) after its first ("qbittorrent-2"); nil for a first, which has its
    /// service's, and for a service the app doesn't know.
    init?(laterInstance id: String) {
        let parts = id.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, let number = Int(parts[1]), number > 1, Self.tiles[Self.servicePrefix + parts[0]] != nil else { return nil }
        self = .instance(id)
    }

    var rawValue: String {
        switch self {
        case let .seerrList(id): Self.seerrListPrefix + id
        case let .instance(id): Self.servicePrefix + id
        default: Self.names[self] ?? ""
        }
    }

    var id: String { rawValue }

    /// The service a service tile is of, by the name the API gives it ("radarr"), or its instance's id
    /// ("qbittorrent-2"); nil for any other tile.
    var service: String? {
        rawValue.hasPrefix(Self.servicePrefix) ? String(rawValue.dropFirst(Self.servicePrefix.count)) : nil
    }

    /// The tile this is a view of: itself, for a kind.
    var kind: HomeTile {
        if service != nil { return .services }
        return switch self {
        case .seerrList: .seerrLists
        case .upcomingCalendar: .upcoming
        case .transfersSpeeds: .transfers
        case .trackersRatio: .trackers
        case .storageTrend, .storageFills: .storage
        case .spottedLatest: .spotted
        default: self
        }
    }

    /// The Seerr list a Seerr list's tile is of, by its id; nil for any other tile.
    var seerrListId: String? {
        if case let .seerrList(id) = self { return id }
        return nil
    }

    /// Another view of a kind: on the Home only once added from the gallery, and gone when removed.
    /// For you too, since the Seerr lists took its place, and Collections and Machine, which no Home has until asked.
    var isOtherView: Bool { kind != self || [.forYou, .collections, .machine].contains(self) }

    /// A tile of posters, or of collections: it has a third size, extra large, two rows of them.
    var hasExtraLarge: Bool {
        switch self {
        case .seerrLists, .seerrList, .forYou, .collections, .spotted, .addedToLibrary, .downloaded: true
        default: false
        }
    }

    /// The sizes it can have, the smallest first.
    var sizes: [TileSize] {
        if isSmallOnly { return [.small] }
        if isLargeOnly { return [.large] }
        return hasExtraLarge ? TileSize.allCases : [.small, .large]
    }

    /// A view that needs the whole width: never small.
    var isLargeOnly: Bool { self == .storageTrend || self == .spottedLatest }

    /// A view drawn as a square alone: a service tile, never large.
    var isSmallOnly: Bool { service != nil }

    /// The kinds, in the app's order: each is on a board, shown or hidden.
    static let kinds = allCases.filter { !$0.isOtherView }

    /// The kinds the tile gallery lists.
    static let galleryKinds = kinds + [.machine]

    /// Every view of this tile's kind, the kind's own first.
    var views: [HomeTile] { Self.allCases.filter { $0.kind == kind } }

    /// `views`, each service's followed by those of `instances`, the tiles of the home's instances after the first, that are its own.
    func views(with instances: [HomeTile]) -> [HomeTile] {
        views.flatMap { view in
            [view] + instances.filter { $0.kind == kind && $0.service.map(ServiceLook.service(of:)) == view.service }
        }
    }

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
        case .seerrLists: ServiceLook.name("seerr")
        case .machine: String(localized: "Machine")
        case .collections: String(localized: "Collections")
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
        case .machine: MachineTile.symbol
        case .collections: CollectionsTile.symbol
        case .seerrList, .seerrLists, .forYou: SeerrListTile.symbol
        default: "square"
        }
    }
}

/// A tile's size on the Home (GLOSSARY: Home tiles): small, half the width; large, the whole width;
/// extra large, a tile of posters with two rows of them.
enum TileSize: String, CaseIterable, Identifiable {
    case small, large, extraLarge

    var id: Self { self }

    var label: String {
        switch self {
        case .small: String(localized: "Small")
        case .large: String(localized: "Large")
        case .extraLarge: String(localized: "Extra Large")
        }
    }

    /// Said aloud after a tile's name in the gallery: "Services, large".
    var spoken: String {
        switch self {
        case .small: String(localized: "small")
        case .large: String(localized: "large")
        case .extraLarge: String(localized: "extra large")
        }
    }

    /// What the button that gives a tile this size says: "Make Storage small".
    func resizeLabel(of name: String) -> String {
        switch self {
        case .small: String(localized: "Make \(name) small")
        case .large: String(localized: "Make \(name) large")
        case .extraLarge: String(localized: "Make \(name) extra large")
        }
    }

    var symbol: String {
        switch self {
        case .small: "square"
        case .large: "rectangle"
        case .extraLarge: "rectangle.portrait"
        }
    }

    /// The size after this one among those a tile can have, the smallest first: the next one up, and
    /// from the largest back to the smallest.
    func next(among sizes: [TileSize]) -> TileSize {
        guard let place = sizes.firstIndex(of: self) else { return sizes.first ?? self }
        return sizes[(place + 1) % sizes.count]
    }
}

/// The Home as this iPhone arranged it, on the Home itself (GLOSSARY: Home tiles, Board): its boards
/// and their tiles in order, the ones it hid, the ones it shows small, half the width, the tiles
/// of posters it shows extra large, and what it took off a tile.
struct HomeLayout: Equatable {
    /// Its boards, left to right: each one's tiles top to bottom, hidden ones included where they
    /// were. Every kind is on one board, another view only once added, and every board has a tile
    /// shown: an iPhone that made no second board has one.
    let boards: [[HomeTile]]
    let hidden: Set<HomeTile>
    let small: Set<HomeTile>
    let extraLarge: Set<HomeTile>
    /// What it took off a tile, by name (a measure, a tracker): only the tiles with something taken off.
    let notShown: [HomeTile: Set<String>]

    /// Small before any choice: Added to library and Wanted, side by side as they always were.
    static let defaultSmall: Set<HomeTile> = [.addedToLibrary, .wanted]
    static let standard = HomeLayout(nil)

    /// From the iPhone's preferences: its boards (one, its order, when it says none), then any tile
    /// it doesn't list yet (a tile added since) in the app's order; names it doesn't know skipped.
    init(_ tiles: Components.Schemas.HomeTiles?) {
        let named = { (names: [String]?) in Set((names ?? []).compactMap(HomeTile.init(rawValue:))) }
        let listed = (tiles?.boards ?? [tiles?.order ?? []]).map { $0.compactMap(HomeTile.init(rawValue:)) }
        let before = HomeLayout(
            boards: listed, hidden: named(tiles?.hidden), small: tiles?.small.map { named($0) } ?? Self.defaultSmall,
            extraLarge: named(tiles?.extraLarge), notShown: Self.notShown(tiles?.notShown), kept: false
        )
        self = before.withSeerrListsInForYousPlace(listed: listed)
    }

    /// By tile, those the app doesn't know skipped.
    private static func notShown(_ kept: [Components.Schemas.TileNotShown]?) -> [HomeTile: Set<String>] {
        (kept ?? []).reduce(into: [:]) { tiles, left in
            if let tile = HomeTile(rawValue: left.tile) { tiles[tile, default: []].formUnion(left.names) }
        }
    }

    /// One board, in this order.
    init(order: [HomeTile], hidden: Set<HomeTile>, small: Set<HomeTile>, extraLarge: Set<HomeTile> = []) {
        self.init(boards: [order], hidden: hidden, small: small, extraLarge: extraLarge)
    }

    init(
        boards: [[HomeTile]], hidden: Set<HomeTile>, small: Set<HomeTile>, extraLarge: Set<HomeTile> = [], notShown: [HomeTile: Set<String>] = [:]
    ) {
        self.init(boards: boards, hidden: hidden, small: small, extraLarge: extraLarge, notShown: notShown, kept: true)
    }

    /// `kept` false: the boards as they are listed, before the kinds none of them lists are added.
    private init(
        boards: [[HomeTile]], hidden: Set<HomeTile>, small: Set<HomeTile>, extraLarge: Set<HomeTile>, notShown: [HomeTile: Set<String>], kept: Bool
    ) {
        self.boards = kept ? Self.kept(boards, hidden: hidden) : boards
        self.hidden = hidden
        self.small = small
        // Never both: small wins, as an app from before reads it.
        self.extraLarge = extraLarge.subtracting(small).filter(\.hasExtraLarge)
        self.notShown = notShown.filter { !$0.value.isEmpty }
    }

    /// As it is, but for what is given.
    private func with(
        boards: [[HomeTile]]? = nil, hidden: Set<HomeTile>? = nil, small: Set<HomeTile>? = nil, extraLarge: Set<HomeTile>? = nil,
        notShown: [HomeTile: Set<String>]? = nil
    ) -> HomeLayout {
        HomeLayout(
            boards: boards ?? self.boards, hidden: hidden ?? self.hidden, small: small ?? self.small,
            extraLarge: extraLarge ?? self.extraLarge, notShown: notShown ?? self.notShown
        )
    }

    /// Temporary (docs/temporary-code.md): a Home arranged before the Seerr lists had For you as a
    /// kind. The first Seerr list takes its place, shown or hidden and at the size For you was, and
    /// For you leaves the Home: it is back from the gallery. A Home that already lists a Seerr list,
    /// or their place, chose since: as it is.
    private func withSeerrListsInForYousPlace(listed: [[HomeTile]]) -> HomeLayout {
        let chose = listed.joined().contains { $0.kind == .seerrLists }
        guard !chose, listed.joined().contains(.forYou) else { return with() }
        let swapped = { (tiles: Set<HomeTile>) in tiles.contains(.forYou) ? tiles.subtracting([.forYou]).union([.seerrLists]) : tiles }
        return HomeLayout(
            boards: listed.map { $0.map { $0 == .forYou ? .seerrLists : $0 } },
            hidden: swapped(hidden), small: swapped(small), extraLarge: extraLarge, notShown: notShown
        )
    }

    /// With the home's first Seerr list where their place is held, while this Home never chose one:
    /// that list's tile, at the place's size. As it is in a home without a Seerr list, once the
    /// place is hidden, or when that list is already on the Home (the place then goes).
    func placing(firstSeerrList id: String?) -> HomeLayout {
        guard let id, isOn(.seerrLists) else { return self }
        let first = HomeTile.seerrList(id)
        return isOn(first) ? hiding(.seerrLists) : replacing(.seerrLists, with: first)
    }

    /// As this iPhone keeps it: the first Seerr list's tile, where `placing` drew it, is no choice of
    /// its own, so their place is held again, at the tile's size. As it is once the Home shows
    /// another list, or none.
    func holdingPlace(ofFirstSeerrList id: String?) -> HomeLayout {
        guard let id, hidden.contains(.seerrLists) else { return self }
        return replacing(.seerrList(id), with: .seerrLists)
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
    func galleryViews(of kind: HomeTile, differ: Bool, instances: [HomeTile] = [], among offered: (HomeTile) -> Bool = { _ in true }) -> [HomeTile] {
        guard !differ else { return kind.views(with: instances).filter(offered) }
        let onHome = kind.views.filter(isOn)
        return [onHome.count == 1 ? onHome[0] : kind.kind]
    }

    /// The views a tile's menu offers to show it as: its own and those of its kind not on the Home,
    /// in the kind's order. None while they draw the same (`differ` false), or with no other to offer.
    func menuViews(of tile: HomeTile, differ: Bool, instances: [HomeTile] = [], among offered: (HomeTile) -> Bool = { _ in true }) -> [HomeTile] {
        let views = tile.views(with: instances).filter { $0 == tile || (!isOn($0) && offered($0)) }
        return differ && views.count > 1 ? views : []
    }

    func isSmall(_ tile: HomeTile) -> Bool { tile.isSmallOnly || (small.contains(tile) && !tile.isLargeOnly) }

    /// A tile's size: one its kind has.
    func size(of tile: HomeTile) -> TileSize {
        if isSmall(tile) { return .small }
        return extraLarge.contains(tile) && tile.hasExtraLarge ? .extraLarge : .large
    }

    /// Whether a tile is on the Home at this size: the gallery marks the size it has, not its other ones.
    func isOn(_ tile: HomeTile, size: TileSize) -> Bool { isOn(tile) && self.size(of: tile) == size }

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
        let notShown = notShown.filter { $0.key != tile }
        guard tile.isOtherView else { return with(hidden: hidden.union([tile]), notShown: notShown) }
        return with(
            boards: boards.map { $0.filter { $0 != tile } }, small: small.subtracting([tile]), extraLarge: extraLarge.subtracting([tile]),
            notShown: notShown
        )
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
        return with(boards: moved, hidden: hidden.subtracting([tile]))
    }

    /// With a tile the gallery adds at the size it draws it: one already on the Home takes that size,
    /// where it is. A view that needs the whole width stays large.
    func adding(_ tile: HomeTile, size: TileSize, toBoard board: Int) -> HomeLayout {
        adding(tile, toBoard: board).sizing(tile, size)
    }

    /// With `name` off a tile, or back on it, among the `names` of all it can show now. The last one shown stays, and so
    /// does what was taken off and isn't in the home now: it may be back.
    func toggling(_ name: String, among names: [String], on tile: HomeTile) -> HomeLayout {
        let off = notShown[tile] ?? []
        let shown = Set(names.chosen(without: off, by: \.self)).symmetricDifference([name])
        guard names.contains(name), !shown.isEmpty else { return self }
        return with(notShown: notShown.merging([tile: off.subtracting(names).union(Set(names).subtracting(shown))]) { $1 })
    }

    /// With `tile` shown as `other`, another view of its kind: `other` takes its place, its size and what it shows,
    /// and `tile` leaves the Home.
    func replacing(_ tile: HomeTile, with other: HomeTile) -> HomeLayout {
        guard tile != other, isOn(tile), let board = board(of: tile) else { return self }
        var moved = boards.map { $0.filter { $0 != other } }
        guard let place = moved[board].firstIndex(of: tile) else { return self }
        moved[board].insert(other, at: place)
        // Its size, when the other has it: else large.
        let size = other.sizes.contains(size(of: tile)) ? size(of: tile) : .large
        let choices = notShown.merging([other: notShown[tile] ?? []]) { $1 }
        return with(boards: moved, hidden: hidden.subtracting([other]), notShown: choices).sizing(other, size).hiding(tile)
    }

    /// With the views an iPhone chose before each was a tile of its own: its Upcoming tile shown as a
    /// calendar, its Trackers tile as ratios, by the names the app kept them under.
    func keeping(upcomingShownAs: String?, trackersShownAs: String?) -> HomeLayout {
        var next = self
        if upcomingShownAs == UpcomingShownAs.calendar.rawValue { next = next.replacing(.upcoming, with: .upcomingCalendar) }
        if trackersShownAs == TrackersShownAs.ratio.rawValue { next = next.replacing(.trackers, with: .trackersRatio) }
        return next
    }

    /// At another size, one its kind has: else as it is.
    func sizing(_ tile: HomeTile, _ size: TileSize) -> HomeLayout {
        guard tile.sizes.contains(size) else { return self }
        return with(
            small: size == .small ? small.union([tile]) : small.subtracting([tile]),
            extraLarge: size == .extraLarge ? extraLarge.union([tile]) : extraLarge.subtracting([tile])
        )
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
        return with(boards: moved)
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
        return with(boards: moved)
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

    /// As the preferences keep it: every tile in order, the hidden, the small and the extra large
    /// ones by name (none extra large: unsaid), its boards once it has a second one, and what it took off its tiles.
    var preferences: Components.Schemas.HomeTiles {
        // In the app's order, then the Seerr lists' tiles in the Home's.
        let named = { (tiles: Set<HomeTile>) in
            (HomeTile.allCases.filter(tiles.contains) + order.filter { !HomeTile.allCases.contains($0) && tiles.contains($0) }).map(\.rawValue)
        }
        return .init(
            order: order.map(\.rawValue),
            hidden: named(hidden),
            small: named(small),
            extraLarge: extraLarge.isEmpty ? nil : named(extraLarge),
            boards: boards.count > 1 ? boards.map { $0.map(\.rawValue) } : nil,
            notShown: notShown.isEmpty ? nil : order.compactMap { tile in
                notShown[tile].map { Components.Schemas.TileNotShown(tile: tile.rawValue, names: $0.sorted()) }
            }
        )
    }
}
