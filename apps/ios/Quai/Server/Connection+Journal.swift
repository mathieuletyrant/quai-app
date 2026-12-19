import Foundation
import OpenAPIRuntime

// The journal: what happened to the titles, the requests and the server.
extension Connection {
    /// The newest page of the journal: what happened to the titles, the requests and the server.
    func loadJournal() async {
        do {
            let page = try await reading { try await $0.listJournal(query: .init(limit: "\(Self.journalPageSize)")).ok.body.json }
            journal = page.entries
            journalHasMore = page.more
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    func loadOlderJournal() async {
        guard journalHasMore, let oldest = journal.last else { return }
        do {
            let page = try await reading { try await $0.listJournal(query: .init(before: oldest.id, limit: "\(Self.journalPageSize)")).ok.body.json }
            journal += page.entries
            journalHasMore = page.more
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    private static let journalPageSize = 40
}
