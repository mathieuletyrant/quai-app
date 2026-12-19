import Charts
import SwiftUI

typealias TrackerRatio = Components.Schemas.TrackerRatio

/// Trackers: each tracker's ratio over time, with its upload and download (GLOSSARY: Ratio
/// readings), a card per tracker followed; then Prowlarr's other indexers. Each with its indexer's
/// state, the failing ones first, else in Prowlarr's order.
struct TrackersView: View {
    @Environment(Connection.self) private var connection
    @State private var period: StoragePeriod = .month

    private var trackers: [TrackerRatio] { connection.trackers?.ratios ?? [] }
    private var hasOthers: Bool { connection.trackers?.others.isEmpty == false }
    /// The period of the ratios shown: the last answer's, until the next one replaces it.
    private var shownPeriod: StoragePeriod {
        connection.trackers.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Trackers", subtitle: connection.trackers?.subtitle()) { ProwlarrButton() }
        } content: {
            if !trackers.isEmpty {
                SegmentedPicker(title: "Period", selection: $period, options: StoragePeriod.allCases, label: \.title)
            }
            if let error = connection.trackersError {
                MessageTile.failure("Can't read the trackers", error)
            }
            if connection.awaits(connection.trackers, failure: connection.trackersError) {
                ScreenLoading()
            } else if connection.trackers != nil, trackers.isEmpty, !hasOthers {
                MessageTile(
                    title: "No tracker followed",
                    message: "Set a tracker's key in Quai Home's console, Trackers.",
                    systemImage: "arrow.up.arrow.down",
                    color: Palette.accent
                )
            }
            ForEach(trackers) { tracker in
                TrackerCard(tracker: tracker, period: shownPeriod)
            }
            if let shown = connection.trackers, hasOthers {
                OtherIndexersSection(trackers: shown)
            }
        }
        .task(id: period) { await connection.loadTrackers(period) }
        // Prowlarr's site, when the Home hasn't read the services yet.
        .task { if connection.services == nil { await connection.loadServices() } }
        .refreshable { await connection.loadTrackers(period) }
    }
}
