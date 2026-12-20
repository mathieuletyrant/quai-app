import Charts
import SwiftUI

typealias TrackerRatio = Components.Schemas.TrackerRatio

/// Trackers: one measure at a time for every tracker, Downloads first (GLOSSARY: Tracker
/// downloads), then its ratio or its bonus points (GLOSSARY: Ratio readings), each line with its
/// indexer's state and opening its page; then Prowlarr's other indexers. The period is a menu
/// under the title, so the measures keep the one row of tabs.
struct TrackersView: View {
    @Environment(Connection.self) private var connection
    @State private var period: StoragePeriod = .month
    @State private var measure = TrackersMeasure.downloads

    private var shown: Components.Schemas.Trackers? { connection.trackers }
    private var entries: [TrackerEntry] { shown?.entries ?? [] }
    private var hasOthers: Bool { shown?.othersWithoutDownloads.isEmpty == false }
    /// The period of the lines shown: the last answer's, until the next one replaces it.
    private var shownPeriod: StoragePeriod {
        shown.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    /// The measure picked, while it has something to say; else the first that has.
    private var shownMeasure: TrackersMeasure {
        let measures = shown?.measures ?? []
        return measures.contains(measure) ? measure : measures.first ?? .ratio
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Trackers", subtitle: shown?.subtitle()) { ProwlarrButton() }
        } content: {
            if !entries.isEmpty {
                PeriodMenu(period: $period)
                if let measures = shown?.measures, measures.count > 1 {
                    SegmentedPicker(title: "Show", selection: $measure, options: measures, label: \.title)
                }
            }
            if let error = connection.trackersError {
                MessageTile.failure("Can't read the trackers", error)
            }
            if connection.awaits(connection.trackers, failure: connection.trackersError) {
                ScreenLoading()
            } else if shown != nil, entries.isEmpty, !hasOthers {
                MessageTile(
                    title: "No tracker followed",
                    message: "Set a tracker's key in Quai Home's console, Trackers.",
                    systemImage: "arrow.up.arrow.down",
                    color: Palette.accent
                )
            }
            if !entries.isEmpty {
                TrackerLines(entries: entries, measure: shownMeasure, period: shownPeriod, choose: $period)
            }
            if let shown, hasOthers {
                OtherIndexersSection(trackers: shown)
            }
        }
        .task(id: period) { await connection.loadTrackers(period) }
        // Prowlarr's site, when the Home hasn't read the services yet.
        .task { if connection.services == nil { await connection.loadServices() } }
        .refreshable { await connection.loadTrackers(period) }
    }
}

extension StoragePeriod {
    /// Under a title, opening the period's menu: "Last 30 days".
    var lastTitle: String {
        switch self {
        case .week: "Last 7 days"
        case .month: "Last 30 days"
        case .year: "Last year"
        case .all: "Since the first reading"
        }
    }

    /// In the period's menu: "30 days".
    var menuTitle: String {
        switch self {
        case .week: "7 days"
        case .month: "30 days"
        case .year: "Year"
        case .all: "All"
        }
    }
}

/// The period a screen shows, as a menu under its title: "Last 30 days ⌄". A choice of one kind
/// that leaves the screen's one row of tabs to what it shows.
struct PeriodMenu: View {
    @Binding var period: StoragePeriod

    var body: some View {
        Menu {
            Picker("Period", selection: $period) {
                ForEach(StoragePeriod.allCases) { Text($0.menuTitle).tag($0) }
            }
        } label: {
            HStack(spacing: 5) {
                Text(period.lastTitle)
                Image(systemName: "chevron.down").font(.system(.caption, weight: .bold))
            }
            .font(QuaiFont.subheadline.weight(.medium))
            .foregroundStyle(Palette.accent)
            .padding(.horizontal, 4)
            .frame(minHeight: 32)
        }
        .accessibilityLabel("Period")
        .accessibilityValue(period.lastTitle)
    }
}

