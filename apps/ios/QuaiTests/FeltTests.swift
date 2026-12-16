import Testing
import UIKit
@testable import Quai

@MainActor
struct FeltTests {
    private struct Refused: Error {}

    private func answer(_ error: (any Error)? = nil) async throws -> Int {
        if let error { throw error }
        return 3
    }

    @Test func doneIsFeltOnceAndGivesItsValue() async throws {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        let value = try await Felt.result(await answer(), play: { played.append($0) })
        #expect(value == 3)
        #expect(played == [.success])
    }

    @Test func aFailureIsFeltAndStillThrown() async {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        await #expect(throws: Refused.self) {
            try await Felt.result(await answer(Refused()), play: { played.append($0) })
        }
        #expect(played == [.error])
    }

    @Test func workGivenUpIsNotFelt() async {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        await #expect(throws: CancellationError.self) {
            try await Felt.result(await answer(CancellationError()), play: { played.append($0) })
        }
        #expect(played.isEmpty)
    }
}
