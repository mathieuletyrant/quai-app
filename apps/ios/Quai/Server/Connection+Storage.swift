import Foundation
import OpenAPIRuntime

// Storage: the disks over a period, and Free up space.
extension Connection {
    /// The Storage screen's disks over a period: shown until the next period's answer replaces them.
    /// The Home's tile follows, so it never says another free space than the screen it opens.
    func loadStorage(_ period: StoragePeriod) async {
        await read(\.storage) {
            let storage = try await $0.getStorage(query: .init(period: period.api, marks: .withFreeUpSpace)).ok.body.json
            if let fullest = storage.fullestNow { library?.disk = fullest }
            return storage
        }
    }

    /// The disks over the last 7 days, for the Storage tile shown as its trend; its free space follows, as with the screen's.
    func loadStorageWeek() async {
        await read(\.storageWeek) {
            let storage = try await $0.getStorage(query: .init(period: StoragePeriod.week.api, marks: .withFreeUpSpace)).ok.body.json
            if let fullest = storage.fullestNow { library?.disk = fullest }
            return storage
        }
    }

    /// The disks over a period, without touching what the Storage screen shows (its All marks).
    func storage(_ period: StoragePeriod) async throws -> Components.Schemas.Storage {
        try await reading { try await $0.getStorage(query: .init(period: period.api, marks: .withFreeUpSpace)).ok.body.json }
    }

    /// The titles no longer in the library whose torrents only seed, with their posters and seed
    /// times: the large Storage tile's line, Storage's row and its sheet. Quai Home works the list out when it is read and keeps it 15 minutes;
    /// `now` (a pull) works it out again.
    func loadSeedingOnly(now: Bool = false) async {
        await read(\.seedingOnly) {
            try await $0.getSeedingOnly(query: .init(with: .posters, read: now ? .now : nil, checked: .at, unavailable: .since, seed: .time)).ok.body.json
        }
    }

    /// Takes the titles chosen out of the download client, their files with them; then reads the list again.
    /// One that left the list since it was read refuses them all: read again too, so that the next try is without it.
    func removeSeedingOnly(_ ids: [String]) async throws -> Components.Schemas.SpaceFreed {
        do {
            let freed = try await requiredClient().removeSeedingOnly(body: .json(.init(ids: ids))).ok.body.json
            await loadSeedingOnly()
            return freed
        } catch where error.quaiError as? ConnectionError == .gone {
            await loadSeedingOnly(now: true)
            throw ConnectionError.refused(String(localized: "A title left the list in the meantime, so nothing was removed. The list is up to date now: try again."))
        }
    }
}
