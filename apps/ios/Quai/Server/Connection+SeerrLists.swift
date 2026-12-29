import Foundation
import OpenAPIRuntime

// The Seerr lists (GLOSSARY: Seerr list): the lists of titles Seerr's Discover page has, on the Home and the Search tab.
extension Connection {
    /// Whether this Quai Home reads Seerr's lists, and keeps the tiles an iPhone shows extra large:
    /// one from before has no list, and would drop that size at the next read.
    var readsSeerrLists: Bool { WhatsNew.home(health?.version, has: WhatsNew.seerrListsHome) }

    /// The home's Seerr lists, each with its first titles: Quai Home keeps what Seerr lists for an
    /// hour, so served at once. `now` (a pull) has Seerr read anew. Not asked of a Quai Home from
    /// before them: its version is read first, when the app just opened. With them the genres of Seerr's Discover
    /// page: over the lists on the Search tab, they would push them down if they came after.
    func loadSeerrLists(now: Bool = false) async {
        if health == nil { await loadHealth() }
        guard readsSeerrLists else { return }
        // A pull has Seerr read anew by the lists: the genres are asked after it, or they'd be the ones from before.
        async let genres: Void = now ? () : loadSeerrGenresShown()
        await read(\.seerrLists) {
            try await $0.listSeerrLists(query: .init(read: now ? .now : nil)).ok.body.json
        }
        await genres
        if now { await loadSeerrGenresShown() }
    }

    /// The genres of Seerr's own Discover page, for the Search tab, asked of a Quai Home that has them.
    private func loadSeerrGenresShown() async {
        guard narrowsSeerrLists else { return }
        await read(\.seerrGenresShown) { try await $0.listShownSeerrGenres().ok.body.json }
    }

    /// One of the home's Seerr lists, by its id; nil once Seerr no longer has it.
    func seerrList(_ id: String) -> SeerrList? { seerrLists?.items.first { $0.id == id } }

    /// Whether this Quai Home sorts and filters a Seerr list, and has a genre's titles. Temporary (docs/temporary-code.md): one from
    /// before answers in Seerr's order whatever is asked.
    var narrowsSeerrLists: Bool { WhatsNew.home(health?.version, has: WhatsNew.narrowedSeerrListsHome) }

    /// A Seerr list's next titles: its page `page`, from 2; a genre's, a studio's or a network's, or any list's sorted
    /// or filtered, from 1.
    func seerrListPage(of id: String, page: Int, asked: SeerrListQuery.Asked = .init()) async throws -> Components.Schemas.SeerrListPage {
        let query = Operations.GetSeerrListPage.Input.Query(
            page: String(page),
            sort: asked.order.asked,
            genre: asked.genre.map { String($0.id) },
            rating: asked.rating == .any ? nil : String(Int(asked.rating.rawValue))
        )
        return try await reading { try await $0.getSeerrListPage(path: .init(id: id), query: query).ok.body.json }
    }

    /// The genres a Seerr list is filtered by; nil, to ask again, from a Quai Home that doesn't filter or
    /// didn't answer, or while Seerr names none.
    func seerrGenres() async -> SeerrGenres? {
        if health == nil { await loadHealth() }
        guard narrowsSeerrLists, let genres = try? await reading({ try await $0.listSeerrGenres().ok.body.json }) else { return nil }
        return genres.movie.isEmpty && genres.series.isEmpty ? nil : genres
    }

    /// The Seerr lists of this iPhone's Search tab: shown, every one, until it chose.
    var seerrListsOnSearch: SeerrListsOnSearch { SeerrListsOnSearch(devicePreferences?.seerrListsOnSearch) }

    /// Keeps what this iPhone chose for its Search tab's Seerr lists. Shown at once; back to what it
    /// was when the server didn't save it. Its preferences are read first when the Search tab opened
    /// before they were: a choice made then is kept too, or said not to be.
    func choose(_ lists: SeerrListsOnSearch) async throws {
        var next = if let devicePreferences { devicePreferences } else { try await preferences() }
        guard SeerrListsOnSearch(next.seerrListsOnSearch) != lists else { return }
        let before = next.seerrListsOnSearch
        next.seerrListsOnSearch = lists.preferences
        do {
            try await save(next)
        } catch {
            if devicePreferences?.seerrListsOnSearch == lists.preferences { devicePreferences?.seerrListsOnSearch = before }
            throw error
        }
    }
}

/// The Seerr lists of an iPhone's Search tab, before a search (GLOSSARY: Seerr list): whether it
/// shows them, and the ones it unchecked, the genres, the studios and the networks among them. One it never unchecked shows: a
/// list new in Seerr does.
struct SeerrListsOnSearch: Equatable {
    var shown = true
    /// The lists unchecked, by id, and the rows of genres and of logos.
    var unchecked: Set<String> = []

    init(shown: Bool = true, unchecked: Set<String> = []) {
        self.shown = shown
        self.unchecked = unchecked
    }

    /// From the iPhone's preferences: shown, every one, when they say nothing.
    init(_ preferences: Components.Schemas.SeerrListsOnSearch?) {
        self.init(shown: preferences?.shown ?? true, unchecked: Set(preferences?.unchecked ?? []))
    }

    func isChecked(_ id: String) -> Bool { !unchecked.contains(id) }

    /// The lists, or the rows of genres or of logos, the Search tab shows, in their order: none while they are hidden.
    func rows<Row: Identifiable<String>>(of rows: [Row]) -> [Row] { shown ? rows.filter { isChecked($0.id) } : [] }

    /// Shown made hidden, hidden made shown.
    func toggled() -> SeerrListsOnSearch { SeerrListsOnSearch(shown: !shown, unchecked: unchecked) }

    /// With a list, or a row of logos, checked or not.
    func checking(_ id: String, _ checked: Bool) -> SeerrListsOnSearch {
        SeerrListsOnSearch(shown: shown, unchecked: checked ? unchecked.subtracting([id]) : unchecked.union([id]))
    }

    /// As the preferences keep it: the unchecked ones by id, sorted.
    var preferences: Components.Schemas.SeerrListsOnSearch { .init(shown: shown, unchecked: unchecked.sorted()) }
}
