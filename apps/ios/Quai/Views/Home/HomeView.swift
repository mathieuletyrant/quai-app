import SwiftUI

typealias RunningActivity = Components.Schemas.RunningActivity

/// What's going on today, from the running activities, grouped the way the Home tiles show them.
struct Today {
    var downloading: [RunningActivity] = []
    /// Titles on their way: searched for, or importing.
    var requested: [RunningActivity] = []

    /// `subjects`: what each flow follows, by flow id; a flow left out is read as media.
    init(_ activities: [RunningActivity], subjects: [String: Components.Schemas.FlowSubject]) {
        for activity in activities {
            switch subjects[activity.attributes.flowId] ?? .media {
            case .playback, .request:
                // What plays is read by itself (`Connection.playbacks`); requests have their own tile.
                break
            case .media:
                if activity.content.tone == .done { continue }
                if activity.content.progress != nil {
                    downloading.append(activity)
                } else {
                    requested.append(activity)
                }
            }
        }
        downloading.sort { ($0.content.progress ?? 0) > ($1.content.progress ?? 0) }
    }
}

extension RunningActivity {
    var stepLabel: String {
        let steps = attributes.steps
        return steps.indices.contains(content.step) ? steps[content.step].label : ""
    }

    var tint: Color { Palette.tint(tone: content.tone.rawValue, color: attributes.color) }
}

/// Whether the Home follows a tile, Transfers or Machine (GLOSSARY: Follow): only while that tile can be
/// seen, on the Home tab with no screen over it and the app in front.
struct HomeFollow: Equatable {
    /// Between two reads: what Quai Home keeps a download client's answer for.
    static let period = Duration.seconds(5)

    let tab: AppTab
    /// The app is in front.
    let active: Bool
    /// The Home itself is on screen, not a screen it opened.
    let shown: Bool
    /// This iPhone hid the tile.
    let hidden: Bool

    var follows: Bool { tab == .home && active && shown && !hidden }

    /// Asks every read at the same time, now then every period, until its task is cancelled. The period starts once
    /// they have answered (sooner, Quai Home would give the answer it still keeps), or once `patience` is over: a
    /// download client that hangs doesn't hold the machine's read, and its own isn't asked again meanwhile.
    @MainActor static func each(
        _ reads: [@MainActor @Sendable () async -> Void], every period: Duration = period, patience: Duration = .seconds(2)
    ) async {
        let onTheirWay = ReadsOnTheirWay()
        await withDiscardingTaskGroup { group in
            while !Task.isCancelled {
                for (place, read) in reads.enumerated() where onTheirWay.places.insert(place).inserted {
                    group.addTask { await onTheirWay.answer(read, at: place) }
                }
                let asked = ContinuousClock.now
                while !onTheirWay.places.isEmpty, !Task.isCancelled, ContinuousClock.now - asked < patience {
                    try? await Task.sleep(for: .milliseconds(50))
                }
                try? await Task.sleep(for: period)
            }
        }
    }
}

/// The reads of `HomeFollow.each` not answered yet, by their place among them.
@MainActor private final class ReadsOnTheirWay {
    var places: Set<Int> = []

    func answer(_ read: @MainActor @Sendable () async -> Void, at place: Int) async {
        await read()
        places.remove(place)
    }
}

/// Which of the tiles showing speeds the Home follows now. One task reads them, on one clock: with a clock each they
/// would drift apart, and the same download would show on one and not yet on the other.
struct FollowedTiles: Equatable {
    let transfers: Bool
    let machine: Bool

    var isEmpty: Bool { !transfers && !machine }
}

