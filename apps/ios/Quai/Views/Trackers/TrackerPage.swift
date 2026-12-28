import SwiftUI

/// A tracker's page, opened from its line on Trackers: its card (its ratio's chart with each
/// download marked under the curve, its bonus points, what its state calls for), then its downloads
/// of the period in one list, by standing, those that cost the ratio most first (GLOSSARY: Tracker
/// downloads, Standing, Ratio effect). A mark tapped on the chart picks its download in the list.
/// A private indexer Quai reads no ratio of has its downloads alone, under what its state calls for.
struct TrackerPage: View {
    /// The line's id: the page shows the latest answer's.
    let id: String
    @Binding var period: StoragePeriod
    @Environment(Connection.self) private var connection
    /// The download picked, by its hash: on the chart, in a list.
    @State private var picked: String?
    @State private var standing = DownloadStanding.owing

    /// `picked`: a download picked from the start.
    init(id: String, period: Binding<StoragePeriod>, picked: String? = nil) {
        self.id = id
        _period = period
        _picked = State(initialValue: picked)
    }

    private var entry: TrackerEntry? { connection.trackers?.entry(id) }
    private var downloads: [TrackerDownload] { entry?.downloads ?? [] }
    private var shownPeriod: StoragePeriod {
        connection.trackers.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    var body: some View {
        Screen {
            ScreenHeader(title: entry?.name ?? "", subtitle: entry?.ratio?.lastReadLine)
        } content: {
            SegmentedPicker(title: String(localized: "Period"), selection: $period, options: StoragePeriod.allCases, label: \.title)
            if let tracker = entry?.ratio {
                TrackerCard(tracker: tracker, period: shownPeriod, downloads: downloads, picked: $picked)
            } else if let indexer = entry?.indexerToSettle {
                GroupedSection { OtherIndexerRow(indexer: indexer) }
            }
            if let entry {
                if entry.downloads == nil {
                    MessageTile(
                        title: String(localized: "Downloads not counted"),
                        message: String(localized: "A download client didn't answer."),
                        systemImage: "arrow.down.to.line",
                        color: Palette.secondaryText
                    )
                } else if downloads.isEmpty {
                    MessageTile(title: String(localized: "No download"), message: shownPeriod.lastTitle, systemImage: "arrow.down.to.line")
                } else {
                    DownloadsByStanding(downloads: downloads, standing: $standing, picked: $picked)
                }
            } else {
                ScreenLoading()
            }
        }
        // Trackers' own reload is off screen while the page is pushed: a period picked here is read here.
        .task(id: period) {
            if connection.trackers?.period.rawValue != period.rawValue { await connection.loadTrackers(period) }
        }
        .refreshable { await connection.loadTrackers(period, now: true) }
    }
}

/// Every download of the period in one list, one standing at a time, owing first: those that cost
/// the ratio most first. Only the standings that have any are tabs, and none for just one. Tapped,
/// a download is picked, its mark on the chart too; picked on the chart, the list turns to its
/// standing; another standing picked, it is let go.
private struct DownloadsByStanding: View {
    let downloads: [TrackerDownload]
    @Binding var standing: DownloadStanding
    @Binding var picked: String?

    private var shownStanding: DownloadStanding { downloads.shown(standing) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            let standings = downloads.standings
            if standings.count > 1 {
                SegmentedPicker(title: String(localized: "Downloads"), selection: $standing, options: standings) {
                    "\($0.label) (\(downloads.of($0).count))"
                }
            }
            GroupedSection {
                ForEach(downloads.of(shownStanding)) { download in
                    Button { picked = picked == download.hash ? nil : download.hash } label: {
                        DownloadLine(download: download, isPicked: picked == download.hash)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(picked == download.hash ? .isSelected : [])
                }
            }
        }
        .onChange(of: picked) { _, hash in
            if let download = downloads.first(where: { $0.hash == hash }) { standing = download.standing }
        }
        // Another standing picked by hand: the download picked isn't in its list, its mark is let go.
        .onChange(of: standing) { _, standing in
            if let download = downloads.first(where: { $0.hash == picked }), download.standing != standing { picked = nil }
        }
    }
}

/// A download: its name, when, what it took and sent; at its end what it cost the ratio, and for
/// one owing, what it still owes.
private struct DownloadLine: View {
    let download: TrackerDownload
    var isPicked = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            line
            PaidBackBar(share: download.paidBackShare, color: download.standing.color)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        // A rectangle, edge to edge: a bare style would fill a rounded shape of the row's own, and its
        // section clips it to the card's corners, whichever row it is.
        .background { Rectangle().fill(isPicked ? download.standing.color.opacity(0.14) : .clear) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var line: some View {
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
                    .oneLineUnlessLarge()
                    .accessibilityLabel(download.caption(spoken: true))
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                if let cost = download.effectText() {
                    Text(cost)
                        .font(QuaiFont.subheadline.weight(.semibold))
                        .foregroundStyle(download.standing == .owing ? Palette.toFix : Palette.secondaryText)
                }
                if download.owedBytes > 0 {
                    Text("\(Format.bytes(download.owedBytes)) owed")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.toFix)
                }
            }
            .monospacedDigit()
        }
    }
}

/// Under a download, how much of what it took it has paid back: filled up to a ratio of 1.
private struct PaidBackBar: View {
    let share: Double
    let color: Color

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.separator)
                Capsule().fill(color).frame(width: geometry.size.width * share)
            }
        }
        .frame(height: 4)
        .accessibilityHidden(true)
    }
}
