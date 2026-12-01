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
                        if !counts.isEmpty {
                            HomeCountsRow(counts: counts)
                                .transition(.opacity)
                        }
                        tiles
                            .transition(.opacity)
                    }
                }
                .animation(.smooth(duration: 0.35), value: isLoading)
                .animation(.smooth(duration: 0.35), value: connection.library == nil)
            }
            // A fix notified, tapped: its list.
            .navigationDestination(isPresented: $taps.opensFixes) { FixesView() }
            // The tiles are read each time the tab opens (`RootView`), not polled: the To fix list
            // asks Radarr, Sonarr, Reclaimerr and Cleanuparr.
            .refreshable {
                async let activities: Void = connection.refresh()
                async let alerts: Void = connection.loadAlerts()
                async let tiles: Void = connection.reload(.home)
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

    /// The tiles once the first reads have answered, in this iPhone's order (Settings → Home tiles):
    /// each one only when it has something to show and isn't hidden.
    private var tiles: some View {
        ForEach(connection.homeLayout.rows) { row in
            let shown = connection.homeLayout.shown(row)
            if row == .highlights {
                highlightsRow(shown)
            } else if let tile = shown.first {
                self.tile(tile)
            }
        }
    }

    @ViewBuilder private func tile(_ tile: HomeTile) -> some View {
        switch tile {
        case .upcoming: upcomingTile
        case .storage: storageTile
        case .services: servicesTile
        case .trackers: trackersTile
        case .recentlyAdded, .wanted: highlightsRow([tile])
        }
    }

    @ViewBuilder private var upcomingTile: some View {
        // Only undated cleanups (by ratio) would leave the tile empty: Upcoming still lists them.
        if let upcoming, upcoming.items.contains(where: { $0.at != nil }) {
            NavigationLink { UpcomingView() } label: { UpcomingTile(upcoming: upcoming) }
                .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var storageTile: some View {
        if let disk = connection.library?.disk {
            NavigationLink { StorageView() } label: { StorageTile(reading: DiskReading(disk), isLow: diskIsLow) }
                .buttonStyle(.plain)
        }
    }

    /// Always there once read (ADR 4): the one tile that says all is well. It opens the services' sites (ADR 5).
    @ViewBuilder private var servicesTile: some View {
        if let services = connection.services, !services.items.isEmpty {
            NavigationLink { ServicesView() } label: { ServicesTile(overview: services) }
                .buttonStyle(.plain)
                .accessibilityIdentifier("services-tile")
        }
    }

    /// Only with a tracker followed: each one's ratio. It opens their ratios over time.
    @ViewBuilder private var trackersTile: some View {
        if let trackers = connection.trackersTile, !trackers.isEmpty {
            NavigationLink { TrackersView() } label: { TrackersTile(trackers: trackers) }
                .buttonStyle(.plain)
                .accessibilityIdentifier("trackers-tile")
        }
    }

    /// Recently added and Wanted, square, side by side; one of them alone keeps its half, on the left.
    @ViewBuilder private func highlightsRow(_ shown: [HomeTile]) -> some View {
        if let highlights, !highlights.isEmpty, !shown.isEmpty {
            TileRow {
                if shown.contains(.recentlyAdded) {
                    openLibrary(.recent) { RecentlyAddedTile(highlights: highlights) }
                }
                if shown.contains(.wanted) {
                    openLibrary(.wanted) { WantedTile(count: highlights.wanted) }
                }
                if shown.count == 1 { Color.clear.frame(maxWidth: .infinity) }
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
    /// The latest titles added to Radarr or Sonarr, newest first, at most 3.
    let latest: [LibraryItem]
    /// Added in the last 7 days.
    let addedThisWeek: Int
    /// Monitored, out, and still without their file (the Library's Wanted chip).
    let wanted: Int

    var isEmpty: Bool { latest.isEmpty }

    init(_ items: [LibraryItem], now: Date = .now) {
        let added = items.filter { $0.addedAt != nil }.sorted { ($0.addedAt ?? 0) > ($1.addedAt ?? 0) }
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600).timeIntervalSince1970
        latest = Array(added.prefix(3))
        addedThisWeek = added.filter { ($0.addedAt ?? 0) >= weekAgo }.count
        wanted = items.filter { $0.status == .wanted }.count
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

/// A square: the three latest posters fanned out, the newest title and how many came this week.
private struct RecentlyAddedTile: View {
    let highlights: LibraryHighlights

    var body: some View {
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
                    .shadow(color: .black.opacity(0.45), radius: 6, y: 3)
                    .rotationEffect(.degrees(layer.angle))
                    .offset(x: layer.offset, y: layer.angle == 0 ? 0 : 4)
            }
        }
        .frame(height: 76)
    }
}

/// A square: how many titles Radarr and Sonarr are still looking for, in large.
private struct WantedTile: View {
    let count: Int

    private var color: Color { count == 0 ? Palette.ok : Palette.wantedText }

    var body: some View {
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
