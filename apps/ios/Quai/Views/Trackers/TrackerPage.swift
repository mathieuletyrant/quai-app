import SwiftUI

/// A tracker's page, opened from its line on Trackers: its card (its ratio's chart with each
/// download marked under the curve, its bonus points, what its state calls for), the day of the
/// download picked with what each of that day's did to the ratio, the downloads that lowered it
/// most, then every download of the period by standing (GLOSSARY: Tracker downloads, Standing,
/// Ratio effect). A private indexer Quai reads no ratio of has its downloads alone.
struct TrackerPage: View {
    /// The line's id: the page shows the latest answer's.
    let id: String
    @Binding var period: StoragePeriod
    @Environment(Connection.self) private var connection
    /// The download picked, by its hash: on the chart, in a list.
    @State private var picked: String?
    @State private var standing = DownloadStanding.belowOne

    private var entry: TrackerEntry? { connection.trackers?.entry(id) }
    private var downloads: [TrackerDownload] { entry?.downloads ?? [] }
    private var shownPeriod: StoragePeriod {
        connection.trackers.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    /// The one picked, else the one that lowered the ratio most, else the newest.
    private var day: TrackerDownload? {
        downloads.first { $0.hash == picked } ?? downloads.loweredMost(1).first ?? downloads.first
    }

    var body: some View {
        Screen {
            ScreenHeader(title: entry?.name ?? "", subtitle: entry?.ratio?.lastReadLine)
        } content: {
            PeriodMenu(period: $period)
            if let tracker = entry?.ratio {
                TrackerCard(tracker: tracker, period: shownPeriod, downloads: downloads, picked: $picked)
            }
            if let entry {
                if entry.downloads == nil {
                    MessageTile(
                        title: "Downloads not counted",
                        message: "A download client didn't answer.",
                        systemImage: "arrow.down.to.line",
                        color: Palette.secondaryText
                    )
                } else if downloads.isEmpty {
                    MessageTile(title: "No download", message: shownPeriod.lastTitle, systemImage: "arrow.down.to.line")
                } else {
                    if let day { DownloadDay(download: day, downloads: downloads, tracker: entry.ratio) }
                    LoweredMost(downloads: downloads, picked: $picked)
                    DownloadsByStanding(downloads: downloads, standing: $standing)
                }
            } else {
                ScreenLoading()
            }
        }
        // Trackers' own reload is off screen while the page is pushed: a period picked here is read here.
        .task(id: period) {
            if connection.trackers?.period.rawValue != period.rawValue { await connection.loadTrackers(period) }
        }
        .refreshable { await connection.loadTrackers(period) }
    }
}

/// The day of the download picked: how the ratio moved that day, and each of the day's downloads
/// with what it did to it.
private struct DownloadDay: View {
    let download: TrackerDownload
    let downloads: [TrackerDownload]
    let tracker: TrackerRatio?

    private var change: Double? { tracker?.change(onDayOf: download.date) }

    var body: some View {
        GroupedSection {
            HStack {
                Text(download.date.day())
                    .font(QuaiFont.bodyEmphasized)
                Spacer(minLength: 8)
                if let change {
                    Text(RatioEffect.text(change))
                        .font(QuaiFont.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(change < 0 ? Palette.toFix : Palette.ok)
                        .accessibilityLabel("Ratio \(RatioEffect.text(change)) that day")
                }
            }
            .padding(.horizontal, 14)
            .rowHeight(48)
            ForEach(downloads.sameDay(as: download)) { each in
                DownloadLine(download: each, value: each.effectText() ?? each.ratioText(), valueColor: each.ratioEffect == nil ? each.standing.color : Palette.toFix)
            }
        }
    }
}

/// The downloads that lowered the ratio most, most first; tapped, the chart picks its day.
private struct LoweredMost: View {
    let downloads: [TrackerDownload]
    @Binding var picked: String?

    var body: some View {
        let lowered = downloads.loweredMost()
        if !lowered.isEmpty {
            GroupedSection(header: "Lowered the ratio most") {
                ForEach(lowered) { download in
                    Button { picked = download.hash } label: {
                        DownloadLine(download: download, value: download.effectText() ?? "", valueColor: Palette.toFix)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(picked == download.hash ? .isSelected : [])
                }
            }
        }
    }
}

/// Every download of the period, one standing at a time: below 1 first, with how many each holds.
private struct DownloadsByStanding: View {
    let downloads: [TrackerDownload]
    @Binding var standing: DownloadStanding

    private let standings: [DownloadStanding] = [.belowOne, .oneOrMore, .free]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SegmentedPicker(title: "Downloads", selection: $standing, options: standings) {
                "\($0.label) (\(downloads.of($0).count))"
            }
            let shown = downloads.of(standing)
            if shown.isEmpty {
                Text("None")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .padding(.horizontal, 4)
            } else {
                GroupedSection {
                    ForEach(shown) { download in
                        DownloadLine(download: download, value: download.ratioText(), valueColor: download.standing.color, showsBar: true)
                    }
                }
            }
        }
    }
}

/// A download: its name, when, its size and what it sent; at its end a figure (its ratio, or what
/// it did to the tracker's), and under it, for its ratio, a bar filled up to 1.
private struct DownloadLine: View {
    let download: TrackerDownload
    let value: String
    let valueColor: Color
    var showsBar = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(download.name)
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(download.caption())
                        .font(QuaiFont.caption.monospacedDigit())
                        .foregroundStyle(Palette.secondaryText)
                }
                Spacer(minLength: 8)
                Text(value)
                    .font(QuaiFont.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(valueColor)
            }
            if showsBar {
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Palette.separator)
                        Capsule()
                            .fill(download.standing.color)
                            .frame(width: geometry.size.width * min(download.ratio ?? 1, 1))
                    }
                }
                .frame(height: 4)
                .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
