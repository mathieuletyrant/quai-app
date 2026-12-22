import Foundation
import OpenAPIRuntime

// To fix: the problems Quai Home finds, and what each card does about one.
extension Connection {
    /// The To fix list, as Quai Home last worked it out (every 2 minutes, and after each action);
    /// `now` (a pull) has it worked out again, every service read anew.
    func loadFixes(now: Bool = false) async {
        await read(\.fixes) {
            try await $0.listFixes(query: .init(read: now ? .now : nil, unavailable: .since, library: .id)).ok.body.json
        }
    }

    /// Reads the kinds the home watches again, kept in `fixSettings`; a save made meanwhile wins.
    func loadFixSettings() async throws {
        let read = try await fixSettingsSave.read { try await reading { try await $0.getFixSettings().ok.body.json } }
        if let read { fixSettings = read }
    }

    /// Saves the kinds the home watches, for every iPhone: shown at once, the To fix list read again after. Not
    /// saved, what the home has is shown again.
    func saveFixSettings(_ settings: Components.Schemas.FixSettings) async throws {
        fixSettings = settings
        do {
            try await fixSettingsSave.save { _ = try await self.requiredClient().saveFixSettings(body: .json(settings)).ok }
        } catch {
            try? await loadFixSettings()
            throw error
        }
        await loadFixes()
    }

    /// Takes the download out of the queue and the download client; `blocklist` also bans the release.
    func removeDownload(_ fix: Components.Schemas.Fix, blocklist: Bool) async throws {
        _ = try await requiredClient().removeDownload(path: .init(id: fix.id), body: .json(.init(blocklist: blocklist))).noContent
        await didFix(fix)
    }

    /// What Import anyway would import: the files, why they were refused, the episodes to choose from.
    func importPreview(_ fix: Components.Schemas.Fix) async throws -> Components.Schemas.ImportPreview {
        try await requiredClient().previewImport(path: .init(id: fix.id)).ok.body.json
    }

    /// Imports the download's files as matched, or as the episodes chosen (file → episode ids).
    func importDownload(_ fix: Components.Schemas.Fix, episodes: [String: Int]) async throws {
        let assignments = episodes.map { Components.Schemas.EpisodeAssignment(file: $0.key, episodeIds: [$0.value]) }
        _ = try await requiredClient().importDownload(path: .init(id: fix.id), body: .json(.init(assignments: assignments))).noContent
        await didFix(fix)
    }

    /// Protects the title in Reclaimerr, excludes it from Maintainerr's rules, or spares the download in Cleanuparr's queue cleaner, for good.
    func keep(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().keepTitle(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Monitors the movie, or the series' seasons chosen, and searches for them.
    func monitor(_ fix: Components.Schemas.Fix, seasons: [Int]?) async throws {
        _ = try await requiredClient().monitorTitle(path: .init(id: fix.id), body: .json(.init(seasons: seasons))).noContent
        await didFix(fix)
    }

    /// Deletes the movie or the series from Radarr or Sonarr; its files stay on disk. For a home whose Quai
    /// doesn't give the fix its library id.
    func deleteTitle(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().deleteTitle(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Lets the deletion or the removal happen, or the movie stay not monitored: Quai stops showing it.
    func letGo(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().letGoFix(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Low ratio: disables the tracker's indexer in Prowlarr; the Trackers tile shows it disabled.
    func disable(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().disableTracker(path: .init(id: fix.id)).noContent
        await didFix(fix)
        await loadTrackersTile()
    }

    /// Ratio back: enables the tracker's indexer in Prowlarr again.
    func enable(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().enableTracker(path: .init(id: fix.id)).noContent
        await didFix(fix)
        await loadTrackersTile()
    }

    /// Hides the fix until a release is grabbed (`days` nil), or for some days.
    func ignoreAndWait(_ fix: Components.Schemas.Fix, days: Int?) async throws {
        _ = try await requiredClient().ignoreAndWaitFix(path: .init(id: fix.id), body: .json(.init(days: days))).noContent
        await didFix(fix)
    }

    /// An interactive search for what a No source fix misses.
    func interactiveSearch(for fix: Components.Schemas.Fix) -> InteractiveSearch {
        InteractiveSearch(id: fix.id, title: fix.title, serviceName: fix.serviceName, search: {
            try await self.requiredClient().searchReleases(path: .init(id: fix.id)).ok.body.json
        }, grab: { release in
            _ = try await self.requiredClient().grabRelease(path: .init(id: fix.id), body: .json(release.grab)).noContent
            await self.didFix(fix)
        })
    }

    /// Drops the fixed problem at once, then reads the list again.
    private func didFix(_ fix: Components.Schemas.Fix) async {
        if let current = fixes {
            // Kept after it was let go: off the list let go, and no longer hidden.
            let wasLetGo = current.letGo?.contains { $0.id == fix.id } == true
            fixes = .init(
                items: current.items.filter { $0.id != fix.id },
                hidden: wasLetGo ? max(current.hidden - 1, 0) : current.hidden,
                letGo: current.letGo?.filter { $0.id != fix.id },
                unavailable: current.unavailable,
                unavailableSince: current.unavailableSince
            )
        }
        await loadFixes()
    }
}
