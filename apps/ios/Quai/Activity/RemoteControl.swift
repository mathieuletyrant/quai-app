import ActivityKit
import Foundation

/// Runs a Live Activity button: shows the result on the activity at once, then asks the server,
/// whose push confirms it a second later.
enum RemoteControl {
    /// `client`: the app's own, on the address it keeps; from the Lock Screen, one searched for this press.
    static func perform(
        key: String,
        action: ActivityAction,
        client: @MainActor () async throws -> Client = { try await RemoteControl.storedClient() }
    ) async throws {
        let before = await optimisticallyApply(action, to: key)
        do {
            guard let type = Components.Schemas.ActionType(rawValue: action.rawValue) else { return }
            _ = try await client().performAction(body: .json(.init(key: key, action: type))).noContent
        } catch {
            // Refused: nothing changed, so no push will come to put it back.
            if let before { await before.activity.update(before.content) }
            throw error
        }
    }

    /// The access headers come with the session: the button works through the proxy too.
    static func storedClient() async throws -> Client {
        guard let session = ServerSession.stored() else { throw ConnectionError.unreachable }
        return try await session.connect().client
    }

    private typealias LiveActivity = Activity<QuaiActivityAttributes>

    /// Play/Pause flips at once on screen; the server's next push carries the exact position. What it showed before.
    private static func optimisticallyApply(
        _ action: ActivityAction, to key: String
    ) async -> (activity: LiveActivity, content: ActivityContent<LiveActivity.ContentState>)? {
        guard action == .playPause, let activity = LiveActivity.activities.first(where: { $0.attributes.key == key }) else { return nil }
        let before = activity.content
        var state = activity.content.state
        let now = Date.now.timeIntervalSince1970
        if state.paused == true {
            // Resume: shift the timeline so it continues from where it held.
            if let progress = state.progress, let start = state.startsAt, let end = state.endsAt, end > start {
                let length = end - start
                state.startsAt = now - progress * length
                state.endsAt = now + (1 - progress) * length
            }
            state.paused = false
        } else {
            if let start = state.startsAt, let end = state.endsAt, end > start {
                state.progress = min(max((now - start) / (end - start), 0), 1)
            }
            state.paused = true
        }
        await activity.update(.init(state: state, staleDate: nil))
        return (activity, before)
    }
}
