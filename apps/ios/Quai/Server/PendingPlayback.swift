import Foundation

/// The Play/Pause taps the server hasn't confirmed yet. A media server learns of a pause from its player, seconds
/// later, so what is read right after a tap still carries the old state: until the server says the
/// same, or a few seconds pass, the app shows what was asked.
struct PendingPlayback {
    private var shown: [String: (playback: RunningPlayback, until: Date)] = [:]

    /// How long a tap wins over what the server says.
    static let hold: TimeInterval = 8

    /// A Play/Pause tap on `playback`, as shown now.
    mutating func toggle(_ playback: RunningPlayback, now: Date = .now) {
        shown[playback.key] = (Self.toggled(playback, now: now), now.addingTimeInterval(Self.hold))
    }

    /// A tap the server refused: the playback shows what the server says again.
    mutating func forget(_ playback: RunningPlayback) {
        shown[playback.key] = nil
    }

    /// The playbacks as the app shows them: the server's, with the taps it hasn't caught up with.
    /// A tap the server agrees with, or one held long enough, is forgotten.
    mutating func apply(to playbacks: [RunningPlayback], now: Date = .now) -> [RunningPlayback] {
        shown = shown.filter { key, pending in
            guard pending.until > now, let playback = playbacks.first(where: { $0.key == key }) else { return false }
            return playback.paused != pending.playback.paused
        }
        return playbacks.map { shown[$0.key]?.playback ?? $0 }
    }

    /// Paused: the position freezes where it is. Resumed: the timeline moves on from there.
    static func toggled(_ playback: RunningPlayback, now: Date) -> RunningPlayback {
        var next = playback
        let at = now.timeIntervalSince1970
        next.paused = !playback.paused
        next.playback.startsAt = playback.paused ? playback.playback.positionSeconds.map { at - $0 } : nil
        next.playback.positionSeconds = playback.paused ? nil : playback.playback.startsAt.map { max(at - $0, 0) }
        return next
    }
}