/// The screen's lines, one card: each tracker's measure, a tap opening its page. Downloads have
/// their colors' legend over them.
private struct TrackerLines: View {
    let entries: [TrackerEntry]
    let measure: TrackersMeasure
    let period: StoragePeriod
    @Binding var choose: StoragePeriod

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            GroupedSection {
                ForEach(entries) { entry in
                    NavigationLink {
                        TrackerPage(id: entry.id, period: $choose)
                    } label: {
                        TrackerLine(entry: entry, measure: measure, period: period)
                    }
                    .buttonStyle(.plain)
                }
            }
            if measure == .downloads {
                StandingLegend().padding(.horizontal, 4)
            }
        }
    }
}

/// One tracker on the screen: its state and name, then the measure picked.
private struct TrackerLine: View {
    let entry: TrackerEntry
    let measure: TrackersMeasure
    let period: StoragePeriod

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            // On one baseline: the name, the figure and its unit, the chevron.
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                // The state said by its dot's color alone; VoiceOver says it.
                HStack(spacing: 8) {
                    if let state = entry.state { IndexerDot(state: state, spoken: true) }
                    Text(entry.name)
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(entry.state?.isDisabled == true ? Palette.secondaryText : Palette.primaryText)
                        .lineLimit(1)
                    if entry.ratio?.isFreeleech == true {
                        Badge(text: "FREELEECH", fill: Palette.ok.opacity(0.16), color: Palette.ok)
                    }
                }
                Spacer(minLength: 8)
                figure
                Text(Image(systemName: "chevron.right"))
                    .font(.system(.caption, weight: .bold))
                    .foregroundStyle(Palette.tertiaryText)
            }
            if measure == .downloads, let downloads = entry.downloads, !downloads.isEmpty {
                DownloadBlocks(downloads: downloads)
                if let line = downloads.toUploadLine {
                    Text(line)
                        .font(QuaiFont.caption.weight(.semibold))
                        .foregroundStyle(downloads.toUploadBytes > 0 ? Palette.toFix : Palette.ok)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens \(entry.name)")
    }

    @ViewBuilder private var figure: some View {
        switch measure {
        case .downloads:
            if let downloads = entry.downloads {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(downloads.count.formatted())
                        .font(QuaiFont.value)
                        .monospacedDigit()
                    Text(downloads.count == 1 ? "download" : "downloads")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                }
            } else {
                none
            }
        case .ratio:
            if let tracker = entry.ratio, let ratio = tracker.ratio {
                if tracker.points.count > 1 {
                    RatioSparkline(points: tracker.points, color: tracker.change(over: period)?.isUp == true ? Palette.ok : Palette.secondaryText)
                        .frame(width: 64, height: 22)
                }
                MeasureValue(value: Format.ratio(ratio), change: tracker.change(over: period)?.amount, isUp: tracker.change(over: period)?.isUp == true)
            } else {
                none
            }
        case .bonusPoints:
            if let tracker = entry.ratio, let bonusPoints = tracker.bonusPoints {
                let earned = tracker.bonusPointsEarned.rounded()
                MeasureValue(value: Format.count(bonusPoints), change: earned > 0 ? "+\(Format.count(earned))" : nil, isUp: true, upColor: Palette.trackers)
            } else {
                none
            }
        }
    }

    /// Nothing to say of it in this measure: Quai reads no ratio of it, or no client counts its downloads.
    private var none: some View {
        Text("–").font(QuaiFont.value).foregroundStyle(Palette.tertiaryText).accessibilityLabel("None")
    }
}

/// A line's figure at its end, its change over the period under it.
private struct MeasureValue: View {
    let value: String
    let change: String?
    let isUp: Bool
    var upColor = Palette.ok

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Text(value)
                .font(QuaiFont.value)
                .monospacedDigit()
                .lineLimit(1)
            if let change, !change.isEmpty {
                Text(change)
                    .font(QuaiFont.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(isUp ? upColor : Palette.secondaryText)
            }
        }
        .frame(minWidth: 56, alignment: .trailing)
    }
}
