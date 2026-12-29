import Foundation
import OpenAPIRuntime

// What each tab reads when it opens.
extension Connection {
    /// Reads again what a tab shows, each time it opens and each time the app comes back to the
    /// front on it: a status changed elsewhere shows without pulling. The reads run together;
    /// `now` (a pull) has the worked-out lists worked out again.
    func reload(_ tab: AppTab, now: Bool = false) async {
        guard isPaired else { return }
        // The Home's tiles as last read say what to read.
        await showLastRead()
        await withDiscardingTaskGroup { group in
            for read in tab.reads {
                group.addTask { await self.load(read, now: now) }
            }
            // The disk's last 7 days, only for the tile that draws them. An iPhone whose Home isn't read yet: the Home asks once it is.
            if tab == .home, homeLayout.isOn(.storageTrend) {
                group.addTask { await self.loadStorageWeek() }
            }
            // For you's ideas, only for its tile: off the Home until this iPhone adds it.
            if tab == .home, homeLayout.isOn(.forYou) {
                group.addTask { await self.loadSuggestions(now: now) }
            }
            // What Spotarr found, only for its tile.
            if tab == .home, HomeTile.spotted.views.contains(where: homeLayout.isOn) {
                group.addTask { await self.loadSpottedForHome() }
            }
        }
    }

    private func load(_ read: TabRead, now: Bool) async {
        switch read {
        case .fixes: await loadFixes(now: now)
        case .homeTiles: await loadPreferences()
        case .requests: await loadRequests(now: now)
        case .seerrLists, .seerrGenres: await loadSeerr(read, now: now)
        case .upcoming: await loadUpcoming(now: now)
        case .library, .downloaded: await loadTitles(read, now: now)
        case .journal: await loadJournal()
        case .services: await loadServices(now: now)
        case .trackers: await loadTrackersTile(now: now)
        case .seedingOnly: await loadSeedingOnly()
        }
    }

    /// Seerr's lists, or the genres of its Discover page.
    private func loadSeerr(_ read: TabRead, now: Bool) async {
        if read == .seerrGenres { await loadSeerrGenresShown() } else { await loadSeerrLists(now: now) }
    }

    /// The library's titles, or those of them that arrived lately.
    private func loadTitles(_ read: TabRead, now: Bool) async {
        if read == .downloaded { await loadDownloaded() } else { await loadLibrary(now: now) }
    }

    /// A read that hasn't answered yet: no value, no failure of its own, and the server not out of
    /// reach (that is an answer too: the dot says it), so its screen still shows it loading.
    func awaits(_ value: KeyPath<Connection, (some Any)?>) -> Bool {
        Self.awaits(hasValue: self[keyPath: value] != nil, failure: failure(of: value), serverError: lastError)
    }

    static func awaits(hasValue: Bool, failure: String?, serverError: String?) -> Bool {
        !hasValue && failure == nil && serverError == nil
    }
}

/// What a tab shows, read each time it opens.
enum TabRead: Equatable {
    case fixes, homeTiles, requests, seerrLists, seerrGenres, upcoming, library, downloaded, journal, services, trackers, seedingOnly
}

extension AppTab {
    /// Run together; Settings reads on demand, and Search what is typed.
    var reads: [TabRead] {
        switch self {
        // What only seeds, for the large Storage tile's line: the list Quai Home keeps, served at once.
        case .home: [.fixes, .homeTiles, .requests, .seerrLists, .upcoming, .library, .downloaded, .services, .trackers, .seedingOnly]
        case .library: [.library]
        // The library: a running activity shows its title's poster and opens its page.
        case .activity: [.journal, .library]
        case .search: [.seerrLists, .seerrGenres]
        case .settings: []
        }
    }
}