/// The Home tab: what needs you (to fix, requests, alerts) as counts under the title, the VPN while
/// it is down, then the tiles that are always there (Upcoming, the library's highlights, the disk,
/// the services, the trackers).
/// What plays and what's on its way (searched, downloading, importing) is in the live bar, over the tabs.
struct HomeView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @Binding var tab: AppTab
    /// The taps on the Home's tab while it is on screen: each one goes back to the first board.
    private let tabTaps: HomeTabTaps
    /// The tile gallery is open (GLOSSARY: Tile gallery).
    @State private var showsGallery: Bool
    @State private var taps = NotificationTaps.shared
    /// The Home is being arranged: its tiles wobble, move, resize and are removed (GLOSSARY: Home tiles).
    @State private var editing: Bool
    /// Why the last change to the Home wasn't saved.
    @State private var saving = Asking()
    /// Free up space, opened from a large Storage tile's line.
    @State private var freesUpSpace = false
    /// The board on screen, by its place among the iPhone's boards (GLOSSARY: Board).
    @State private var board: Int? = 0
    /// Where the boards' scroll is: `show` moves it by a board's width.
    @State private var boardsPosition = ScrollPosition()
    /// Each board's height: the Home is as tall as the one on screen.
    @State private var boardHeights: [Int: CGFloat] = [:]
    /// A board's width: the page's.
    @State private var boardsWidth: CGFloat = 0
    /// Where the boards are on the screen: a swipe there is theirs, one anywhere else on the Home is `boardSwipe`'s.
    @State private var boardsPlace = BoardsPlace()
    /// What the library's tiles show, kept between two drawings.
    @State private var highlightsShown = HighlightsShown()
    /// A swipe is taking the Home from a board to another.
    @State private var boardsMoving = false
    /// A tile just sent to another board: the Home goes there with it.
    @State private var followed: HomeTile?
    /// The Home itself is on screen: not while a screen it opened covers it.
    @State private var isShown = false
    /// A screen the Home opened covers it: what was done there may have changed its tiles.
    @State private var isCovered = false
    /// The titles a Library tile opened, on their screen.
    @State private var tileTitles: TileTitles?
    /// The list a large tile of posters opened from its header: For you, Spotted, a Seerr list.
    @State private var openedList: HomeTile?
    /// The screen chosen in the Screens menu.
    @State private var openedScreen: MenuScreen?
    /// The title a poster of a large tile opened: its page, or its preview.
    @State private var titlePages = TitleRequests()
    /// The collection a large Collections tile opened.
    @State private var openedCollection: CollectionRef?
    /// Ties each tile to the screen it opens (`opening`).
    @Namespace private var zoom

    init(tab: Binding<AppTab>, tabTaps: HomeTabTaps = HomeTabTaps(), editing: Bool = false, gallery: Bool = false) {
        _tab = tab
        self.tabTaps = tabTaps
        _editing = State(initialValue: editing)
        _showsGallery = State(initialValue: gallery)
    }

    /// The Home as this iPhone arranged it, the home's first Seerr list where their place is held.
    private var layout: HomeLayout { connection.homeShown }
    /// The Home of an iPhone that arranged nothing.
    private var standard: HomeLayout { HomeLayout.standard.placing(firstSeerrList: connection.firstSeerrList) }
    /// A tile for each Seerr list of the home, in Seerr's order.
    private var seerrTiles: [HomeTile] { (connection.seerrLists?.items ?? []).map { .seerrList($0.id) } }

    private var transfersFollow: HomeFollow {
        HomeFollow(tab: tab, active: scenePhase == .active, shown: isShown, hidden: !HomeTile.transfers.views.contains(where: layout.isOn))
    }

    /// Whether the Home follows its Machine tile: as Transfers', and while the gallery is open, which offers it once read.
    private var machineFollow: HomeFollow {
        HomeFollow(
            tab: tab, active: scenePhase == .active, shown: isShown,
            hidden: !layout.isOn(.machine) && !(showsGallery && connection.readsMachine)
        )
    }

    private var followedTiles: FollowedTiles { FollowedTiles(transfers: transfersFollow.follows, machine: machineFollow.follows) }

    /// Whether the Home follows its Spotted tile: as Transfers', and only while an Identification is on its way.
    private var spottedFollow: HomeFollow {
        let identifying = connection.spotted?.isIdentifying == true
        return HomeFollow(
            tab: tab, active: scenePhase == .active, shown: isShown,
            hidden: !identifying || !HomeTile.spotted.views.contains(where: layout.isOn)
        )
    }

    private var highlights: LibraryHighlights? { connection.library.map { highlightsShown.of($0.items, downloaded: connection.downloaded?.items ?? []) } }
    private var alerts: [Components.Schemas.ActiveAlert] { connection.alerts?.items ?? [] }
    private var fixes: [Fix] { connection.fixes?.items ?? [] }
    private var requests: [Components.Schemas.MediaRequest] { connection.requests?.items ?? [] }
    private var upcoming: Components.Schemas.Upcoming? { connection.upcoming }
    private var diskIsLow: Bool { alerts.contains { $0.kind == .diskLow } }

    /// The first reads haven't answered yet, on an iPhone that doesn't know its Home's tiles: the Home shows
    /// tiles' shapes instead of tiles popping in one by one. Once it knows them, each waits at its own place.
    private var isLoading: Bool {
        !connection.knowsHomeTiles && (connection.awaits(\.fixes) || connection.awaits(\.requests) || connection.awaits(\.upcoming))
    }

    /// What had something to show the last time Quai Home had answered everything, by name, a line each: a
    /// tile, or the counts' row. At the next launch each keeps its place while Quai Home is waited for; one
    /// that had nothing isn't drawn only to go.
    @AppStorage(HomeShown.storageKey) private var shownBeforeNames = ""
    private var shownBefore: HomeShown { HomeShown(names: shownBeforeNames) }

    /// One of the reads every Home makes hasn't answered yet: its tiles wait together and fill together,
    /// so none stands full beside another still grey. A read that failed, or a server out of reach, is an answer.
    private var awaitsHome: Bool {
        connection.awaits(\.fixes) || connection.awaits(\.requests) || connection.awaits(\.upcoming)
            || connection.awaits(\.services) || connection.awaits(\.trackersTile)
            || (!connection.isRead(\.library) && connection.failure(of: \.library) == nil && connection.lastError == nil)
    }

    /// Whether a tile still waits for Quai Home: with the Home, and for a read of its own (the ideas worked
    /// out when asked, the transfers followed apart) until that one answers too.
    private func awaitsState(_ tile: HomeTile) -> Bool {
        if awaitsHome { return true }
        return switch tile.kind {
        case .transfers: connection.transfers == nil && connection.transfersAnswered && connection.lastError == nil
        case .machine: connection.machine == nil && connection.machineAnswered && connection.lastError == nil
        case .forYou: connection.awaits(\.suggestions)
        case .collections: connection.awaits(\.collections)
        case .spotted: connection.awaits(\.spotted)
        case .seerrLists: connection.awaits(\.seerrLists)
        default: false
        }
    }

    /// A tile drawn as its shape: Quai Home is waited for, and it had something to show last time.
    private func waits(_ tile: HomeTile) -> Bool { awaitsState(tile) && shownBefore.had(tile) }

    /// What has something to show, once Quai Home has answered everything and is in reach: nil until then.
    private var shownNowNames: String? {
        guard connection.knowsHomeTiles, connection.lastError == nil, !layout.shown.contains(where: awaitsState) else { return nil }
        let counts = HomeCount.of(fixes: fixes.count, requests: requests.count, alerts: alerts.count)
        return HomeShown(tiles: layout.shown.filter(has), counts: !counts.isEmpty) { tile in
            ownName(tile)
        }.names
    }

    var body: some View {
        NavigationStack {
            Screen {
                TabHeader(eyebrow: Date.now.eyebrow, title: Date.now.partOfDay) {
                    if !editing {
                        ScreensMenu(screens: screens, editHome: canEdit ? { edit(.start) } : nil) { openedScreen = $0 }
                            .transition(.opacity)
                    }
                }
            } content: {
                VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                    if isLoading {
                        HomeSkeleton(showsStorage: connection.library == nil)
                            .transition(.opacity)
                    } else {
                        let counts = HomeCount.of(fixes: fixes.count, requests: requests.count, alerts: alerts.count)
                        if editing {
                            HomeEditBar(isStandard: layout == standard, status: saving.failure, edit: edit)
                                .transition(.opacity)
                        } else if awaitsHome, shownBefore.hadCounts {
                            WaitingCountsRow()
                                .transition(.opacity)
                        } else if !counts.isEmpty {
                            HomeCountsRow(counts: counts)
                                .transition(.opacity)
                        }
                        if !editing, let vpn = connection.services?.vpn, !vpn.up {
                            vpnTile(vpn)
                                .transition(.opacity)
                        }
                        boards
                            .transition(.opacity)
                    }
                }
                .animation(.smooth(duration: 0.35), value: isLoading)
                .animation(.smooth(duration: 0.3), value: layout)
                .animation(.smooth(duration: 0.3), value: boardOnScreen)
                .animation(.smooth(duration: 0.25), value: editing)
                .animation(.smooth(duration: 0.35), value: connection.library == nil)
                .animation(.smooth(duration: 0.35), value: connection.services?.vpn?.up)
            }
            // Beside the scroll: it would take the vertical drag with it.
            .simultaneousGesture(boardSwipe, isEnabled: pages.count > 1)
            // Over the tiles, as iOS's own Home Screen: the page scrolls past them.
            .safeAreaInset(edge: .bottom, spacing: 0) { boardDots }
            .onAppear {
                isShown = true
                // Back from a screen it opened. The tab opened again reads by itself (`RootView`).
                if isCovered { Task { await connection.reload(.home) } }
                isCovered = false
            }
            .onDisappear {
                isShown = false
                isCovered = tab == .home
            }
            .sheet(isPresented: $showsGallery) {
                TileGallery(
                    layout: layout, differ: viewsDiffer, offered: offers, instances: laterInstances,
                    // For you once the home has ideas, Collections once one misses a movie.
                    seerr: seerrTiles + [HomeTile.forYou, .collections].filter { has($0) || layout.isOn($0) },
                    sizes: TileSize.allCases.filter(keeps), name: name,
                    add: { edit(.add($0, $1)) }, preview: galleryPreview
                )
            }
            // On the Home, not a Storage tile's line: several views can carry it, and once all is removed
            // the line goes, the sheet saying what came back stays. Closed, the disk's free space read again.
            .sheet(isPresented: $freesUpSpace, onDismiss: reloadDisk) {
                FreeUpSpaceSheet()
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
            // The disk's last 7 days, once a tile draws them: on the Home, or in the gallery.
            .task(id: layout.isOn(.storageTrend) || showsGallery) {
                // The gallery reads them each time it opens: closed, nothing reads them again unless the tile is on the Home.
                if showsGallery || (layout.isOn(.storageTrend) && !connection.isRead(\.storageWeek)) { await connection.loadStorageWeek() }
            }
            // For you's ideas, once its tile is on the Home or the gallery opens: the Home reads them only for the tile.
            .task(id: layout.isOn(.forYou) || showsGallery) {
                if layout.isOn(.forYou) || showsGallery, !connection.isRead(\.suggestions) { await connection.loadSuggestions() }
            }
            // The collections, as For you's ideas.
            .task(id: layout.isOn(.collections) || showsGallery) {
                if layout.isOn(.collections) || showsGallery, !connection.isRead(\.collections) { await connection.loadCollections() }
            }
            // The gallery draws the Spotted tile even off the Home: read for it, when the Home didn't.
            .task(id: showsGallery) {
                if showsGallery, !connection.isRead(\.spotted) { await connection.loadSpottedForHome() }
            }
            // Every state answered: what has something to show, for the next launch.
            .task(id: shownNowNames) {
                if let shownNowNames { shownBeforeNames = shownNowNames }
            }
            // Once this iPhone's Home is read: the views it chose before each was a tile of its own.
            .task(id: connection.devicePreferences != nil) { keepShownAs() }
            // A notification or a Widget that names a screen, tapped.
            .navigationDestination(item: $taps.opened) { screen in
                screen.destination
            }
            // A Spotted notification, tapped: its Share's page.
            .sheet(item: $taps.share) { share in
                ShareView(id: share.id, source: share.source)
            }
            .navigationDestination(item: $tileTitles) { titles in
                TileTitlesView(shows: titles).zooms(from: titles.tile, in: zoom)
            }
            .navigationDestination(item: $openedScreen) { $0.view }
            .navigationDestination(item: $openedList) { tile in
                list(of: tile).zooms(from: tile, in: zoom)
            }
            .titleRequests(titlePages)
            .collectionSheet($openedCollection)
            // The tiles are read each time the tab opens (`RootView`), not polled, but Transfers and Machine, which
            // are followed: Quai Home works the To fix list out every 2 minutes; a pull has it worked out again.
            .refreshable {
                async let activities: Void = connection.refresh()
                async let alerts: Void = connection.loadAlerts()
                async let tiles: Void = connection.reload(.home, now: true)
                _ = await (activities, alerts, tiles)
            }
            .task {
                // The activities are read app-wide, for the live bar; the alerts while the Home is open.
                var opening = true
                while !Task.isCancelled {
                    await connection.loadAlerts()
                    // The alerts failed when the Home opened, so Spotted went unread: read as soon as they say the home has
                    // Spotarr. Not on the first turn, when the Home's own read is still on its way.
                    if !opening, connection.offersSpotted, !connection.isRead(\.spotted) { await connection.loadSpotted() }
                    opening = false
                    try? await Task.sleep(for: .seconds(15))
                }
            }
            // The Spotted tile, followed only while an Identification is on its way: its titles show as they are found.
            .task(id: spottedFollow) {
                guard spottedFollow.follows else { return }
                await SpottedFollow.each { await connection.loadSpotted() }
            }
            // The Transfers and the Machine tiles are followed: read again every few seconds, only while they can be seen.
            .task(id: followedTiles) {
                let tiles = followedTiles
                guard !tiles.isEmpty else { return }
                await HomeFollow.each(connection.reads(of: tiles))
            }
        }
    }

    /// What the Screens menu lists: the services say whether the home has a download client, even with no Transfers tile.
    private var screens: [MenuScreen] {
        MenuScreen.offered(
            opensTransfers: connection.listsTorrents && connection.services?.downloadClients != nil,
            offersSpotted: connection.offersSpotted
        )
    }

    /// With tiles only: none yet (nothing read, the server out of reach), nothing to edit. Every tile removed: the way
    /// back to the gallery.
    private var canEdit: Bool { !isLoading && (!boardsShown.isEmpty || layout.shown.isEmpty) }

    /// The boards' dots, once there are two boards.
    private var boardDots: some View {
        Group {
            if !isLoading, pages.count > 1 {
                BoardDots(boards: boardsShown, new: newBoard, current: boardOnScreen) {
                    show($0)
                } drop: {
                    edit(.moveToBoard($0, $1))
                }
                .padding(.bottom, 8)
                .transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.25), value: pages)
    }

    /// The boards with something to show, left to right, by their place among the iPhone's boards.
    private var boardsShown: [Int] { layout.boardsShown(showing: has) }

    /// The new board's place, while the Home is edited: after the last one. None in a home that wouldn't keep it.
    private var newBoard: Int? { editing && connection.keepsBoards ? layout.boards.count : nil }

    /// What a swipe goes through: the boards, then the new one while the Home is edited.
    private var pages: [Int] { boardsShown + (newBoard.map { [$0] } ?? []) }

    /// The board on screen; the first one when the one it was on is gone.
    private var boardOnScreen: Int? {
        board.flatMap { pages.contains($0) ? $0 : nil } ?? pages.first
    }

    /// Goes with the tile just moved to this board, once the board is laid out with it: a board
    /// just made isn't there to go to before.
    private func follow(to laidOut: Int) {
        guard let followed, layout.board(of: followed) == laidOut else { return }
        self.followed = nil
        Task { show(laidOut) }
    }

    /// Brings a board on screen. By its place times the page's width, not by its name: a board just
    /// made, or one whose height is changing, is not yet one the scroll finds.
    private func show(_ page: Int, animated: Bool = true) {
        guard let place = pages.firstIndex(of: page) else { return }
        board = page
        withAnimation(animated ? .smooth(duration: 0.3) : nil) {
            boardsPosition.scrollTo(x: CGFloat(place) * boardsWidth)
        }
    }

    /// The Home's boards side by side, one on screen at a time: a swipe left or right changes it
    /// (GLOSSARY: Board). With one board, nothing to swipe. While the Home is edited, the new board
    /// comes last, and a tile dropped on an edge moves to the board on that side.
    private var boards: some View {
        let shown = boardsShown
        // As tall as the board on screen; as the tallest one while a swipe brings another in, so none comes in cut.
        let height = boardsMoving ? pages.compactMap { boardHeights[$0] }.max() : boardOnScreen.flatMap { boardHeights[$0] }
        return ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 0) {
                ForEach(shown, id: \.self) { index in
                    tiles(on: index)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: {
                            boardHeights[index] = $0
                            follow(to: index)
                        }
                        .boardPage(height: height)
                }
                if let newBoard {
                    NewBoard { edit(.moveToBoard($0, newBoard)) }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { boardHeights[newBoard] = $0 }
                        .boardPage(height: height)
                        .id(newBoard)
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition($boardsPosition)
        // A swipe's own: the board most of the page shows.
        .onScrollGeometryChange(for: Int.self) { scroll in
            Int((scroll.contentOffset.x / max(scroll.containerSize.width, 1)).rounded())
        } action: { _, place in
            if pages.indices.contains(place) { board = pages[place] }
        }
        .scrollIndicators(.hidden)
        .scrollDisabled(pages.count < 2)
        .onScrollPhaseChange { _, phase in boardsMoving = phase != .idle }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { boardsWidth = $0 }
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { boardsPlace.frame = $0 }
        .overlay { if editing { boardEdges } }
        // A scroll shows its content under the bars beside it too (the tabs, on a wide screen): the next board stays out of there.
        .clipped()
        // Edge to edge: a board leaves by the page's edge, not the gutter's.
        .padding(.horizontal, -Metrics.gutter)
        // The room `boardPage` leaves around a board, taken back.
        .padding(.vertical, -Metrics.boardMargin)
        .onChange(of: layout) { before, _ in
            // To a board that was there: at once. Its height may not change (a small tile beside another), so `follow` wouldn't hear of it.
            guard let followed, let next = layout.board(of: followed), before.boards.indices.contains(next) else { return }
            self.followed = nil
            Task { show(next) }
        }
        .onChange(of: pages) {
            // The board on screen may have changed place, or gone (emptied, or the new one once Done): then the nearest one left.
            guard let board, let next = pages.contains(board) ? board : pages.last(where: { $0 < board }) ?? pages.first else { return }
            show(next, animated: next != board)
        }
        // The gallery closed: the boards were laid out again under it, and the scroll may not be where the board on screen is.
        .onChange(of: showsGallery) {
            if !showsGallery, let boardOnScreen { show(boardOnScreen, animated: false) }
        }
        // Not while a screen the Home opened covers it: that tap closes the screen, and the board stays.
        .onChange(of: tabTaps) {
            if isShown, let first = pages.first, first != boardOnScreen { show(first) }
        }
        // A page of another width (the iPhone turned, opened or closed): the same board, where it now is.
        .onChange(of: boardsWidth) {
            if let boardOnScreen { show(boardOnScreen, animated: false) }
        }
    }

    /// A swipe left or right anywhere else on the Home (its title, the room under a short board)
    /// changes the board too: on the boards themselves, the finger moves them.
    private var boardSwipe: some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .global).onEnded { drag in
            guard let page = HomeLayout.boardSwiped(to: drag.translation, from: boardOnScreen, among: pages),
                  !boardsPlace.frame.contains(drag.startLocation) else { return }
            show(page)
        }
    }

    /// The Home's edges while it is edited, each only where a board is on that side.
    private var boardEdges: some View {
        let place = boardOnScreen.flatMap(pages.firstIndex(of:)) ?? 0
        return HStack(spacing: 0) {
            if place > 0 {
                BoardEdge(edge: .leading) { edit(.moveToBoard($0, pages[place - 1])) }
            }
            Spacer(minLength: 0)
            if place < pages.count - 1 {
                BoardEdge(edge: .trailing) { edit(.moveToBoard($0, pages[place + 1])) }
            }
        }
    }

    /// A tile's other boards, for its menu, and a new one unless it is alone on its own.
    private func boardMoves(_ tile: HomeTile) -> [BoardMove] {
        let own = layout.board(of: tile)
        let shown = boardsShown
        var moves = shown.enumerated().filter { $0.element != own }.map {
            BoardMove(
                name: String(localized: "Board \($0.offset + 1)"), alone: String(localized: "Move to Board \($0.offset + 1)"),
                systemImage: "rectangle.on.rectangle", board: $0.element
            )
        }
        if connection.keepsBoards, layout.canStartBoard(with: tile) {
            moves.append(BoardMove(
                name: String(localized: "New Board"), alone: String(localized: "Move to New Board"),
                systemImage: "plus.rectangle.on.rectangle", board: layout.boards.count
            ))
        }
        return moves
    }

    /// A board's tiles once the first reads have answered, as this iPhone arranged them: each one only
    /// when it has something to show and isn't hidden; two small ones in a row side by side, and the
    /// rows in two columns on a wide screen.
    private func tiles(on board: Int) -> some View {
        TileColumns {
            ForEach(layout.rows(on: board, showing: { waits($0) || has($0) }), id: \.self) { row in
                if row.count == 1, let only = row.first, !layout.isSmall(only) {
                    cell(only)
                } else {
                    TileRow {
                        ForEach(row) { cell($0) }
                        // A small tile alone keeps its half, on the left.
                        if row.count == 1 { Color.clear.frame(maxWidth: .infinity) }
                    }
                }
            }
        }
    }

    /// Whether a tile has something to show now: a tile without stays out wherever it is placed.
    private func has(_ tile: HomeTile) -> Bool {
        // A service tile: once its service is one the home has.
        if let service = tile.service { return connection.services?.items.contains { $0.id == service } == true }
        // A Seerr list's: while Seerr has the list, and one of its first titles is free to request.
        if let id = tile.seerrListId { return connection.seerrList(id)?.titles.contains(where: SeerrListTile.isFree) ?? false }
        // One that its Quai Home can't read, or doesn't yet: none.
        if tile == .machine { return connection.machine?.now != nil }
        if tile == .collections { return connection.collections?.items.isEmpty == false }
        return kindHas(tile.kind)
    }

    /// Whether a kind has something to show now, whichever of its views draws it.
    private func kindHas(_ kind: HomeTile) -> Bool {
        switch kind {
        // Their place alone: the first Seerr list's tile is drawn there (`HomeLayout.placing`).
        case .seerrLists: false
        // Only undated cleanups (by ratio) would leave the tile empty: Upcoming still lists them.
        case .upcoming: upcoming?.items.contains { $0.at != nil } == true
        case .addedToLibrary, .wanted: highlights.map { !$0.isEmpty } ?? false
        case .downloaded: highlights?.downloaded.isEmpty == false
        case .storage: connection.library?.disk != nil
        // Always there once read: the one tile that says all is well.
        case .services: !(connection.services?.items.isEmpty ?? true)
        // A home without a download client has none.
        case .transfers: transfersReading != nil
        case .trackers: !(connection.trackersTile?.rows.isEmpty ?? true)
        // A home without Spotarr has none.
        case .spotted: connection.offersSpotted && connection.spotted != nil
        default: !(connection.suggestions?.items.isEmpty ?? true)
        }
    }

    private func cell(_ tile: HomeTile) -> some View {
        let size = layout.size(of: tile)
        let choices = choices(of: tile)
        return HomeTileCell(
            tile: tile, name: name(tile), size: size, sizes: tile.sizes.filter(keeps), editing: editing, edit: edit,
            views: menuViews(of: tile), viewName: name,
            choices: choices, shownChoices: Set(choices.map(\.id).chosen(without: notShown(on: tile), by: \.self)),
            boardMoves: boardMoves(tile)
        ) {
            content(tile, size: size)
                .matchedTransitionSource(id: tile, in: zoom) {
                    $0.clipShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
                }
        }
    }

    /// What a tile's menu offers to show or not: the machine's measures, the trackers. None with a Quai Home that wouldn't keep it.
    private func choices(of tile: HomeTile) -> [TileChoice] {
        guard connection.keepsTileChoices else { return [] }
        return switch tile.kind {
        case .machine: connection.machine.flatMap(MachineReading.init)?.measures.map { TileChoice(id: $0.rawValue, name: $0.name) } ?? []
        case .trackers: connection.trackersTile?.tileChoices(trackersShownAs(tile)) ?? []
        default: []
        }
    }

    /// What this iPhone took off a tile, by name.
    private func notShown(on tile: HomeTile) -> Set<String> { layout.notShown[tile] ?? [] }

    private func trackersShownAs(_ tile: HomeTile) -> TrackersShownAs { tile == .trackersRatio ? .ratio : .downloads }

    /// The name the home gives a tile: its Seerr list's, or its service's instance's (GLOSSARY).
    private func ownName(_ tile: HomeTile) -> String? {
        if let id = tile.seerrListId { return connection.seerrList(id)?.name }
        return tile.service.flatMap { id in connection.services?.items.first { $0.id == id }?.instance?.name }
    }

    /// What a tile is called: the home's own name for it, its view's, or its kind's.
    private func name(_ tile: HomeTile) -> String {
        ownName(tile) ?? tile.viewName ?? tile.title
    }

    /// Whether a size is one this Quai Home keeps: one from before the Seerr lists drops extra large at the next read.
    private func keeps(_ size: TileSize) -> Bool { size != .extraLarge || connection.readsSeerrLists }

    /// The views a tile's menu offers to show it as. A Seerr list's tile: the home's other Seerr
    /// lists with a title to show, not yet on the Home; For you isn't one of them.
    private func menuViews(of tile: HomeTile) -> [HomeTile] {
        guard tile.seerrListId != nil else { return layout.menuViews(of: tile, differ: viewsDiffer(tile), instances: laterInstances, among: offers) }
        let lists = seerrTiles.filter { $0 == tile || (!layout.isOn($0) && has($0)) }
        return lists.count > 1 ? lists : []
    }

    /// The tiles of the home's instances (GLOSSARY) after each service's first; none until its services are read.
    private var laterInstances: [HomeTile] { connection.services?.items.compactMap { HomeTile(laterInstance: $0.id) } ?? [] }

    /// Whether a view is offered, in the gallery and in a tile's menu: a service tile only for a
    /// service the home has, Spotted only in a home with Spotarr, Machine only with a Quai Home that reads its own.
    private func offers(_ tile: HomeTile) -> Bool {
        if tile.kind == .spotted { return connection.offersSpotted }
        if tile == .machine { return connection.offersMachine }
        return tile.service == nil || has(tile)
    }

    /// Whether the views of a tile's kind draw differently now: the tile's menu and the gallery offer
    /// a second one only then. Trackers' only once its downloads are counted, Transfers' only while
    /// its Quai Home keeps its hours.
    private func viewsDiffer(_ tile: HomeTile) -> Bool {
        switch tile.kind {
        case .trackers: connection.trackersTile?.countsDownloads == true
        case .transfers: connection.transfers?.hours != nil
        default: true
        }
    }

    /// A tile in the gallery: as the Home draws it at this size, or its name alone while it has nothing to show.
    @ViewBuilder private func galleryPreview(_ tile: HomeTile, size: TileSize) -> some View {
        if has(tile) {
            content(tile, size: size)
        } else if size == .small {
            SquareTile { galleryName(tile) }
        } else {
            Tile { galleryName(tile) }
        }
    }

    private func galleryName(_ tile: HomeTile) -> some View {
        Text(name(tile))
            .font(TileFont.label)
            .foregroundStyle(TileInk.muted)
    }

    /// The Upcoming tile shown as a calendar and the Trackers tile as ratios, chosen while a tile had
    /// one view at a time: each becomes that view's tile, once.
    private func keepShownAs() {
        guard connection.devicePreferences != nil else { return }
        let defaults = UserDefaults.standard
        let keys = [UpcomingShownAs.tileStorageKey, TrackersShownAs.tileStorageKey]
        let next = layout.keeping(upcomingShownAs: defaults.string(forKey: keys[0]), trackersShownAs: defaults.string(forKey: keys[1]))
        keys.forEach(defaults.removeObject(forKey:))
        if next != layout { save(next) }
    }

    @ViewBuilder private func content(_ tile: HomeTile, size: TileSize) -> some View {
        if waits(tile) {
            waitingTile(tile, small: size == .small)
        } else if let service = tile.service {
            serviceTile(tile, of: service)
        } else if let id = tile.seerrListId {
            seerrListTile(tile, of: id, size: size)
        } else if tile == .collections {
            collectionsTile(size: size)
        } else {
            kindContent(tile, size: size)
        }
    }

    /// Each kind's header, as its tile draws it.
    private static let headers: [HomeTile: (String, Color)] = [
        .upcoming: ("calendar", Palette.releases),
        .addedToLibrary: ("film.stack", Palette.library),
        .wanted: ("magnifyingglass", Palette.wantedText),
        .downloaded: ("arrow.down.to.line", Palette.downloads),
        .seerrLists: (SeerrListTile.symbol, ServiceLook.color("seerr")),
        .forYou: (ForYouTile.symbol, Palette.library),
        .collections: (CollectionsTile.symbol, ServiceLook.color("seerr")),
        .spotted: (ServiceLook.symbol("spotarr"), ServiceLook.color("spotarr")),
        .storage: ("internaldrive.fill", Palette.storage),
        .services: ("server.rack", Palette.ok),
        .transfers: ("arrow.up.arrow.down", Palette.transfers),
        .trackers: ("arrow.up.arrow.down", Palette.trackers),
        .machine: (MachineTile.symbol, Palette.machine),
    ]

    /// A tile's shape under its own header, while Quai Home is waited for.
    private func waitingTile(_ tile: HomeTile, small: Bool) -> WaitingTile {
        if let service = tile.service {
            return WaitingTile(title: shownBefore.givenName(of: tile) ?? ServiceLook.name(service), systemImage: ServiceLook.symbol(service), color: ServiceLook.color(service), small: small)
        }
        let header = Self.headers[tile.kind]
        // Its kind's title, as its header says once drawn ("Storage"), not its view's name ("Trend").
        let title = shownBefore.givenName(of: tile) ?? tile.title
        return WaitingTile(title: title, systemImage: header?.0 ?? "square", color: header?.1 ?? Palette.ok, small: small)
    }

    @ViewBuilder private func kindContent(_ tile: HomeTile, size: TileSize) -> some View {
        let small = size == .small
        switch tile {
        case .upcoming, .upcomingCalendar: upcomingTile(tile, small: small)
        case .addedToLibrary, .wanted, .downloaded: libraryTile(tile, size: size)
        case .storage, .storageTrend, .storageFills: storageTile(tile, small: small)
        case .services: servicesTile(small: small)
        case .transfers, .transfersSpeeds: transfersTile(tile, small: small)
        case .trackers, .trackersRatio: trackersTile(tile, small: small)
        case .machine: machineTile(small: small)
        case .forYou: forYouTile(size: size)
        case .spotted, .spottedLatest: spottedTile(tile, size: size)
        // A service tile, a Seerr list's and Collections are drawn by `content`.
        default: EmptyView()
        }
    }

    @ViewBuilder private func upcomingTile(_ tile: HomeTile, small: Bool) -> some View {
        if let upcoming {
            opening(tile) { UpcomingView() } label: {
                UpcomingTile(upcoming: upcoming, small: small, shownAs: tile == .upcomingCalendar ? .calendar : .list)
            }
        }
    }

    /// Added to library, Wanted or Downloaded: each opens its titles on a screen of their own, the Library tab left
    /// as the iPhone set it. Large, the two tiles of posters open them from their header, and a poster opens its title.
    @ViewBuilder private func libraryTile(_ tile: HomeTile, size: TileSize) -> some View {
        if let highlights {
            let rows = TilePosters.rows(size)
            switch (tile, size) {
            case (.wanted, _):
                WantedTileButtons(highlights: highlights, small: size == .small) { tileTitles = $0 }
            case (.downloaded, .small):
                Button { tileTitles = .downloaded } label: { DownloadedTile(highlights: highlights, small: true) }
                    .buttonStyle(TileButtonStyle())
                    .accessibilityIdentifier("downloaded-tile")
            case (.downloaded, _):
                DownloadedTile(highlights: highlights, small: false, rows: rows, openList: { tileTitles = .downloaded }, open: { titlePages.opened = $0 })
                    .accessibilityIdentifier("downloaded-tile")
            case (_, .small):
                Button { tileTitles = .addedToLibrary } label: { AddedToLibraryTile(highlights: highlights, small: true) }
                    .buttonStyle(TileButtonStyle())
            default:
                AddedToLibraryTile(highlights: highlights, small: false, rows: rows, openList: { tileTitles = .addedToLibrary }, open: { titlePages.opened = $0 })
            }
        }
    }

    /// The screen a large tile of posters opens from its header.
    @ViewBuilder private func list(of tile: HomeTile) -> some View {
        if let id = tile.seerrListId {
            SeerrListView(id: id, name: name(tile))
        } else if tile.kind == .spotted {
            SpottedView()
        } else if tile == .collections {
            CollectionsView()
        } else {
            ForYouView()
        }
    }

    /// A Seerr list's tile, only while one of its first titles is free to request. Small, it opens
    /// the list; large, its header does, and a poster opens its title.
    @ViewBuilder private func seerrListTile(_ tile: HomeTile, of id: String, size: TileSize) -> some View {
        if let list = connection.seerrList(id) {
            let free = SeerrListTile.free(of: list)
            Group {
                if size == .small {
                    opening(tile) { SeerrListView(id: id, name: list.name) } label: { SeerrListTile(name: list.name, titles: free, size: .small) }
                } else {
                    SeerrListTile(name: list.name, titles: free, size: size, openList: { openedList = tile }, open: { titlePages.open($0, in: connection) })
                }
            }
            .accessibilityIdentifier("seerr-list-tile-\(id)")
        }
    }

    /// The Storage tile in one of its views: now, its trend, what fills it. Large, while anything only
    /// seeds, Free up space's line under it opens it, the rest Storage.
    @ViewBuilder private func storageTile(_ tile: HomeTile, small: Bool) -> some View {
        if let disk = connection.library?.disk {
            if let seedingOnly = FreeUpSpaceLine.list(connection.seedingOnly, small: small) {
                SplitTile {
                    opening(tile, isPart: true) { StorageView() } label: { storageView(tile, of: disk, small: false, framed: false) }
                } line: {
                    FreeUpSpaceLine(list: seedingOnly, isLow: diskIsLow) { freesUpSpace = true }
                }
            } else {
                opening(tile) { StorageView() } label: { storageView(tile, of: disk, small: small, framed: true) }
            }
        }
    }

    private func storageView(_ tile: HomeTile, of disk: Components.Schemas.DiskSpace, small: Bool, framed: Bool) -> StorageTile {
        StorageTile(
            reading: DiskReading(disk),
            isLow: diskIsLow,
            small: small,
            framed: framed,
            trend: tile == .storageTrend ? StorageTrend(connection.storageWeek) : nil,
            fills: tile == .storageFills ? StorageFills(library: connection.library?.items, seedingOnly: connection.seedingOnly) : nil
        )
    }

    /// The disk's free space again, after Free up space.
    private func reloadDisk() {
        Task { await connection.loadLibrary() }
    }

    /// It opens the services' sites.
    @ViewBuilder private func servicesTile(small: Bool) -> some View {
        if let services = connection.services {
            opening(.services) { ServicesView() } label: { ServicesTile(overview: services, small: small) }
                .accessibilityIdentifier("services-tile")
        }
    }

    /// One service's tile: it opens the Services screen, as the Services tile does; a download client's,
    /// Transfers, once its Quai Home lists the torrents.
    @ViewBuilder private func serviceTile(_ tile: HomeTile, of service: String) -> some View {
        if let services = connection.services, let item = services.items.first(where: { $0.id == service }) {
            opening(tile) { MenuScreen.opened(byTileOf: item, listsTorrents: connection.listsTorrents).view } label: { ServiceTile(item: item, vpn: services.vpn) }
                .accessibilityIdentifier("service-tile-\(service)")
        }
    }

    private var transfersReading: TransfersReading? { connection.transfers.flatMap(TransfersReading.init) }

    @ViewBuilder private func machineTile(small: Bool) -> some View {
        if let machine = connection.machine, let reading = MachineReading(machine) {
            MachineTile(
                reading: reading, measures: reading.measures.chosen(without: notShown(on: .machine), by: \.rawValue),
                follows: connection.machineAnswered, small: small, day: MachineDay(machine.hours)
            )
            .accessibilityIdentifier("machine-tile")
        }
    }

    /// It opens Transfers; with a Quai Home from before the torrents' list, nothing: no button, so
    /// nothing gives under the finger.
    @ViewBuilder private func transfersTile(_ tile: HomeTile, small: Bool) -> some View {
        if let reading = transfersReading {
            let opens = connection.listsTorrents
            let shown = TransfersTile(
                reading: reading, follows: connection.transfersAnswered, small: small, opens: opens,
                counts: connection.transfers?.counts?.line(),
                // Shown as its speeds, it draws no day.
                day: tile == .transfersSpeeds ? nil : TransfersDay(connection.transfers?.hours),
                clients: connection.services?.downloadClients
            )
            Group {
                if opens {
                    opening(tile) { TransfersView() } label: { shown }
                } else {
                    shown
                }
            }
            .accessibilityIdentifier("transfers-tile")
        }
    }

    /// Down, the VPN comes before the tiles, wherever this iPhone put them: it opens the Alerts,
    /// where Restart the VPN is. Up, it is a line of the Services tile.
    private func vpnTile(_ vpn: Components.Schemas.VpnState) -> some View {
        NavigationLink { AlertsView() } label: { VpnTile(vpn: vpn) }
            .buttonStyle(TileButtonStyle())
            .accessibilityIdentifier("vpn-tile")
    }

    /// Only while Quai Home has ideas: the best of them. Small, it opens For you; large, its header
    /// does, and a poster opens its title.
    @ViewBuilder private func forYouTile(size: TileSize) -> some View {
        if let ideas = connection.suggestions?.items, !ideas.isEmpty {
            if size == .small {
                opening(.forYou) { ForYouView() } label: { ForYouTile(ideas: ideas, small: true) }
            } else {
                ForYouTile(ideas: ideas, rows: TilePosters.rows(size), openList: { openedList = .forYou }, open: { titlePages.open($0.title, in: connection) })
            }
        }
    }

    /// Only while a collection misses a movie. Small, it opens the list; large, its header does, and each collection opens.
    @ViewBuilder private func collectionsTile(size: TileSize) -> some View {
        if let collections = connection.collections?.items, !collections.isEmpty {
            Group {
                if size == .small {
                    opening(.collections) { CollectionsView() } label: { CollectionsTile(collections: collections, size: .small) }
                } else {
                    CollectionsTile(
                        collections: collections, size: size, openList: { openedList = .collections }, open: { openedCollection = $0.ref }
                    )
                }
            }
            .accessibilityIdentifier("collections-tile")
        }
    }

    /// The titles spotted last, or that nothing is yet: the only way into Spotted and its Link.
    /// Small, it opens Spotted; large, its header does, and a poster opens its title.
    @ViewBuilder private func spottedTile(_ tile: HomeTile, size: TileSize) -> some View {
        if let titles = connection.spotted?.items {
            let shownAs: SpottedShownAs = tile == .spottedLatest ? .latest : .posters
            let follows = connection.spotted?.isIdentifying == true
            Group {
                if size == .small {
                    opening(tile) { SpottedView() } label: { SpottedTile(titles: titles, small: true, shownAs: shownAs, follows: follows) }
                } else {
                    SpottedTile(
                        titles: titles, shownAs: shownAs, follows: follows, rows: TilePosters.rows(size),
                        openList: { openedList = tile }, open: { titlePages.open($0.title, in: connection) }
                    )
                }
            }
            .accessibilityIdentifier("spotted-tile")
        }
    }

    @ViewBuilder private func trackersTile(_ tile: HomeTile, small: Bool) -> some View {
        if let trackers = connection.trackersTile {
            let shownAs = trackersShownAs(tile)
            opening(tile) { TrackersView() } label: {
                TrackersTile(trackers: trackers.onTile(shownAs, without: notShown(on: tile)), small: small, shownAs: shownAs)
            }
            .accessibilityIdentifier("trackers-tile")
        }
    }

    /// Arranges the Home: saved in this iPhone's preferences at once, the Home following.
    private func edit(_ change: HomeEdit) {
        switch change {
        case .start: editing = true
        case .done: editing = false
        case .reset: save(.standard)
        case .gallery: showsGallery = true
        case let .add(tile, size): save(layout.adding(tile, size: size, toBoard: boardOnScreen ?? 0))
        case .size, .hide, .showAs, .toggle, .move: save(layout.edited(change))
        case let .moveToBoard(tile, board):
            followed = tile
            save(layout.moving(tile, toBoard: board))
        }
    }

    private func save(_ next: HomeLayout) {
        saving.run(felt: false) {
            var preferences: Components.Schemas.DevicePreferences = if let known = connection.devicePreferences {
                known
            } else {
                try await connection.preferences()
            }
            // The first Seerr list where their place is held is the app's doing, not this iPhone's choice.
            let kept = next.holdingPlace(ofFirstSeerrList: connection.firstSeerrList)
            preferences.homeTiles = kept == .standard ? nil : kept.preferences
            try await connection.save(preferences)
        }
    }

    /// A tile that opens its screen: it grows into it, and the screen goes back into the tile.
    private func opening(
        _ tile: HomeTile,
        isPart: Bool = false,
        @ViewBuilder screen: @escaping () -> some View,
        @ViewBuilder label: () -> some View
    ) -> some View {
        NavigationLink {
            screen().zooms(from: tile, in: zoom)
        } label: {
            label()
        }
        .buttonStyle(TileButtonStyle(isPart: isPart))
    }
}

