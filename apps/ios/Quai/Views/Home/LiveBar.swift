import SwiftUI

/// What the floating bar follows: playback first, then titles on their way (downloads, the
/// furthest along first, then searching or importing).
struct LiveNow {
    let items: [LiveItem]

    init(_ today: Today) {
        items = today.playing.map(LiveItem.playing) + (today.downloading + today.requested).map(LiveItem.media)
    }

    var isEmpty: Bool { items.isEmpty }

    var playing: [RunningActivity] { items.compactMap(\.playing) }
    var media: [RunningActivity] { items.compactMap(\.media) }
}

extension RunningActivity {
    /// Whether Remove (GLOSSARY) is offered on it: a title on its way. Its flow must be known to follow
    /// media: one not read yet is shown as media, and may be a playback, which Quai Home refuses to remove.
    func isRemovable(subjects: [String: Components.Schemas.FlowSubject]) -> Bool {
        subjects[attributes.flowId] == .media && content.tone != .done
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
    case playing(RunningActivity)
    /// A title on its way: searched for, downloading or importing.
    case media(RunningActivity)

    var activity: RunningActivity {
        switch self {
        case let .playing(activity), let .media(activity): activity
        }
    }

    var id: String { activity.attributes.key }

    var playing: RunningActivity? {
        guard case let .playing(activity) = self else { return nil }
        return activity
    }

    var media: RunningActivity? {
        guard case let .media(activity) = self else { return nil }
        return activity
    }

    /// The line under the title: "TV Salon", "12.4 MB/s · ≈ 4 min".
    var subtitle: String {
        let content = activity.content
        switch self {
        case .playing:
            return content.detail ?? activity.stepLabel
        case .media:
            if content.tone == .stalled, let detail = content.detail { return detail }
            var parts: [String] = []
            if let speed = content.bytesPerSecond, speed > 0 { parts.append(Format.speed(speed)) }
            if let remaining = content.remainingSeconds { parts.append(Format.remaining(remaining)) }
            if content.tone == .stalled { parts.append("stalled") }
            return parts.isEmpty ? activity.stepLabel : parts.joined(separator: " · ")
        }
    }

    var color: Color {
        switch self {
        case .playing: Palette.playback
        case .media: activity.content.tone == .stalled ? Palette.stalled : Palette.downloads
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
    let item: LiveItem
    /// Which item of how many, when there are several.
    let position: (index: Int, count: Int)?
    let compact: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: item.activity.attributes.icon)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(item.color)
                .frame(width: 30, height: 30)
                .background(item.color.opacity(0.18), in: Circle())
            VStack(alignment: .leading, spacing: 1) {
                Text(item.activity.attributes.title)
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
        case let .playing(activity):
            PlaybackButtons(activity: activity, only: [.playPause], size: 34)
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

/// The step's playback buttons (Play/Pause, Stop), as on the Lock Screen.
struct PlaybackButtons: View {
    @Environment(Connection.self) private var connection
    let activity: RunningActivity
    var only: Set<ActivityAction>?
    var size: CGFloat = 44
    @State private var asking = Asking()

    private var actions: [ActivityAction] {
        let steps = activity.attributes.steps
        guard steps.indices.contains(activity.content.step) else { return [] }
        let all = (steps[activity.content.step].actions ?? []).compactMap { ActivityAction(rawValue: $0.rawValue) }
        return all.filter { $0 == .playPause || $0 == .stop }.filter { only?.contains($0) ?? true }
    }

    var body: some View {
        HStack(spacing: 12) {
            ForEach(actions, id: \.self) { action in
                Button {
                    asking.run(failing: "Couldn't control \(activity.attributes.title)", felt: false) {
                        try await connection.perform(action, on: activity)
                    }
                } label: {
                    Image(systemName: action.symbol(paused: activity.content.paused == true))
                        .font(.system(size: size * 0.4, weight: .bold))
                        .foregroundStyle(action == .playPause ? Palette.onAccent : Palette.primaryText)
                        .frame(width: size, height: size)
                        .background(action == .playPause ? Palette.playback : Palette.raised, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(action.label)
            }
        }
        .failureAlert(asking)
    }
}

/// The bar opened: everything playing and downloading, with the playback buttons. A title on its
/// way opens its page, to look for another release when nothing comes; its long press removes it
/// from this iPhone (GLOSSARY: Remove), for one nothing will ever end.
struct LiveSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var opened: LibraryItem?

    private var live: LiveNow { LiveNow(Today(connection.activities, subjects: connection.flowSubjects)) }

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

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                    if live.isEmpty {
                        MessageTile(title: "Nothing live", message: "Nothing playing or on its way.", systemImage: "moon.stars.fill", color: Palette.accent)
                    }
                    ForEach(live.playing, id: \.attributes.key) { activity in
                        PlayingCard(activity: activity)
                    }
                    ForEach(live.media, id: \.attributes.key) { activity in
                        if activity.isRemovable(subjects: connection.flowSubjects) {
                            row(activity).removesActivity(activity, from: connection)
                        } else {
                            row(activity)
                        }
                    }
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
            .sheet(item: $opened) { item in
                TitleSheet { TitleDetailView(item: item) }
                    .titleSheetSize()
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

/// What's playing: the title, where, the timeline moving on its own, and the buttons.
private struct PlayingCard: View {
    let activity: RunningActivity

    private var playingLabel: String {
        activity.content.detail.map { "Playing · \($0)" } ?? "Playing"
    }

    var body: some View {
        Tile {
            TileLabel(title: activity.content.paused == true ? "Paused" : playingLabel, systemImage: activity.content.paused == true ? "pause.fill" : "play.fill", color: Palette.playback)
            Text(activity.attributes.title)
                .font(QuaiFont.headline)
                .foregroundStyle(Palette.primaryText)
            PlaybackProgress(content: activity.content)
            HStack {
                Spacer()
                PlaybackButtons(activity: activity, size: 52)
                Spacer()
            }
        }
    }
}

/// Where playback is: the bar fills on its own while it plays; elapsed and left under it.
struct PlaybackProgress: View {
    let content: Components.Schemas.ActivityContent

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let position = PlaybackPosition(content, at: context.date)
            VStack(spacing: 6) {
                ProgressBar(value: position.progress, color: Palette.playback)
                if let elapsed = position.elapsed, let left = position.left {
                    HStack {
                        Text(Format.clock(elapsed))
                        Spacer()
                        Text("-" + Format.clock(left))
                    }
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
                }
            }
        }
    }
}

/// Where a playback is at a moment, from the server's timeline (start and end dates) or, paused,
/// the position it stopped at.
struct PlaybackPosition: Equatable {
    let progress: Double
    let elapsed: TimeInterval?
    let left: TimeInterval?

    init(_ content: Components.Schemas.ActivityContent, at date: Date) {
        guard let start = content.startsAt, let end = content.endsAt, end > start else {
            progress = content.progress ?? 0
            elapsed = nil
            left = nil
            return
        }
        let length = end - start
        let running = (date.timeIntervalSince1970 - start) / length
        let value = min(max(content.paused == true ? (content.progress ?? running) : running, 0), 1)
        progress = value
        elapsed = value * length
        left = (1 - value) * length
    }
}
