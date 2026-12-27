import Foundation
import OpenAPIRuntime

// The Seerr lists (GLOSSARY: Seerr list): the lists of titles Seerr's Discover page has, on the Home and the Search tab.
extension Connection {
    /// Whether this Quai Home reads Seerr's lists, and keeps the tiles an iPhone shows extra large:
    /// one from before has no list, and would drop that size at the next read.
    var readsSeerrLists: Bool { WhatsNew.home(health?.version, has: WhatsNew.seerrListsHome) }

    /// The home's Seerr lists, each with its first titles: Quai Home keeps what Seerr lists for an
    /// hour, so served at once. `now` (a pull) has Seerr read anew. Not asked of a Quai Home from
    /// before them: its version is read first, when the app just opened.
    func loadSeerrLists(now: Bool = false) async {
        if health == nil { await loadHealth() }
        guard readsSeerrLists else { return }
        await read(\.seerrLists) {
            try await $0.listSeerrLists(query: .init(read: now ? .now : nil)).ok.body.json
        }
    }

    /// One of the home's Seerr lists, by its id; nil once Seerr no longer has it.
    func seerrList(_ id: String) -> SeerrList? { seerrLists?.items.first { $0.id == id } }

    /// A Seerr list's next titles: its page `page`, from 2.
    func seerrListPage(of id: String, page: Int) async throws -> Components.Schemas.SeerrListPage {
        try await reading { try await $0.getSeerrListPage(path: .init(id: id), query: .init(page: String(page))).ok.body.json }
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
/// shows them, and the ones it unchecked. A list it never unchecked shows: one new in Seerr does.
struct SeerrListsOnSearch: Equatable {
    var shown = true
    /// The lists unchecked, by id.
    var unchecked: Set<String> = []

    init(shown: Bool = true, unchecked: Set<String> = []) {
        self.shown = shown
        self.unchecked = unchecked
    }

    /// From the iPhone's preferences: shown, every one, when they say nothing.
    init(_ preferences: Components.Schemas.SeerrListsOnSearch?) {
        self.init(shown: preferences?.shown ?? true, unchecked: Set(preferences?.unchecked ?? []))
    }

    func isChecked(_ list: SeerrList) -> Bool { !unchecked.contains(list.id) }

    /// The lists the Search tab shows as rows, in Seerr's order: none while they are hidden.
    func rows(of lists: [SeerrList]) -> [SeerrList] { shown ? lists.filter(isChecked) : [] }

    /// Shown made hidden, hidden made shown.
    func toggled() -> SeerrListsOnSearch { SeerrListsOnSearch(shown: !shown, unchecked: unchecked) }

    /// With a list checked or not.
    func checking(_ list: SeerrList, _ checked: Bool) -> SeerrListsOnSearch {
        SeerrListsOnSearch(shown: shown, unchecked: checked ? unchecked.subtracting([list.id]) : unchecked.union([list.id]))
    }

    /// As the preferences keep it: the unchecked ones by id, sorted.
    var preferences: Components.Schemas.SeerrListsOnSearch { .init(shown: shown, unchecked: unchecked.sorted()) }
}
