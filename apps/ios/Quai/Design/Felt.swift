import UIKit

/// What the iPhone makes felt once something asked of Quai Home is done, or couldn't be: a title
/// added, a problem fixed, a release grabbed. iOS plays nothing when its System Haptics are off.
@MainActor
enum Felt {
    /// Runs `work` (the call itself, not a block), then plays how it ended. The view that asked may be
    /// gone by then (a sheet closed by its own success), so it is played here and not by a view's
    /// `sensoryFeedback`. Work given up is not a failure: nothing is played.
    static func result<Value>(
        _ work: @autoclosure () async throws -> Value,
        play: (UINotificationFeedbackGenerator.FeedbackType) -> Void = { UINotificationFeedbackGenerator().notificationOccurred($0) }
    ) async throws -> Value {
        do {
            let value = try await work()
            play(.success)
            return value
        } catch {
            if !error.isCancellation { play(.error) }
            throw error
        }
    }
}
