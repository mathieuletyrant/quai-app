import Foundation
import OpenAPIRuntime

// The Library and a title's page: its files, torrents and subtitles, its searches, its deletion.
extension Connection {
    /// The library, read again. Quai Home is told which one this iPhone holds (its `version`): while
    /// it is still that one, nothing is sent again, and a large library costs a few bytes.
    /// `now` (a pull to refresh) has Quai Home read Radarr and Sonarr anew.
    func loadLibrary(now: Bool = false) async {
        // The library of the last launch is the one held.
        await showLastRead()
        let held = library
        await read(\.library) { client in
            let answer = try await client.getLibrary(query: .init(unless: held?.version, read: now ? .now : nil))
            // Still the library held: nothing came. Any other answer is read once, never asked twice.
            if let held, case .notModified = answer { return held }
            var read = try answer.ok.body.json
            // The same titles (only the disk's free space moved): the list held, so what was worked out from it is
            // found the same at once, not title by title at each drawing.
            if let held, held.items == read.items { read.items = held.items }
            return read
        }
    }

    /// The titles whose files arrived lately. None from a Quai Home before them: it has no such tile.
    func loadDownloaded() async {
        await read(\.downloaded) { client in
            do {
                return try await client.getDownloaded().ok.body.json
            } catch where error.isUnknownRoute {
                return .init(items: [], unavailable: [])
            }
        }
    }

    /// A title's page beyond its library row: a movie's file, a series' seasons. Read each time it opens.
    func titleDetail(_ item: LibraryItem) async throws -> Components.Schemas.TitleDetail {
        try await reading { try await $0.getTitle(path: .init(id: item.id)).ok.body.json }
    }

    /// The torrents seeding the files a title has now; nil from a Quai Home before them.
    func titleTorrents(_ item: LibraryItem) async throws -> Components.Schemas.TitleTorrents? {
        do {
            return try await reading { try await $0.getTitleTorrents(path: .init(id: item.id)).ok.body.json }
        } catch ConnectionError.server(404) {
            return nil
        }
    }

    /// A title's subtitles, with those Bazarr keeps beside its files; nil from a home without Bazarr, or
    /// a Quai Home before them.
    func titleSubtitles(_ item: LibraryItem) async throws -> Components.Schemas.TitleSubtitles? {
        do {
            return try await reading { try await $0.getTitleSubtitles(path: .init(id: item.id)).ok.body.json }
        } catch ConnectionError.server(404) {
            return nil
        }
    }

    /// Search subtitles: Bazarr looks for those a movie, or one season (its id), misses.
    func searchSubtitles(_ id: String) async throws {
        _ = try await requiredClient().searchTitleSubtitles(path: .init(id: id)).noContent
    }

    /// Search now: Radarr or Sonarr looks for what the title, or one season (its id), misses.
    func searchNow(_ id: String) async throws {
        _ = try await requiredClient().searchTitle(path: .init(id: id)).noContent
    }

    /// An interactive search for what a title's page offers it for: the movie, a season or an episode, by its library id,
    /// for what it misses or to replace its file.
    func interactiveSearch(_ id: String, title: String, in item: LibraryItem) -> InteractiveSearch {
        InteractiveSearch(id: id, title: title, serviceName: item.serviceName, search: {
            try await self.requiredClient().searchTitleReleases(path: .init(id: id)).ok.body.json
        }, grab: { release in
            _ = try await self.requiredClient().grabTitleRelease(path: .init(id: id), body: .json(release)).noContent
            // Its No source is gone from the list.
            self.rereadLists()
        })
    }

    /// Monitor, the button a Quai Home older than the Monitor switch still has: a not monitored title monitored
    /// and searched for.
    func monitor(_ item: LibraryItem) async throws {
        _ = try await requiredClient().monitorLibraryTitle(path: .init(id: item.id)).noContent
        rereadLists()
    }

    /// A Monitor switch of the Title page, by the id of what it is for (the title, a season, an episode): Radarr
    /// or Sonarr monitors it or stops, nothing searched.
    func setMonitored(_ id: String, _ monitored: Bool) async throws {
        _ = try await requiredClient()
            .setTitleMonitored(path: .init(id: id), body: .json(.init(monitored: monitored))).noContent
        rereadLists()
    }

    /// The library and To fix after an action on a title, read behind it: the action is done once its service
    /// answered, not once both lists were read.
    private func rereadLists() {
        Task {
            async let library: Void = loadLibrary()
            async let fixes: Void = loadFixes()
            _ = await (library, fixes)
        }
    }

    /// A series' Next seasons switch: Sonarr monitors its seasons to come or stops, nothing else changed.
    func setNextSeasons(_ id: String, _ monitored: Bool) async throws {
        _ = try await requiredClient()
            .setTitleNextSeasons(path: .init(id: id), body: .json(.init(monitored: monitored))).noContent
    }

    /// Edit: a title's quality profile, folder (its files moved there), tags or series type, changed in Radarr or Sonarr.
    func editTitle(_ id: String, _ edit: Components.Schemas.EditTitle) async throws {
        _ = try await requiredClient().editTitle(path: .init(id: id), body: .json(edit)).noContent
    }

    /// Monitor, as above for an older Quai Home, for one season Sonarr doesn't monitor (`series:<id>:s<n>`).
    func monitorSeason(_ id: String) async throws {
        _ = try await requiredClient().monitorLibraryTitle(path: .init(id: id)).noContent
        rereadLists()
    }

    /// What deleting a title, or one season, would take, read anew for its confirmation.
    func titleDeletion(_ id: String) async throws -> Components.Schemas.TitleDeletion {
        try await reading { try await $0.getTitleDeletion(path: .init(id: id)).ok.body.json }
    }

    /// Temporary (docs/temporary-code.md): whether this Quai Home can leave a deleted title in Seerr. One from before takes it out whatever is asked.
    var keepsDeletedInSeerr: Bool { WhatsNew.home(health?.version, has: WhatsNew.keepInSeerrHome) }

    /// Deletes a title, or one season, with its files, and those torrents; or only a series' files, kept in Sonarr for its next seasons.
    /// `keepInSeerr`: it stays in Seerr with its requests.
    func deleteTitle(_ id: String, torrents: [String], keepForNextSeasons: Bool, keepInSeerr: Bool) async throws -> Components.Schemas.TitleDeleted {
        let outcome = try await requiredClient()
            .deleteLibraryTitle(path: .init(id: id), body: .json(.init(torrents: torrents, keepForNextSeasons: keepForNextSeasons, keepInSeerr: keepInSeerr)))
            .ok.body.json
        // Deleted, it leaves the library with its page; the rest is read behind.
        if !keepForNextSeasons, var read = library {
            read.items.removeAll { $0.id == id }
            // No longer the library Quai Home gave: read whole next time.
            read.version = nil
            library = read
        }
        rereadLists()
        return outcome
    }
}
