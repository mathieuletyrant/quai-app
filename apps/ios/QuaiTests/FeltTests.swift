import Testing
import UIKit
@testable import Quai

@MainActor
struct FeltTests {
    private struct Refused: Error {}

    @Test func doneIsFeltOnceAndGivesItsValue() async throws {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        let value = try await Felt.result {
            3
        } play: {
            played.append($0)
        }
        #expect(value == 3)
        #expect(played == [.success])
    }

    @Test func aFailureIsFeltAndStillThrown() async {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        await #expect(throws: Refused.self) {
            try await Felt.result {
                throw Refused()
            } play: {
                played.append($0)
            }
        }
        #expect(played == [.error])
    }

    @Test func workGivenUpIsNotFelt() async {
        var played: [UINotificationFeedbackGenerator.FeedbackType] = []
        await #expect(throws: CancellationError.self) {
            try await Felt.result {
                throw CancellationError()
            } play: {
                played.append($0)
            }
        }
        #expect(played.isEmpty)
    }
}