private extension View {
    /// One board of the Home: as wide as the screen, within its gutters, and as tall as the board
    /// on screen, so the Home scrolls no further down than that one goes.
    func boardPage(height: CGFloat?) -> some View {
        padding(.horizontal, Metrics.gutter)
            // The scroll cuts what leaves it: room for the corner buttons, which reach past the tiles.
            .padding(.vertical, Metrics.boardMargin)
            .containerRelativeFrame(.horizontal)
            .frame(height: height.map { $0 + 2 * Metrics.boardMargin }, alignment: .top)
    }
}

/// The Home while its first reads are on their way: the shapes of the usual tiles, then the disk.
private struct HomeSkeleton: View {
    let showsStorage: Bool

    var body: some View {
        TileColumns {
            SkeletonTile(rows: 3)
            SkeletonTile(rows: 2)
            SkeletonTile(rows: 2, showsValue: false)
            if showsStorage {
                SkeletonStorageTile()
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Loading")
        .accessibilityIdentifier("homeLoading")
    }
}

/// "Paused", or the time left, counting down on its own.
struct PlaybackClock: View {
    let content: Components.Schemas.ActivityContent

    var body: some View {
        Group {
            if content.paused == true {
                Text("Paused")
            } else if let endsAt = content.endsAt, endsAt > Date.now.timeIntervalSince1970 {
                Text(timerInterval: Date.now...Date(timeIntervalSince1970: endsAt), countsDown: true)
                    .monospacedDigit()
            }
        }
        .font(QuaiFont.eyebrow)
        .foregroundStyle(Palette.playback)
    }
}

/// Where the boards are on the screen, read only once a swipe ends. It changes at each frame of a scroll: in a
/// state of its own, not observed, so the Home isn't drawn again each time.
@MainActor
private final class BoardsPlace {
    var frame = CGRect.zero
}
