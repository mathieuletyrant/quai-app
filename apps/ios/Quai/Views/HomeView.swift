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

/// The Home tab: what needs you (to fix, requests, alerts) as counts under the title, then the
/// tiles that are always there (Upcoming, the library's highlights, the disk, the services, the trackers).
/// What plays and what's on its way (searched, downloading, importing) is in the live bar, over the tabs.
struct HomeView: View {
    @Environment(Connection.self) private var connection
    @Binding var tab: AppTab
    @Binding var libraryFilter: LibraryFilter
    @State private var taps = NotificationTaps.shared
    /// The Home is being arranged: its tiles wobble, move, resize and hide (GLOSSARY: Home tiles).
    @State private var editing: Bool
    /// Why the last change to the Home wasn't saved.
    @State private var editStatus: String?
    /// Free up space, opened from the large Storage tile's line.
    @State private var freesUpSpace = false

    init(tab: Binding<AppTab>, libraryFilter: Binding<LibraryFilter>, editing: Bool = false) {
        _tab = tab
        _libraryFilter = libraryFilter
        _editing = State(initialValue: editing)
    }

    private var layout: HomeLayout { connection.homeLayout }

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
            }
            // A fix notified, tapped: its list.
            .navigationDestination(isPresented: $taps.opensFixes) { FixesView() }
            // The tiles are read each time the tab opens (`RootView`), not polled: Quai Home works the
            // To fix list out every 2 minutes; a pull has it worked out again.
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
        }
    }

    /// The tiles once the first reads have answered, as this iPhone arranged them: each one only
    /// when it has something to show and isn't hidden; two small ones in a row side by side.
    private var tiles: some View {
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

    /// Whether a tile has something to show now: a tile without stays out wherever it is placed.
    private func has(_ tile: HomeTile) -> Bool {
        switch tile {
        // Only undated cleanups (by ratio) would leave the tile empty: Upcoming still lists them.
        case .upcoming: upcoming?.items.contains { $0.at != nil } == true
        case .recentlyAdded, .wanted: highlights.map { !$0.isEmpty } ?? false
        case .storage: connection.library?.disk != nil
        // Always there once read: the one tile that says all is well.
        case .services: !(connection.services?.items.isEmpty ?? true)
        case .trackers: !(connection.trackersTile?.isEmpty ?? true)
        }
    }

    private func cell(_ tile: HomeTile) -> some View {
        let small = layout.isSmall(tile)
        return HomeTileCell(tile: tile, small: small, editing: editing, edit: edit) { content(tile, small: small) }
    }

    @ViewBuilder private func content(_ tile: HomeTile, small: Bool) -> some View {
        switch tile {
        case .upcoming: upcomingTile(small: small)
        case .recentlyAdded: libraryTile(.recentlyAdded, small: small)
        case .wanted: libraryTile(.wanted, small: small)
        case .storage: storageTile(small: small)
        case .services: servicesTile(small: small)
        case .trackers: trackersTile(small: small)
        }
    }

    @ViewBuilder private func upcomingTile(small: Bool) -> some View {
        if let upcoming {
            NavigationLink { UpcomingView() } label: { UpcomingTile(upcoming: upcoming, small: small) }
                .buttonStyle(.plain)
        }
    }

    /// Recently added or Wanted: each opens the Library on its filter.
    @ViewBuilder private func libraryTile(_ tile: HomeTile, small: Bool) -> some View {
        if let highlights {
            if tile == .wanted {
                openLibrary(.wanted) { WantedTile(highlights: highlights, small: small) }
            } else {
                openLibrary(.recent) { RecentlyAddedTile(highlights: highlights, small: small) }
            }
        }
    }

    /// Large, while anything only seeds: Free up space's line under the bar opens it, the rest Storage.
    @ViewBuilder private func storageTile(small: Bool) -> some View {
        if let disk = connection.library?.disk {
            let reading = DiskReading(disk)
            Group {
                if !small, let seedingOnly = connection.seedingOnly, !seedingOnly.items.isEmpty {
                    VStack(spacing: 0) {
                        NavigationLink { StorageView() } label: { StorageTile(reading: reading, isLow: diskIsLow, framed: false) }
                            .buttonStyle(.plain)
                        Rectangle().fill(Palette.separator).frame(height: 1)
                        FreeUpSpaceLine(list: seedingOnly, isLow: diskIsLow) { freesUpSpace = true }
                    }
                    .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
                } else {
                    NavigationLink { StorageView() } label: { StorageTile(reading: reading, isLow: diskIsLow, small: small) }
                        .buttonStyle(.plain)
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

    /// The disk's free space again, after Free up space.
    private func reloadDisk() {
        Task { await connection.loadLibrary() }
    }

    /// It opens the services' sites.
    @ViewBuilder private func servicesTile(small: Bool) -> some View {
        if let services = connection.services {
            NavigationLink { ServicesView() } label: { ServicesTile(overview: services, small: small) }
                .buttonStyle(.plain)
                .accessibilityIdentifier("services-tile")
        }
    }

    /// Only with a tracker followed: each one's ratio. It opens their ratios over time.
    @ViewBuilder private func trackersTile(small: Bool) -> some View {
        if let trackers = connection.trackersTile {
            NavigationLink { TrackersView() } label: { TrackersTile(trackers: trackers, small: small) }
                .buttonStyle(.plain)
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

    /// A tile that opens the Library tab on one of its filters.
    private func openLibrary(_ filter: LibraryFilter, @ViewBuilder _ content: () -> some View) -> some View {
        let tile = content()
        return Button {
            libraryFilter = filter
            tab = .library
        } label: { tile }
            .buttonStyle(.plain)
    }
}

/// The Home while its first reads are on their way: the shapes of the usual tiles, then the disk.
private struct HomeSkeleton: View {
    let showsStorage: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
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

/// What the Home's Library tiles say: the latest titles added, how many this week, how many wanted.
struct LibraryHighlights {
    /// The latest titles added to Radarr or Sonarr, newest first, at most 4.
    let latest: [LibraryItem]
    /// Added in the last 7 days.
    let addedThisWeek: Int
    /// Monitored, out, and still without their file (the Library's Wanted chip).
    let wanted: Int
    /// The first of them, for the large Wanted tile: at most 3.
    let wantedItems: [LibraryItem]

    var isEmpty: Bool { latest.isEmpty }

    init(_ items: [LibraryItem], now: Date = .now) {
        let added = items.filter { $0.addedAt != nil }.sorted { ($0.addedAt ?? 0) > ($1.addedAt ?? 0) }
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600).timeIntervalSince1970
        latest = Array(added.prefix(4))
        addedThisWeek = added.filter { ($0.addedAt ?? 0) >= weekAgo }.count
        let missing = items.filter { $0.status == .wanted }
        wanted = missing.count
        wantedItems = Array(missing.prefix(3))
    }

    /// "4 this week", or the latest title's caption when none came this week.
    var recentCaption: String {
        if addedThisWeek > 0 { return "\(addedThisWeek) this week" }
        return latest.first?.caption ?? ""
    }

    /// "titles missing", "title missing", "Nothing missing".
    static func wantedCaption(_ wanted: Int) -> String {
        switch wanted {
        case 0: "Nothing missing"
        case 1: "title missing"
        default: "titles missing"
        }
    }
}

/// Small, a square: the three latest posters fanned out, the newest title and how many came this
/// week. Large: the four latest side by side, each with its title.
private struct RecentlyAddedTile: View {
    let highlights: LibraryHighlights
    var small = true

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            HStack {
                TileLabel(title: "Recently added", systemImage: "sparkles", color: Palette.library)
                Text("· \(highlights.recentCaption)")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
            HStack(alignment: .top, spacing: 10) {
                ForEach(highlights.latest) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        Poster(url: PosterSize.small.url(item.posterUrl), title: item.title, cornerRadius: 8)
                        Text(item.title)
                            .font(QuaiFont.caption.weight(.semibold))
                            .foregroundStyle(Palette.primaryText)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                // Four columns, however many titles: a poster keeps its size.
                ForEach(highlights.latest.count..<4, id: \.self) { _ in
                    Color.clear.frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the Library")
    }

    private var smallBody: some View {
        SquareTile {
            TileLabel(title: "Recently added", systemImage: "sparkles", color: Palette.library)
            Spacer(minLength: 8)
            PosterFan(items: highlights.latest)
                .frame(maxWidth: .infinity)
            Spacer(minLength: 8)
            Text(highlights.latest.first?.title ?? "")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(highlights.recentCaption)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
                .lineLimit(1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the Library")
    }
}

/// Up to three posters, the newest in front, the others tilted behind it.
private struct PosterFan: View {
    let items: [LibraryItem]

    private struct Layer: Identifiable {
        let item: LibraryItem
        let angle: Double
        let offset: CGFloat
        var id: String { item.id }
    }

    /// Back to front: the oldest first, so the newest is drawn last.
    private var layers: [Layer] {
        let placements: [(angle: Double, offset: CGFloat)] = [(0, 0), (8, 22), (-8, -22)]
        return zip(items, placements).map { Layer(item: $0.0, angle: $0.1.angle, offset: $0.1.offset) }.reversed()
    }

    var body: some View {
        ZStack {
            ForEach(layers) { layer in
                // Only the front poster falls back to its title: behind, it would peek out cut.
                Poster(url: PosterSize.small.url(layer.item.posterUrl), title: layer.angle == 0 ? layer.item.title : "", cornerRadius: 8)
                    .frame(width: 48)
                    .shadow(color: Palette.shadow.opacity(0.45), radius: 6, y: 3)
                    .rotationEffect(.degrees(layer.angle))
                    .offset(x: layer.offset, y: layer.angle == 0 ? 0 : 4)
            }
        }
        .frame(height: 76)
    }
}

/// Small, a square: how many titles Radarr and Sonarr are still looking for, in large. Large: how
/// many, then the first of them.
private struct WantedTile: View {
    let highlights: LibraryHighlights
    var small = true

    private var count: Int { highlights.wanted }
    private var color: Color { count == 0 ? Palette.ok : Palette.wantedText }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            HStack(spacing: 6) {
                TileLabel(title: "Wanted", systemImage: "magnifyingglass", color: color)
                Text(count == 0 ? "· Nothing missing" : "· \(count) missing")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
            if highlights.wantedItems.isEmpty {
                Label("Everything wanted is in the library", systemImage: "checkmark.circle.fill")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.ok)
            }
            ForEach(highlights.wantedItems) { item in
                HStack(spacing: 12) {
                    PosterThumbnail(url: PosterSize.small.url(item.posterUrl), width: 32, cornerRadius: 6) {
                        SymbolSquare(systemImage: "film", color: Palette.secondaryText, size: 32)
                    }
                    .frame(width: 32, height: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title)
                            .font(QuaiFont.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.primaryText)
                            .lineLimit(1)
                        Text(item.caption)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                            .lineLimit(1)
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
    }

    private var smallBody: some View {
        SquareTile {
            TileLabel(title: "Wanted", systemImage: "magnifyingglass", color: color)
            Spacer(minLength: 8)
            if count == 0 {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 44, weight: .semibold))
                    .foregroundStyle(color)
            } else {
                Text("\(count)")
                    .font(.system(size: 52, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .tracking(-1)
                    .foregroundStyle(color)
            }
            Text(LibraryHighlights.wantedCaption(count))
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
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
