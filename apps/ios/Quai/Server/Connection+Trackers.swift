import Foundation
import OpenAPIRuntime

// Trackers: the ratios, and the indexers in Prowlarr.
extension Connection {
    /// The Trackers screen's ratios over a period: shown until the next period's answer replaces them.
    /// An answer for a period no longer asked is dropped, as a cancelled read is. `now` (a pull):
    /// Quai Home reads Prowlarr's indexers, the downloads and each ratio again.
    func loadTrackers(_ period: StoragePeriod, now: Bool = false) async {
        trackersPeriod = period
        await read(\.trackers) {
            let trackers = try await $0.getTrackers(query: .init(period: period.api, read: now ? .now : nil)).ok.body.json
            if period != trackersPeriod { throw CancellationError() }
            return trackers
        }
    }

    /// After an action on an indexer: the screen over its period, and the tile.
    private func reloadTrackers() async {
        async let screen: Void = loadTrackers(trackersPeriod)
        async let tile: Void = loadTrackersTile()
        _ = await (screen, tile)
    }

    /// Enables a disabled tracker's indexer in Prowlarr, whatever its ratio, then reads the
    /// trackers again and the To fix list (its Ratio back goes).
    func enableIndexer(of tracker: Components.Schemas.TrackerRatio) async throws {
        _ = try await requiredClient().enableTrackerIndexer(path: .init(tracker: tracker.tracker)).noContent
        async let trackers: Void = reloadTrackers()
        async let fixes: Void = loadFixes()
        _ = await (trackers, fixes)
    }

    /// Prowlarr's ids are whole numbers: "7", not "7.0".
    private static func pathId(_ id: Double) -> String { String(Int(id)) }

    /// Enables one of the other indexers in Prowlarr, then reads the trackers again.
    func enable(_ indexer: Components.Schemas.OtherIndexer) async throws {
        _ = try await requiredClient().enableIndexer(path: .init(id: Self.pathId(indexer.id))).noContent
        await reloadTrackers()
    }

    /// Prowlarr tests its indexers again, as on the alerts; throws why when this one still fails. One
    /// that passes is no longer left out, and its alert goes.
    func testIndexerAgain(_ id: Double) async throws {
        do {
            _ = try await requiredClient().testIndexerAgain(path: .init(id: Self.pathId(id))).noContent
        } catch {
            // Another indexer may have passed: read again, without holding back why this one didn't.
            Task { await reloadTested() }
            throw error
        }
        await reloadTested()
    }

    private func reloadTested() async {
        async let trackers: Void = reloadTrackers()
        async let alerts: Void = loadAlerts()
        _ = await (trackers, alerts)
    }

    /// The Home's tile: the ratios over its week, and every indexer's state. `now` (a pull): read again, as the screen's are.
    func loadTrackersTile(now: Bool = false) async {
        await read(\.trackersTile) {
            try await $0.getTrackers(query: .init(period: TrackersTile.period.api, read: now ? .now : nil)).ok.body.json
        }
    }
}
