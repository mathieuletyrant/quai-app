import SwiftUI

/// What plays in the home, whatever this iPhone's flows follow.
typealias RunningPlayback = Components.Schemas.RunningPlayback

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
        [playback.player, playback.viewer].compactMap(\.self).joined(separator: " · ")
    }

    /// In which app it plays and for whom, "Apple TV · marc"; nil when its media server says neither.
    var appAndViewer: String? {
        let known = [app, playback.viewer].compactMap(\.self)
        return known.isEmpty ? nil : known.joined(separator: " · ")
    }

    /// The poster of the title it is of, as the library has it; nil for one not in it.
    func poster(in library: Components.Schemas.Library?) -> String? {
        playback.title?.match(in: library)?.posterUrl
    }

    /// The buttons its player takes, in their order.
    var buttons: [ActivityAction] { actions.compactMap { ActivityAction(rawValue: $0.rawValue) } }

    /// The question the app asks before it runs an action; nil for one run at once.
    func question(before action: ActivityAction) -> String? {
        action == .stop ? String(localized: "Stop “\(title)” on \(playback.player)?") : nil
    }
}

extension Components.Schemas.PlaybackStream {
    /// How its player gets it: what it is converted to, "→ 720p · H.264", when its server says it, else its play
    /// method. Both don't fit beside the file's formats.
    var delivery: String? { sent.map { "→ \($0)" } ?? method?.label }

    /// The same, read aloud: the arrow alone doesn't say it is transcoded.
    var spokenDelivery: String? {
        let known = [method?.label, sent].compactMap(\.self)
        return known.isEmpty ? nil : known.joined(separator: ", ")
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

/// What's playing: its poster, its title, where it plays and for whom, the buttons beside them, under
/// them the timeline moving on its own, then what is played and how it is sent.
struct PlayingCard: View {
    @Environment(Connection.self) private var connection
    let playback: RunningPlayback

    var body: some View {
        Tile {
            HStack(spacing: 12) {
                PosterThumbnail(url: PosterSize.small.url(playback.poster(in: connection.library)), width: 44, cornerRadius: 6) {
                    Image(systemName: "play.fill")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Palette.playback)
                        .frame(width: 44, height: 66)
                        .background(Palette.playback.opacity(0.18), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(playback.title)
                        .font(QuaiFont.headline)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(2)
                    // The player on its own line: with the app beside it, it breaks in the middle beside the buttons.
                    Text(playback.playback.player).lineLimit(1)
                    if let appAndViewer = playback.appAndViewer {
                        Text(appAndViewer).lineLimit(1)
                    }
                }
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                PlaybackButtons(playback: playback, size: 40)
            }
            PlaybackProgress(playback: playback)
            if playback.video != nil || playback.audio != nil {
                Rectangle().fill(Palette.separator).frame(height: 1)
                VStack(spacing: 6) {
                    if let video = playback.video {
                        PlaybackStreamRow(name: String(localized: "Video"), systemImage: "film", stream: video)
                    }
                    if let audio = playback.audio {
                        PlaybackStreamRow(name: String(localized: "Audio"), systemImage: "speaker.wave.2", stream: audio)
                    }
                }
            }
        }
    }
}

/// A playback's video or its audio on a line: what it is, facing how it is sent, or over it when the line is too
/// short for both. "Video" alone when its server doesn't say what it is.
struct PlaybackStreamRow: View {
    let name: String
    let systemImage: String
    let stream: Components.Schemas.PlaybackStream
    @ScaledMetric(relativeTo: .caption) private var symbolWidth: CGFloat = 18

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: systemImage)
                .frame(width: symbolWidth)
                .accessibilityLabel(name)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    formats
                    Spacer(minLength: 8)
                    delivery
                }
                VStack(alignment: .leading, spacing: 2) {
                    formats
                    delivery
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .font(QuaiFont.caption)
        .foregroundStyle(Palette.secondaryText)
        .accessibilityElement(children: .combine)
    }

