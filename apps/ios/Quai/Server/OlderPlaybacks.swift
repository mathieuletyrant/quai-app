import Foundation

// Temporary (docs/temporary-code.md): what plays, from the activities of a Quai Home that doesn't list it.
extension RunningPlayback {
    /// The playbacks this iPhone's flows follow, still going on. Their key is the activity's, which its buttons name.
    static func ofFlows(
        _ activities: [RunningActivity], subjects: [String: Components.Schemas.FlowSubject]
    ) -> [RunningPlayback] {
        activities.filter { $0.isPlayback(subjects: subjects) && $0.content.tone != .done }.map(RunningPlayback.init)
    }

    /// Whether it was read from an activity, `<flow>|<subject>`: its buttons go to that activity.
    var isOfFlow: Bool { key.contains("|") }

    init(_ activity: RunningActivity) {
        let content = activity.content
        let paused = content.paused == true
        var playback = activity.playback ?? .init(player: content.detail ?? activity.stepLabel)
        // Its length, unknown to its media server or not said: the step's timeline.
        if playback.runtimeSeconds == nil, let start = content.startsAt, let end = content.endsAt, end > start {
            playback.runtimeSeconds = end - start
            playback.startsAt = paused ? nil : start
            playback.positionSeconds = paused ? content.progress.map { $0 * (end - start) } : nil
        }
        let steps = activity.attributes.steps
        let actions = steps.indices.contains(content.step) ? steps[content.step].actions ?? [] : []
        self.init(
            key: activity.attributes.key,
            title: activity.attributes.title,
            paused: paused,
            playback: playback,
            actions: actions.compactMap { Components.Schemas.PlaybackAction(rawValue: $0.rawValue) }
        )
    }
}
