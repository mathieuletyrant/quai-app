import Observation

/// What one search found, kept for every call after it until it is told to `forget`: the server's address
/// that answers, so a call doesn't first ask every address which one does. The calls made together share
/// one search rather than each making its own.
@MainActor @Observable
final class KeptSearch<Found: Sendable> {
    @ObservationIgnored private var found: Found?
    private var search: Task<Found, any Error>?

    var isSearching: Bool { search != nil }

    /// What the last search found, or what this one does. A failed one is never kept, nor one forgotten meanwhile.
    func value(_ look: @escaping @MainActor () async throws -> Found) async throws -> Found {
        if let found { return found }
        // swiftlint:disable:next unhandled_throwing_task - its error is thrown by `search.value` below
        let current = search ?? Task { try await look() }
        search = current
        defer { if search == current { search = nil } }
        let value = try await current.value
        if search == current { found = value }
        return value
    }

    /// The next call searches again.
    func forget() {
        found = nil
        search = nil
    }
}
