import SwiftUI

/// What the floating bar follows: playback first, then titles on their way (downloads, the
/// furthest along first, then searching or importing).
struct LiveNow {
    let items: [LiveItem]

    init(_ playbacks: [RunningPlayback], _ today: Today) {
        items = playbacks.map(LiveItem.playing) + (today.downloading + today.requested).map(LiveItem.media)
    }

    var isEmpty: Bool { items.isEmpty }

    /// Whether the bar floats over a tab: not over Activity, whose page opens on the same activities.
    func showsBar(over tab: AppTab) -> Bool { !isEmpty && tab != .activity }

    var playing: [RunningPlayback] { items.compactMap(\.playing) }
    var media: [RunningActivity] { items.compactMap(\.media) }
}

extension Connection {
    var live: LiveNow { LiveNow(playbacks, Today(activities, subjects: flowSubjects)) }
}

extension RunningActivity {
    /// Whether Remove (GLOSSARY) is offered on it: a title on its way. Its flow must be known to follow
    /// media: one not read yet is shown as media, and may be a playback, which Quai Home refuses to remove.
    func isRemovable(subjects: [String: Components.Schemas.FlowSubject]) -> Bool {
        subjects[attributes.flowId] == .media && content.tone != .done
    }

    /// Whether it follows a playback, as it says or as its flow does: the app shows what plays by itself
    /// (`RunningPlayback`), whatever the flows follow.
    func isPlayback(subjects: [String: Components.Schemas.FlowSubject]) -> Bool {
        playback != nil || subjects[attributes.flowId] == .playback
    }
}

extension View {
    func removesActivity(_ activity: RunningActivity, from connection: Connection) -> some View {
        contextMenu {
            Button("Remove", systemImage: "minus.circle", role: .destructive) {
                Task { await connection.removeActivity(activity) }
            }
        }
    }
}

extension RunningActivity {
    /// The library's title a media activity follows, read off its key (`<flow>|<subject>`): a
    /// movie by its TMDB id (`movie:tmdb:1`), a series by its TVDB id (`series:tvdb:1`, one activity
    /// per torrent: `series:tvdb:1:dl:<hash>`). Nil for any other subject, or a title not in it.
    func title(in library: Components.Schemas.Library?) -> LibraryItem? {
        guard let subject = attributes.key.split(separator: "|", maxSplits: 1).dropFirst().first else { return nil }
        let parts = subject.split(separator: ":")
        guard parts.count >= 3, let id = Int(parts[2]) else { return nil }
        switch (String(parts[0]), String(parts[1])) {
        case ("movie", "tmdb"): return library?.items.first { $0.kind == .movie && $0.tmdbId == id }
        case ("series", "tvdb"): return library?.items.first { $0.kind == .series && $0.tvdbId == id }
        default: return nil
        }
    }
}

/// One thing going on right now, as the bar shows it.
enum LiveItem: Identifiable {
    case playing(RunningPlayback)
    /// A title on its way: searched for, downloading or importing.
    case media(RunningActivity)

    var id: String {
        switch self {
        case let .playing(playback): playback.key
        case let .media(activity): activity.attributes.key
        }
    }

    var title: String {
        switch self {
        case let .playing(playback): playback.title
        case let .media(activity): activity.attributes.title
        }
    }

    var icon: String {
        switch self {
        case .playing: "play.fill"
        case let .media(activity): activity.attributes.icon
        }
    }

    var playing: RunningPlayback? {
        guard case let .playing(playback) = self else { return nil }
        return playback
    }

    var media: RunningActivity? {
        guard case let .media(activity) = self else { return nil }
        return activity
    }

    /// The line under the title: "TV Salon · marc", with "Paused" when no Play/Pause button says it, "12.4 MB/s · ≈ 4 min".
    var subtitle: String {
        switch self {
        case let .playing(playback):
            let paused = playback.paused && !playback.buttons.contains(.playPause)
            return paused ? "\(String(localized: "Paused")) · \(playback.playerAndViewer)" : playback.playerAndViewer
        case let .media(activity):
            let content = activity.content
            if content.tone == .stalled, let detail = content.detail { return detail }
            var parts: [String] = []
            if let speed = content.bytesPerSecond, speed > 0 { parts.append(Format.speed(speed)) }
            if let remaining = content.remainingSeconds { parts.append(Format.remaining(remaining)) }
            if content.tone == .stalled { parts.append(String(localized: "stalled")) }
            return parts.isEmpty ? activity.stepLabel : parts.joined(separator: " · ")
        }
    }

    var color: Color {
        switch self {
        case .playing: Palette.playback
        case let .media(activity): activity.content.tone == .stalled ? Palette.stalled : Palette.downloads
        }
    }
}

/// The bar above the tab bar while something plays or downloads, like Music's mini player:
/// one item at a time, swiped through, a tap opens them all.
struct LiveBar: View {
    let live: LiveNow
    let open: () -> Void
    @State private var index = 0
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    private var current: LiveItem? {
        live.items.isEmpty ? nil : live.items[min(index, live.items.count - 1)]
    }

