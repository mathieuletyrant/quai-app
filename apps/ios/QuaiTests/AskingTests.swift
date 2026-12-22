import Testing
@testable import Quai

@MainActor
struct AskingTests {
    @Test func itWaitsUntilWhatFollowsIsDone() async {
        let asking = Asking()
        var done: Int?
        await asking.ask("a", felt: false) {
            #expect(asking.isWaiting(for: "a"))
            #expect(!asking.isWaiting(for: "b"))
            return 3
        } then: { value in
            #expect(asking.isWaiting(for: "a"))
            done = value
        }
        #expect(done == 3)
        #expect(!asking.isWaiting)
        #expect(asking.failure == nil)
    }

    @Test func aRefusalIsSaidUntilTheNextAsk() async {
        let asking = Asking()
        var followed = false
        await asking.ask(failing: "Couldn't approve it", felt: false) {
            throw ConnectionError.server(500)
        } then: { (_: Int) in
            followed = true
        }
        #expect(asking.title == "Couldn't approve it")
        #expect(asking.failure == "The server answered 500.")
        #expect(!asking.isWaiting)
        #expect(!followed)
        await asking.ask(felt: false) { 1 }
        #expect(asking.failure == nil)
    }

    @Test func workGivenUpSaysNothing() async {
        let asking = Asking()
        await asking.ask(felt: false) { () -> Int in throw CancellationError() }
        #expect(asking.failure == nil)
        #expect(!asking.isWaiting)
    }

    /// Two asks about the same subject: the first one answered leaves it waiting for the other.
    @Test func theSameSubjectAskedTwiceWaitsForBoth() async {
        let asking = Asking()
        await asking.ask("a", felt: false) {
            await asking.ask("a", felt: false) { 1 }
            #expect(asking.isWaiting(for: "a"))
        }
        #expect(!asking.isWaiting)
    }
}
