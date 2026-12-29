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

extension RunningActivity {
    /// Whether Remove (GLOSSARY) is offered on it: a title on its way. Its flow must be known to follow
    /// media: one not read yet is shown as media, and may be a playback, which Quai Home refuses to remove.
    func isRemovable(subjects: [String: Components.Schemas.FlowSubject]) -> Bool {
        subjects[attributes.flowId] == .media && content.tone != .done
    }

    /// Whether its flow follows playbacks: the app shows what plays by itself (`RunningPlayback`), whatever the flows follow.
    func isPlayback(subjects: [String: Components.Schemas.FlowSubject]) -> Bool {
        subjects[attributes.flowId] == .playback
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

extension Components.Schemas.PlayedTitle {
    /// The library's title a playback is of: a movie by its TMDB id, a series by its TVDB id, or its
    /// TMDB one when the media server knows no other. Nil for one not in the library.
    func match(in library: Components.Schemas.Library?) -> LibraryItem? {
        library?.items.first { item in
            guard item.kind == kind else { return false }
            if kind == .series, let tvdbId, item.tvdbId == tvdbId { return true }
            guard let tmdbId else { return false }
            return item.tmdbId == tmdbId
        }
    }
}

extension RunningPlayback {
    /// Where it plays and for whom, "Living Room TV · marc"; its player alone when its media server names no viewer.
    var playerAndViewer: String {
        ([playback.player] + (playback.viewer.map { [$0] } ?? [])).joined(separator: " · ")
    }

    /// Where it plays and in which app, "Living Room · Apple TV".
    var playerAndApp: String {
        ([playback.player] + (app.map { [$0] } ?? [])).joined(separator: " · ")
    }

    /// The poster of the title it is of, as the library has it; nil for one not in it.
    func poster(in library: Components.Schemas.Library?) -> String? {
        playback.title?.match(in: library)?.posterUrl
    }

    /// The buttons its player takes, in their order.
    var buttons: [ActivityAction] { actions.compactMap { ActivityAction(rawValue: $0.rawValue) } }
}

extension Components.Schemas.PlaybackStream {
    /// What the file holds and, converted, what its player is sent: "4K · HEVC → 720p · H.264". Nil when its server says neither.
    /// Too long for its line, it breaks before the arrow alone.
    var formats: String? {
        let known = [file, sent].compactMap { $0?.replacingOccurrences(of: " ", with: "\u{A0}") }
        return known.isEmpty ? nil : known.joined(separator: " →\u{A0}")
    }
}

extension Components.Schemas.PlayMethod {
    var label: String {
        switch self {
        case .directPlay: String(localized: "Direct play")
        case .directStream: String(localized: "Direct stream")
        case .transcode: String(localized: "Transcoding")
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

    /// The line under the title: "TV Salon · marc", "12.4 MB/s · ≈ 4 min".
    var subtitle: String {
        switch self {
        case let .playing(playback):
            return playback.playerAndViewer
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

/// A playback's buttons (Play/Pause, Stop), those its player takes.
struct PlaybackButtons: View {
    @Environment(Connection.self) private var connection
    let playback: RunningPlayback
    var only: Set<ActivityAction>?
    var size: CGFloat = 44
    @State private var asking = Asking()

    private var actions: [ActivityAction] {
        playback.buttons.filter { only?.contains($0) ?? true }
    }

    var body: some View {
        HStack(spacing: 12) {
            ForEach(actions, id: \.self) { action in
                Button {
                    asking.run(failing: String(localized: "Couldn't control \(playback.title)"), felt: false) {
                        try await connection.perform(action, on: playback)
                    }
                } label: {
                    Image(systemName: action.symbol(paused: playback.paused))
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

    private var live: LiveNow { LiveNow(connection.playbacks, Today(connection.activities, subjects: connection.flowSubjects)) }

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

/// What's playing: its poster, its title, where it plays and for whom, the buttons beside them, under
/// them the timeline moving on its own, then what is played and how it is sent.
struct PlayingCard: View {
    @Environment(Connection.self) private var connection
    let playback: RunningPlayback

    var body: some View {
        Tile {
            HStack(spacing: 12) {
                if let poster = playback.poster(in: connection.library) {
                    Poster(url: PosterSize.small.url(poster), title: "", cornerRadius: 6)
                        .frame(width: 44)
                } else {
                    Image(systemName: "play.fill")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Palette.playback)
                        .frame(width: 44, height: 66)
                        .background(Palette.playback.opacity(0.18), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(playback.title)
                        .font(QuaiFont.headline)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(2)
                    // Each on its line: side by side, they break in the middle beside the buttons.
                    Text(playback.playerAndApp).lineLimit(2)
                    if let viewer = playback.playback.viewer {
                        Text(viewer).lineLimit(1)
                    }
                }
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                PlaybackButtons(playback: playback, size: 40)
            }
            PlaybackProgress(playback: playback)
            if playback.video != nil || playback.audio != nil {
                Divider()
                VStack(spacing: 6) {
                    if let video = playback.video {
                        PlaybackStreamRow(name: String(localized: "Video"), systemImage: "film", stream: video)
                    }
                    if let audio = playback.audio {
                        PlaybackStreamRow(name: String(localized: "Audio"), systemImage: "waveform", stream: audio)
                    }
                }
            }
        }
    }
}

/// A playback's video or its audio on a line: what it is, facing how it is sent. "Video" alone when its
/// server doesn't say what it is.
private struct PlaybackStreamRow: View {
    let name: String
    let systemImage: String
    let stream: Components.Schemas.PlaybackStream

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: systemImage)
                .frame(width: 18)
                .accessibilityLabel(name)
            Text(stream.formats ?? name)
                .foregroundStyle(Palette.primaryText)
            Spacer(minLength: 8)
            if let method = stream.method {
                Text(method.label).fixedSize()
            }
        }
        .font(QuaiFont.caption)
        .foregroundStyle(Palette.secondaryText)
        .accessibilityElement(children: .combine)
    }
}

/// Where playback is: the bar fills on its own while it plays; under it, how far in it is, and that
/// it is paused, facing how long it is: "42:21" and "2:12:18".
struct PlaybackProgress: View {
    let playback: RunningPlayback

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let position = PlaybackPosition(playback, at: context.date)
            VStack(spacing: 6) {
                ProgressBar(value: position.progress, color: Palette.playback)
                if let times = position.times(paused: playback.paused) {
                    HStack {
                        Text(times.at)
                        Spacer()
                        if let length = times.length { Text(length) }
                    }
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
                }
            }
        }
    }
}

/// Where a playback is at a moment: from when it started or, paused, where it stopped. Without its
/// length, how far in it is can't be drawn.
struct PlaybackPosition: Equatable {
    let progress: Double
    let elapsed: TimeInterval?
    let left: TimeInterval?

    init(_ playing: RunningPlayback, at date: Date) {
        let playback = playing.playback
        let at = playback.positionSeconds ?? playback.startsAt.map { date.timeIntervalSince1970 - $0 }
        guard let length = playback.runtimeSeconds, length > 0, let at else {
            progress = 0
            elapsed = nil
            left = nil
            return
        }
        let played = min(max(at, 0), length)
        progress = played / length
        elapsed = played
        left = length - played
    }

    /// How far in it is and how long it is, "42:21" of "2:12:18"; "Paused · 42:21" when paused.
    /// Without a timeline, "Paused" alone, or nothing.
    func times(paused: Bool) -> (at: String, length: String?)? {
        guard let elapsed, let left else { return paused ? (String(localized: "Paused"), nil) : nil }
        let at = Format.clock(elapsed)
        return (paused ? "\(String(localized: "Paused")) · \(at)" : at, Format.clock(elapsed + left))
    }
}
