import ActivityKit
import Foundation
import OpenAPIRuntime

// The running activities: read from the server, and reported once swiped away.
extension Connection {
    func refresh() async {
        guard isPaired else { return }
        // Paired a moment ago, or Quai Home offline at launch: what its version opens (Transfers'
        // torrents) would stay shut until the next launch.
        if Self.healthIsOwed(isPaired: isPaired, version: health?.version) { await loadHealth() }
        do {
            try await readActivities()
        } catch {
            lastError = error.message(replacing: lastError)
        }
    }

    /// Whether Quai Home's health is still to read: paired, and its version not known yet.
    nonisolated static func healthIsOwed(isPaired: Bool, version: String?) -> Bool { isPaired && version == nil }

    private func readActivities() async throws {
        let read = try await reading { try await $0.listActivities().ok.body.json }
        let shown = await Self.shown(read, known: flowSubjects) { try? await self.listFlows() }
        // What plays is on its own list, by its own read: its Live Activities, chosen by a flow, stay on the Lock Screen.
        let playing = readsPlaybacks
            ? try await reading { try await $0.listPlaybacks().ok.body.json }
            : RunningPlayback.ofFlows(shown.activities, subjects: shown.subjects)
        flowSubjects = shown.subjects
        activities = shown.activities.filter { !$0.isPlayback(subjects: shown.subjects) }
        playbacks = pendingPlayback.apply(to: playing)
        lastError = nil
        hasAnswered = true
    }

    /// Temporary (docs/temporary-code.md): whether this Quai Home lists what plays; one from before says only what its flows follow.
    var readsPlaybacks: Bool { WhatsNew.home(health?.version, has: WhatsNew.playbacksHome) }

    /// A playback's button pressed in the app: it shows at once, then the server confirms. Refused, the
    /// playback shows as it is again.
    func perform(_ action: ActivityAction, on playback: RunningPlayback) async throws {
        if action == .playPause {
            pendingPlayback.toggle(playback)
            playbacks = pendingPlayback.apply(to: playbacks)
        }
        do {
            try await press(action, on: playback)
        } catch {
            pendingPlayback.forget(playback)
            await refresh()
            throw error
        }
        await refresh()
    }

    private func press(_ action: ActivityAction, on playback: RunningPlayback) async throws {
        guard readsPlaybacks else {
            return try await RemoteControl.perform(key: playback.key, action: action) { try await self.requiredClient() }
        }
        guard let pressed = Components.Schemas.PlaybackAction(rawValue: action.rawValue) else { return }
        _ = try await requiredClient().pressPlayback(body: .json(.init(key: playback.key, action: pressed))).noContent
    }

    /// Remove (GLOSSARY): a title on its way off this iPhone. It leaves the screen at once, then the
    /// server confirms; refused, the next read brings it back.
    func removeActivity(_ activity: RunningActivity) async {
        let key = activity.attributes.key
        activities.removeAll { $0.attributes.key == key }
        await send { client in
            _ = try await client.removeActivity(body: .json(.init(key: key))).noContent
        }
        await refresh()
    }

    /// The activities read, with what their flows follow: both set together, so none shows before
    /// its flow's subject is known.
    static func shown(
        _ activities: [RunningActivity],
        known: [String: Components.Schemas.FlowSubject],
        load: () async -> [Components.Schemas.Flow]?
    ) async -> (activities: [RunningActivity], subjects: [String: Components.Schemas.FlowSubject]) {
        await (activities, subjects(for: activities, known: known, load: load))
    }

    /// What each flow follows, by flow id: read again when an activity's flow is new (a new custom
    /// one, or the first refresh). A failed read keeps what was known.
    static func subjects(
        for activities: [RunningActivity],
        known: [String: Components.Schemas.FlowSubject],
        load: () async -> [Components.Schemas.Flow]?
    ) async -> [String: Components.Schemas.FlowSubject] {
        guard activities.contains(where: { known[$0.attributes.flowId] == nil }), let all = await load() else { return known }
        return Dictionary(all.map { ($0.id, $0.subject) }, uniquingKeysWith: { first, _ in first })
    }

    /// Every Quai activity, including the ones the server started remotely, to report it once
    /// swiped away. Their updates come on the channel each started on: nothing to report for them.
    func watchActivities() async {
        for activity in Activity<QuaiActivityAttributes>.activities {
            watch(activity)
        }
        for await activity in Activity<QuaiActivityAttributes>.activityUpdates {
            watch(activity)
        }
    }

    /// Tells the server which activities are still on screen, so it shows again, at their next
    /// change, the ones the user swiped away.
    func reportShownActivities() async {
        let keys = Activity<QuaiActivityAttributes>.activities
            .filter { $0.activityState == .active || $0.activityState == .stale }
            .map(\.attributes.key)
        await send { client in
            _ = try await client.reportShownActivities(body: .json(.init(keys: keys)))
        }
    }

    private func watch(_ activity: Activity<QuaiActivityAttributes>) {
        Task { await reportWhenGone(activity) }
    }

    /// Swiped away (or ended) while the app runs: report it at once.
    private func reportWhenGone(_ activity: Activity<QuaiActivityAttributes>) async {
        for await state in activity.activityStateUpdates where state == .dismissed || state == .ended {
            await reportShownActivities()
            return
        }
    }
}