    /// Which item of how many, when there are several.
    private var position: (index: Int, count: Int)? {
        let count = live.items.count
        guard count > 1 else { return nil }
        return (min(index, count - 1), count)
    }

    var body: some View {
        if let current {
            HStack(spacing: 12) {
                Button(action: open) {
                    LiveBarLabel(item: current, position: position, compact: placement == .inline)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows what's playing and downloading")
                .accessibilityIdentifier("liveBar")
                LiveBarTrailing(item: current)
            }
            .padding(.horizontal, 14)
            .contentShape(Rectangle())
            .simultaneousGesture(
                DragGesture(minimumDistance: 24).onEnded { drag in
                    let count = live.items.count
                    guard count > 1, abs(drag.translation.width) > abs(drag.translation.height) else { return }
                    let step = drag.translation.width < 0 ? 1 : -1
                    withAnimation(.snappy) { index = (min(index, count - 1) + step + count) % count }
                }
            )
        }
    }
}

private struct LiveBarLabel: View {
    @Environment(Connection.self) private var connection
    let item: LiveItem
    /// Which item of how many, when there are several.
    let position: (index: Int, count: Int)?
    let compact: Bool

    var body: some View {
        HStack(spacing: 10) {
            // What plays by its poster; a symbol for a title the library doesn't have.
            if let poster = item.playing?.poster(in: connection.library) {
                Poster(url: PosterSize.small.url(poster), title: "", cornerRadius: 4)
                    .frame(height: 34)
            } else {
                Image(systemName: item.icon)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(item.color)
                    .frame(width: 30, height: 30)
                    .background(item.color.opacity(0.18), in: Circle())
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title)
                    .font(.system(.subheadline, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if !compact {
                    Text(item.subtitle)
                        .font(.system(.caption))
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            if let position, !compact {
                PageDots(index: position.index, count: position.count)
            }
        }
        .largestTextSizeInFixedRoom()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Play/Pause for playback, the percent for a download.
private struct LiveBarTrailing: View {
    let item: LiveItem

    var body: some View {
        switch item {
        case let .playing(playback):
            PlaybackButtons(playback: playback, only: [.playPause], size: 34)
        case let .media(activity):
            if let progress = activity.content.progress {
                Text(Format.percent(progress))
                    .font(.system(.subheadline, weight: .bold))
                    .monospacedDigit()
                    .largestTextSizeInFixedRoom()
                    .foregroundStyle(item.color)
            }
        }
    }
}

/// Small dots under the bar's items, the current one lit.
private struct PageDots: View {
    let index: Int
    let count: Int

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<min(count, 5), id: \.self) { dot in
                Circle()
                    .fill(dot == index ? Palette.primaryText : Palette.tertiaryText)
                    .frame(width: 5, height: 5)
            }
        }
        .accessibilityLabel("\(index + 1) of \(count)")
    }
}

/// What plays and the running activities as cards (Live now, the Activity tab). A title on its
/// way opens its page, to look for another release when nothing comes; its long press removes it
/// from this iPhone (GLOSSARY: Remove), for one nothing will ever end.
struct ActivityCards: View {
    @Environment(Connection.self) private var connection
    let playbacks: [RunningPlayback]
    let activities: [RunningActivity]
    @State private var opened: LibraryItem?

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
            ForEach(playbacks, id: \.key) { PlayingCard(playback: $0) }
            ForEach(activities, id: \.attributes.key) { activity in
                if activity.isRemovable(subjects: connection.flowSubjects) {
                    row(activity).removesActivity(activity, from: connection)
                } else {
                    row(activity)
                }
            }
        }
        .sheet(item: $opened) { item in
            TitleSheet { TitleDetailView(item: item) }
                .titleSheetSize()
        }
    }

    @ViewBuilder
    private func row(_ activity: RunningActivity) -> some View {
        if let item = activity.title(in: connection.library) {
            Button { opened = item } label: { ActivityRow(activity: activity) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens its page")
        } else {
            ActivityRow(activity: activity)
        }
    }
}

/// The bar opened: everything playing and on its way.
struct LiveSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss

    private var live: LiveNow { connection.live }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                    if live.isEmpty {
                        MessageTile(title: String(localized: "Nothing live"), message: String(localized: "Nothing playing or on its way."), systemImage: "moon.stars.fill", color: Palette.accent)
                    }
                    ActivityCards(playbacks: live.playing, activities: live.media)
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 8)
            }
            .scrollIndicators(.hidden)
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle("Live now")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .task {
                // A title on its way may have been added since the library was last read.
                await connection.loadLibrary()
            }
            .task {
                // Open while something moves: follow it closely.
                while !Task.isCancelled {
                    await connection.refresh()
                    try? await Task.sleep(for: .seconds(5))
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Palette.background)
    }
}
