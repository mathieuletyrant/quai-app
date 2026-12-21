import Foundation
import Testing
@testable import Quai

/// The server's address is searched once, then kept until it is forgotten.
@MainActor
struct KeptSearchTests {
    /// Finds 1, then 2…; counts its searches.
    @MainActor
    private final class Searches {
        var count = 0
        var failures: [any Error] = []

        func look() throws -> Int {
            count += 1
            if !failures.isEmpty { throw failures.removeFirst() }
            return count
        }
    }

    @Test func whatWasFoundServesTheNextCalls() async throws {
        let searches = Searches()
        let kept = KeptSearch<Int>()
        #expect(try await kept.value { try searches.look() } == 1)
        #expect(try await kept.value { try searches.look() } == 1)
        #expect(searches.count == 1)
        #expect(!kept.isSearching)
    }

    @Test func theCallsMadeTogetherShareOneSearch() async throws {
        let searches = Searches()
        let kept = KeptSearch<Int>()
        async let first = kept.value { try searches.look() }
        async let second = kept.value { try searches.look() }
        let found = try await [first, second]
        #expect(found == [1, 1])
        #expect(searches.count == 1)
    }

    @Test func onceForgottenItIsSearchedAgain() async throws {
        let searches = Searches()
        let kept = KeptSearch<Int>()
        _ = try await kept.value { try searches.look() }
        kept.forget()
        #expect(try await kept.value { try searches.look() } == 2)
    }

    @Test func aFailedSearchIsNotKept() async throws {
        let searches = Searches()
        searches.failures = [ConnectionError.unreachable]
        let kept = KeptSearch<Int>()
        await #expect(throws: ConnectionError.unreachable) {
            try await kept.value { try searches.look() }
        }
        #expect(!kept.isSearching)
        #expect(try await kept.value { try searches.look() } == 2)
    }

    @Test func oneForgottenWhileItRunsIsNotKept() async throws {
        let searches = Searches()
        let kept = KeptSearch<Int>()
        // The network changes during the search: its caller gets what it found, the next one searches anew.
        let found = try await kept.value {
            kept.forget()
            return try searches.look()
        }
        #expect(found == 1)
        #expect(try await kept.value { try searches.look() } == 2)
    }
}