    private var formats: some View {
        Text(stream.file ?? name).foregroundStyle(Palette.primaryText)
    }

    @ViewBuilder private var delivery: some View {
        if let delivery = stream.delivery { Text(delivery).accessibilityLabel(stream.spokenDelivery ?? delivery) }
    }
}

/// Where playback is: the bar fills on its own while it plays; under it, how far in it is, and that
/// it is paused, facing how long it is: "42:21" and "2:12:18". No bar without its length: an empty one would say
/// it has just started.
struct PlaybackProgress: View {
    let playback: RunningPlayback

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let position = PlaybackPosition(playback, at: context.date)
            VStack(spacing: 6) {
                if let progress = position.progress { ProgressBar(value: progress, color: Palette.playback) }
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
/// length, how far in it is can be said, not drawn.
struct PlaybackPosition: Equatable {
    let progress: Double?
    let elapsed: TimeInterval?
    let length: TimeInterval?

    init(_ playing: RunningPlayback, at date: Date) {
        let playback = playing.playback
        let at = playback.positionSeconds ?? playback.startsAt.map { date.timeIntervalSince1970 - $0 }
        let runtime = playback.runtimeSeconds.flatMap { $0 > 0 ? $0 : nil }
        let played = at.map { min(max($0, 0), runtime ?? .infinity) }
        elapsed = played
        length = runtime
        progress = if let played, let runtime { played / runtime } else { nil }
    }

    /// How far in it is and how long it is, when known, "42:21" of "2:12:18"; "Paused · 42:21" when paused.
    /// Without knowing where it is, "Paused" alone, or nothing.
    func times(paused: Bool) -> (at: String, length: String?)? {
        guard let elapsed else { return paused ? (String(localized: "Paused"), nil) : nil }
        let at = Format.clock(elapsed)
        return (paused ? "\(String(localized: "Paused")) · \(at)" : at, length.map(Format.clock))
    }
}

/// A playback's buttons (Play/Pause, Stop), those its player takes. Stop is confirmed each time.
struct PlaybackButtons: View {
    @Environment(Connection.self) private var connection
    let playback: RunningPlayback
    var only: Set<ActivityAction>?
    var size: CGFloat = 44
    @State private var asking = Asking()
    @State private var confirming: ActivityAction?

    private var actions: [ActivityAction] {
        playback.buttons.filter { only?.contains($0) ?? true }
    }

    var body: some View {
        HStack(spacing: 12) {
            ForEach(actions, id: \.self) { action in
                Button {
                    if playback.question(before: action) == nil { perform(action) } else { confirming = action }
                } label: {
                    Image(systemName: action.symbol(paused: playback.paused))
                        .font(.system(size: size * 0.4, weight: .bold))
                        .foregroundStyle(action == .playPause ? Palette.onAccent : Palette.primaryText)
                        .frame(width: size, height: size)
                        .background(action == .playPause ? Palette.playback : Palette.raised, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(action.label)
                // On the button it is about: iOS 26 points the dialog at the view it hangs on.
                .confirmationDialog(
                    playback.question(before: action) ?? "",
                    isPresented: Binding(get: { confirming == action }, set: { if !$0 { confirming = nil } }),
                    titleVisibility: .visible
                ) {
                    Button(action.label, role: .destructive) { perform(action) }
                    Button("Cancel", role: .cancel) {}
                }
            }
        }
        // Its button gone while it asks (the playback is read again every few seconds), the question goes with it:
        // kept, it would open by itself once the button is back.
        .onChange(of: actions) {
            if let asked = confirming, !actions.contains(asked) { confirming = nil }
        }
        .failureAlert(asking)
    }

    private func perform(_ action: ActivityAction) {
        asking.run(failing: String(localized: "Couldn't control \(playback.title)"), felt: false) {
            try await connection.perform(action, on: playback)
        }
    }
}
