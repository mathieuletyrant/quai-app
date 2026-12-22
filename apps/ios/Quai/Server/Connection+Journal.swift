import Foundation
import OpenAPIRuntime

// The journal: what happened to the titles, the requests and the server.
extension Connection {
    /// The newest page of the journal: what happened to the titles, the requests and the server. The older
    /// pages shown stay under it.
    func loadJournal() async {
        do {
            let page = try await reading { try await $0.listJournal(query: .init(limit: "\(Self.journalPageSize)")).ok.body.json }
            let shown = Self.refreshed(journal, hasMore: journalHasMore, with: page)
            journal = shown.entries
            journalHasMore = shown.hasMore
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    func loadOlderJournal() async {
        guard journalHasMore, let oldest = journal.last else { return }
        do {
            let page = try await reading { try await $0.listJournal(query: .init(before: oldest.id, limit: "\(Self.journalPageSize)")).ok.body.json }
            // The journal started anew meanwhile: these no longer follow its last line.
            guard journal.last?.id == oldest.id else { return }
            journal += page.entries
            journalHasMore = page.more
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    /// The entries shown once the newest page is read again: that page, then those older than it. A page that
    /// doesn't reach them (a lot happened meanwhile) starts the journal anew: no gap between two lines.
    static func refreshed(
        _ shown: [Components.Schemas.JournalEntry],
        hasMore: Bool,
        with page: Components.Schemas.JournalPage
    ) -> (entries: [Components.Schemas.JournalEntry], hasMore: Bool) {
        guard let last = page.entries.last, let place = shown.firstIndex(where: { $0.id == last.id }), place + 1 < shown.count else {
            return (page.entries, page.more)
        }
        return (page.entries + shown[(place + 1)...], hasMore)
    }

    private static let journalPageSize = 40
}
