import SwiftUI

typealias RunningActivity = Components.Schemas.RunningActivity

/// What's going on today, from the running activities, grouped the way the Home tiles show them.
struct Today {
    var downloading: [RunningActivity] = []
    /// Titles on their way: searched for, or importing.
    var requested: [RunningActivity] = []
    /// Titles that reached their last step: ready to watch.
    var ready: [RunningActivity] = []
    var playing: [RunningActivity] = []

    var isEmpty: Bool {
        downloading.isEmpty && requested.isEmpty && ready.isEmpty && playing.isEmpty
    }

    /// `subjects`: what each flow follows, by flow id; a flow left out is read as media.
    init(_ activities: [RunningActivity], subjects: [String: Components.Schemas.FlowSubject]) {
        for activity in activities {
            let done = activity.content.tone == .done
            switch subjects[activity.attributes.flowId] ?? .media {
            case .playback:
                if !done { playing.append(activity) }
            case .request, .day:
                // Requests and Upcoming have their own tiles, read when the screen opens.
                break
            case .media:
                if done {
                    ready.append(activity)
                } else if activity.content.progress != nil {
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

/// Whether the Home follows its Transfers tile (GLOSSARY: Follow): only while that tile can be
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
}

/// The Home tab: what needs you (to fix, requests, alerts) as counts under the title, the VPN while
/// it is down, then the tiles that are always there (Upcoming, the library's highlights, the disk,
/// the services, the trackers).
/// What plays and what's on its way (searched, downloading, importing) is in the live bar, over the tabs.
struct HomeView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @Binding var tab: AppTab
    @Binding var libraryFilter: LibraryFilter
    @AppStorage(LibrarySort.storageKey) private var librarySort = LibrarySort.standard
    @AppStorage(UpcomingShownAs.tileStorageKey) private var upcomingTileShownAs = UpcomingShownAs.list
    @AppStorage(TrackersShownAs.tileStorageKey) private var trackersTileShownAs = TrackersShownAs.downloads
    @State private var taps = NotificationTaps.shared
    /// The Home is being arranged: its tiles wobble, move, resize and hide (GLOSSARY: Home tiles).
    @State private var editing: Bool
    /// Why the last change to the Home wasn't saved.
    @State private var editStatus: String?
    /// Free up space, opened from the large Storage tile's line.
    @State private var freesUpSpace = false
    /// The Home itself is on screen: not while a screen it opened covers it.
    @State private var isShown = false
    /// Ties each tile to the screen it opens (`opening`).
    @Namespace private var zoom

    init(tab: Binding<AppTab>, libraryFilter: Binding<LibraryFilter>, editing: Bool = false) {
        _tab = tab
        _libraryFilter = libraryFilter
        _editing = State(initialValue: editing)
    }

    private var layout: HomeLayout { connection.homeLayout }

    private var follow: HomeFollow {
        HomeFollow(tab: tab, active: scenePhase == .active, shown: isShown, hidden: layout.hidden.contains(.transfers))
    }

    private var highlights: LibraryHighlights? { connection.library.map { LibraryHighlights($0.items) } }
    private var today: Today { Today(connection.activities, subjects: connection.flowSubjects) }
    private var alerts: [Components.Schemas.ActiveAlert] { connection.alerts?.items ?? [] }
    private var fixes: [Fix] { connection.fixes?.items ?? [] }
    private var requests: [Components.Schemas.MediaRequest] { connection.requests?.items ?? [] }
    private var upcoming: Components.Schemas.Upcoming? { connection.upcoming }
    private var diskIsLow: Bool { alerts.contains { $0.kind == .diskLow } }

    /// The first reads haven't answered yet: the Home shows the tiles' shapes instead of tiles
    /// popping in one by one.
    private var isLoading: Bool {
        connection.awaits(connection.fixes, failure: connection.fixesError)
            || connection.awaits(connection.requests, failure: connection.requestsError)
            || connection.awaits(connection.upcoming, failure: connection.upcomingError)
    }

    var body: some View {
        NavigationStack {
            Screen {
                TabHeader(eyebrow: Date.now.eyebrow, title: Date.now.partOfDay)
            } content: {
                VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                    if isLoading {
                        HomeSkeleton(showsStorage: connection.library == nil)
                            .transition(.opacity)
                    } else {
                        let counts = HomeCount.of(fixes: fixes.count, requests: requests.count, alerts: alerts.count)
                        if editing {
                            HomeEditBar(isStandard: layout == .standard, status: editStatus, edit: edit)
                                .transition(.opacity)
                        } else if !counts.isEmpty {
                            HomeCountsRow(counts: counts)
                                .transition(.opacity)
                        }
                        if !editing, let vpn = connection.services?.vpn, !vpn.up {
                            vpnTile(vpn)
                                .transition(.opacity)
                        }
                        tiles
                            .transition(.opacity)
                        if editing, !layout.hiddenTiles.isEmpty {
                            HiddenTilesBar(tiles: layout.hiddenTiles, edit: edit)
                                .transition(.opacity)
                        }
                    }
                }
                .animation(.smooth(duration: 0.35), value: isLoading)
                .animation(.smooth(duration: 0.3), value: layout)
                .animation(.smooth(duration: 0.25), value: editing)
                .animation(.smooth(duration: 0.35), value: connection.library == nil)
                .animation(.smooth(duration: 0.35), value: connection.services?.vpn?.up)
            }
            .onAppear { isShown = true }
            .onDisappear { isShown = false }
            // A fix notified, tapped: its list.
            .navigationDestination(isPresented: $taps.opensFixes) { FixesView() }
            // The tiles are read each time the tab opens (`RootView`), not polled, but Transfers, which
            // is followed: Quai Home works the To fix list out every 2 minutes; a pull has it worked out again.
            .refreshable {
                async let activities: Void = connection.refresh()
                async let alerts: Void = connection.loadAlerts()
                async let tiles: Void = connection.reload(.home, now: true)
                _ = await (activities, alerts, tiles)
            }
            .task {
                // The activities are read app-wide, for the live bar; the alerts while the Home is open.
                while !Task.isCancelled {
                    await connection.loadAlerts()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
            // The Transfers tile is followed: read again every few seconds, only while it can be seen.
            .task(id: follow) {
                guard follow.follows else { return }
                while !Task.isCancelled {
                    await connection.loadTransfers()
                    try? await Task.sleep(for: HomeFollow.period)
                }
            }
        }
    }

    /// The tiles once the first reads have answered, as this iPhone arranged them: each one only
    /// when it has something to show and isn't hidden; two small ones in a row side by side, and the
    /// rows in two columns on a wide screen.
    private var tiles: some View {
        TileColumns {
            ForEach(layout.rows(showing: has), id: \.self) { row in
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
        switch tile {
        // Only undated cleanups (by ratio) would leave the tile empty: Upcoming still lists them.
        case .upcoming: upcoming?.items.contains { $0.at != nil } == true
        case .recentlyAdded, .wanted: highlights.map { !$0.isEmpty } ?? false
        case .storage: connection.library?.disk != nil
        // Always there once read: the one tile that says all is well.
        case .services: !(connection.services?.items.isEmpty ?? true)
        // A home without a download client has none.
        case .transfers: transfersReading != nil
        case .trackers: !(connection.trackersTile?.rows.isEmpty ?? true)
        case .forYou: !(connection.suggestions?.items.isEmpty ?? true)
        }
    }

    private func cell(_ tile: HomeTile) -> some View {
        let small = layout.isSmall(tile)
        return HomeTileCell(tile: tile, small: small, editing: editing, edit: edit, showAs: showAs(tile)) {
            content(tile, small: small)
                .matchedTransitionSource(id: tile, in: zoom) {
                    $0.clipShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
                }
        }
    }

    /// Upcoming and Trackers have two views to choose from; Trackers only once its downloads are counted.
    private func showAs(_ tile: HomeTile) -> TileShowAs? {
        switch tile {
        case .upcoming: TileShowAs($upcomingTileShownAs, label: \.label, systemImage: \.systemImage)
        case .trackers where connection.trackersTile?.countsDownloads == true:
            TileShowAs($trackersTileShownAs, label: \.label, systemImage: \.systemImage)
        default: nil
        }
    }

    @ViewBuilder private func content(_ tile: HomeTile, small: Bool) -> some View {
        switch tile {
        case .upcoming: upcomingTile(small: small)
        case .recentlyAdded: libraryTile(.recentlyAdded, small: small)
        case .wanted: libraryTile(.wanted, small: small)
        case .storage: storageTile(small: small)
        case .services: servicesTile(small: small)
        case .transfers: transfersTile(small: small)
        case .trackers: trackersTile(small: small)
        case .forYou: forYouTile(small: small)
        }
    }

    @ViewBuilder private func upcomingTile(small: Bool) -> some View {
        if let upcoming {
            opening(.upcoming) { UpcomingView() } label: { UpcomingTile(upcoming: upcoming, small: small, shownAs: upcomingTileShownAs) }
        }
    }

    /// Recently added or Wanted: each opens the Library on its filter.
    @ViewBuilder private func libraryTile(_ tile: HomeTile, small: Bool) -> some View {
        if let highlights {
            if tile == .wanted {
                WantedTileButtons(highlights: highlights, small: small) { showLibrary($0) }
            } else {
                Button { showLibrary(.all, sortedBy: .recent) } label: { RecentlyAddedTile(highlights: highlights, small: small) }
                    .buttonStyle(TileButtonStyle())
            }
        }
    }

    /// Large, while anything only seeds: Free up space's line under the bar opens it, the rest Storage.
    @ViewBuilder private func storageTile(small: Bool) -> some View {
        if let disk = connection.library?.disk {
            let reading = DiskReading(disk)
            Group {
                if !small, let seedingOnly = connection.seedingOnly, !seedingOnly.items.isEmpty {
                    SplitTile {
                        opening(.storage, isPart: true) { storageScreen } label: { StorageTile(reading: reading, isLow: diskIsLow, framed: false) }
                    } line: {
                        FreeUpSpaceLine(list: seedingOnly, isLow: diskIsLow) { freesUpSpace = true }
                    }
                } else {
                    opening(.storage) { storageScreen } label: { StorageTile(reading: reading, isLow: diskIsLow, small: small) }
                }
            }
            // On the tile, not its line: once all is removed the line goes, the sheet saying what came back stays.
            // Closed, the disk's free space read again.
            .sheet(isPresented: $freesUpSpace, onDismiss: reloadDisk) {
                FreeUpSpaceSheet()
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
        }
    }

    /// Closed, the tile's free space is read again.
    private var storageScreen: some View { StorageView().onDisappear(perform: reloadDisk) }

    /// The disk's free space again, after Storage or Free up space.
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

    private var transfersReading: TransfersReading? { connection.transfers.flatMap(TransfersReading.init) }

    /// It opens nothing: no button, so nothing gives under the finger.
    @ViewBuilder private func transfersTile(small: Bool) -> some View {
        if let reading = transfersReading {
            TransfersTile(reading: reading, follows: connection.transfersAnswered, small: small)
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

    /// Only while Quai Home has ideas: the best of them. It opens For you.
    @ViewBuilder private func forYouTile(small: Bool) -> some View {
        if let ideas = connection.suggestions?.items, !ideas.isEmpty {
            opening(.forYou) { ForYouView() } label: { ForYouTile(ideas: ideas, small: small) }
        }
    }

    @ViewBuilder private func trackersTile(small: Bool) -> some View {
        if let trackers = connection.trackersTile {
            opening(.trackers) { TrackersView() } label: { TrackersTile(trackers: trackers, small: small, shownAs: trackersTileShownAs) }
                .accessibilityIdentifier("trackers-tile")
        }
    }

    /// Arranges the Home: saved in this iPhone's preferences at once, the Home following.
    private func edit(_ change: HomeEdit) {
        switch change {
        case .start: editing = true
        case .done: editing = false
        case .reset: save(.standard)
        case let .resize(tile): save(layout.resizing(tile))
        case let .hide(tile): save(layout.hiding(tile))
        case let .show(tile): save(layout.showing(tile))
        case let .move(tile, target): save(layout.moving(tile, to: target))
        }
    }

    private func save(_ next: HomeLayout) {
        Task {
            do {
                var preferences: Components.Schemas.DevicePreferences = if let known = connection.devicePreferences {
                    known
                } else {
                    try await connection.preferences()
                }
                preferences.homeTiles = next == .standard ? nil : next.preferences
                try await connection.save(preferences)
                editStatus = nil
            } catch {
                editStatus = error.message(replacing: editStatus)
            }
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

    /// The Library tab on one of its filters, and in an order when a tile says one.
    private func showLibrary(_ filter: LibraryFilter, sortedBy sort: LibrarySort? = nil) {
        libraryFilter = filter
        if let sort { librarySort = sort }
        tab = .library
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
