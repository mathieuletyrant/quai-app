import Charts
import SwiftUI

/// The Home's Trackers tile: a row per indexer, up to `rows`, the failing ones first: its state, then
/// its curve over `period` and its ratio, or what it is when it has none ("Public"). The header says
/// the period once, for every row. When they were read is the Trackers screen's to say. Shown as
/// downloads (chosen from its menu, once a download client counts them): each tracker's downloads
/// of the week, a block a download on its day, how many and what they still owe. Opens
/// Trackers (GLOSSARY: Ratio readings, Indexer state, Tracker downloads).
struct TrackersTile: View {
    let trackers: Components.Schemas.Trackers
    /// Small: the ratios (or the counts) alone, without curves, up to `smallRows`.
    var small = false
    var shownAs = TrackersShownAs.downloads

    /// At most this many rows: the others are counted under them.
    static let rows = 4
    static let smallRows = 3
    /// What the curves and the changes are over: the last week, the Trackers screen for longer.
    nonisolated static let period = StoragePeriod.week
    nonisolated static let periodLabel = String(localized: "7 days")
    /// The days the downloads' columns span: the period's.
    nonisolated static let days = 7

    private var indexers: [TrackersRow] { trackers.rows }
    private var hasRatios: Bool { !trackers.trackers.isEmpty }
    private var hint: String { hasRatios ? String(localized: "Opens Trackers: the ratios over time") : String(localized: "Opens Trackers: the indexers' states") }

    /// Its downloads, while a download client counts them; else its ratios.
    private var showsDownloads: Bool { trackers.tileShowsDownloads(shownAs) }
    private var entries: [TrackerEntry] { trackers.entries }

    var body: some View {
        switch (small, showsDownloads) {
        case (false, false): largeBody
        case (true, false): smallBody
        case (false, true): largeDownloads
        case (true, true): smallDownloads
        }
    }

    /// Each tracker's downloads of the week: a block a download on its day, how many, what they still owe.
    private var largeDownloads: some View {
        Tile {
            TileHeader(title: String(localized: "Trackers"), systemImage: "arrow.up.arrow.down", color: Palette.trackers, detail: Self.periodLabel, opens: true)
            VStack(spacing: 4) {
                ForEach(entries.prefix(Self.rows)) { TrackerDownloadsTileRow(entry: $0) }
            }
            if entries.count > Self.rows {
                TileFootnote(text: String(localized: "+ \(entries.count - Self.rows) more"))
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: each tracker's downloads")
    }

    /// How many each tracker gave this week.
    private var smallDownloads: some View {
        SquareTile {
            TileHeader(title: String(localized: "Trackers"), systemImage: "arrow.up.arrow.down", color: Palette.trackers)
            Spacer(minLength: 8)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(entries.prefix(Self.smallRows)) { entry in
                    HStack(spacing: 6) {
                        TileIndexerName(name: entry.name, state: entry.state, spoken: true)
                        Spacer(minLength: 4)
                        Text((entry.downloads?.count ?? 0).formatted())
                            .font(TileFont.value)
                            .monospacedDigit()
                            .foregroundStyle(TileInk.text)
                            .accessibilityLabel("\(entry.downloads?.count ?? 0) downloads")
                    }
                }
            }
            if entries.count > Self.smallRows {
                TileFootnote(text: String(localized: "+ \(entries.count - Self.smallRows) more"))
                    .padding(.top, 4)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: each tracker's downloads")
    }

    /// Each tracker's ratio, with how it moved this week: what the large tile's curves say, in a word.
    private var smallBody: some View {
        SquareTile {
            TileHeader(title: String(localized: "Trackers"), systemImage: "arrow.up.arrow.down", color: Palette.trackers)
            Spacer(minLength: 8)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(indexers.prefix(Self.smallRows)) { row in
                    HStack(spacing: 6) {
                        switch row {
                        case let .ratio(tracker):
                            TileIndexerName(name: tracker.name, state: tracker.shownState, spoken: true)
                            Spacer(minLength: 4)
                            smallRatio(tracker)
                        case let .other(indexer):
                            TileIndexerName(name: indexer.name, state: indexer.indexerState)
                            Spacer(minLength: 4)
                            TileCaption(note: indexer.smallTileNote)
                        }
                    }
                }
            }
            if indexers.count > Self.smallRows {
                TileFootnote(text: String(localized: "+ \(indexers.count - Self.smallRows) more"))
                    .padding(.top, 4)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint)
    }

    @ViewBuilder private func smallRatio(_ tracker: TrackerRatio) -> some View {
        if let trend = Self.trend(tracker) {
            Image(systemName: trend.systemImage)
                .font(TileFont.trend)
                .foregroundStyle(trend.color)
                .accessibilityLabel(trend.label)
        }
        Text(tracker.tileRatio)
            .rolls(with: tracker.tileRatio)
            .font(TileFont.value)
            .monospacedDigit()
            .foregroundStyle(tracker.notRead != nil ? Palette.toFix : tracker.ratioInk)
            .lineLimit(1)
    }

    /// How a ratio moved over the tile's week: up in the good green, down in grey; none when it didn't
    /// move, or isn't read.
    nonisolated static func trend(_ tracker: TrackerRatio) -> RatioTrend? {
        guard tracker.notRead == nil, let change = tracker.change(over: period), !change.amount.isEmpty else { return nil }
        return change.isUp
            ? RatioTrend(systemImage: "arrow.up", color: Palette.ok, label: String(localized: "up \(change.amount) this week"))
            : RatioTrend(systemImage: "arrow.down", color: TileInk.muted, label: String(localized: "down \(change.amount) this week"))
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: String(localized: "Trackers"), systemImage: "arrow.up.arrow.down", color: Palette.trackers, detail: hasRatios ? Self.periodLabel : nil, opens: true)
            VStack(spacing: 4) {
                ForEach(indexers.prefix(Self.rows)) { row in
                    switch row {
                    case let .ratio(tracker): TrackerTileRow(tracker: tracker)
                    case let .other(indexer):
                        HStack(spacing: 10) {
                            TileIndexerName(name: indexer.name, state: indexer.indexerState)
                                .layoutPriority(1)
                            Spacer(minLength: 8)
                            // Until when it is left out where that fits beside its name, else "Failing".
                            ViewThatFits(in: .horizontal) {
                                TileCaption(note: indexer.tileNote())
                                TileCaption(note: indexer.smallTileNote)
                            }
                        }
                        .frame(minHeight: 40)
                    }
                }
            }
            if indexers.count > Self.rows {
                TileFootnote(text: String(localized: "+ \(indexers.count - Self.rows) more"))
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint(hint)
    }
}

extension OtherIndexer {
    /// At the end of its row on the large tile: until when it is left out, "Disabled", or what it is.
    func tileNote(now: Date = .now, locale: Locale = .current, calendar: Calendar = .current) -> TileNote {
        guard let indexerState, indexerState.isFailing else { return smallTileNote }
        return TileNote(text: indexerState.leftOutLine(now: now, locale: locale, calendar: calendar), isAlert: true)
    }

    /// On the small tile, in a word: "Failing", "Disabled", "Public".
    var smallTileNote: TileNote {
        if let indexerState, indexerState.state != .works { return TileNote(text: indexerState.word, isAlert: indexerState.isFailing) }
        return TileNote(text: kindName ?? "", isAlert: false)
    }
}

/// What a row without a ratio says at its end.
struct TileNote: Equatable {
    let text: String
    /// Something is wrong: in the alert red.
    let isAlert: Bool
}

private extension TileCaption {
    init(note: TileNote) { self.init(text: note.text, alert: note.isAlert) }
}

/// An indexer's dot and name on a tile: muted while it is disabled.
private struct TileIndexerName: View {
    let name: String
    let state: IndexerState?
    /// The row writes its state nowhere: the dot says it to VoiceOver.
    var spoken = false

    var body: some View {
        HStack(spacing: 6) {
            if let state { IndexerDot(state: state, spoken: spoken) }
            Text(name)
                .font(TileFont.name)
                .foregroundStyle(state?.isDisabled == true ? TileInk.muted : TileInk.text)
                .lineLimit(1)
        }
    }
}

extension TrackerRatio {
    /// Its ratio on a tile: muted while there is none, or it is disabled.
    var ratioInk: Color { ratio == nil || isDisabled ? TileInk.muted : TileInk.text }
}

/// The small Trackers tile's arrow beside a ratio: which way it moved this week.
struct RatioTrend {
    let systemImage: String
    let color: Color
    let label: String
}

/// One tracker on the tile: its name, its curve over the tile's period, its ratio and how it moved.
private struct TrackerTileRow: View {
    let tracker: TrackerRatio

    /// Teal while it climbs; grey otherwise, once a read failed, and while it is disabled.
    private var curveColor: Color {
        tracker.notRead == nil && !tracker.isDisabled && tracker.change(over: TrackersTile.period)?.isUp == true ? Palette.ok : TileInk.muted
    }

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                TileIndexerName(name: tracker.name, state: tracker.shownState)
                if tracker.isFreeleech {
                    Badge(text: "FREELEECH", fill: Palette.ok.opacity(0.16), color: Palette.ok)
                }
            }
            Spacer(minLength: 8)
            if tracker.points.count > 1 {
                TileDrawing { drawn in
                    RatioSparkline(points: tracker.points, color: curveColor)
                        .mask(alignment: .leading) { Rectangle().scaleEffect(x: drawn, anchor: .leading) }
                }
                .frame(width: 64, height: 22)
            }
            VStack(alignment: .trailing, spacing: 0) {
                Text(tracker.tileRatio)
                    .rolls(with: tracker.tileRatio)
                    .font(TileFont.value)
                    .monospacedDigit()
                    .foregroundStyle(tracker.notRead != nil ? TileInk.muted : tracker.ratioInk)
                    .lineLimit(1)
                if let note = tracker.tileNote() {
                    Text(note.text)
                        .font(TileFont.note)
                        .monospacedDigit()
                        .foregroundStyle(note.color)
                        .lineLimit(1)
                }
            }
            .frame(minWidth: 56, alignment: .trailing)
        }
        .frame(minHeight: 40)
    }
}

/// One tracker on the tile shown as downloads: its name and state, its week's blocks, how many, and
/// what they still owe.
private struct TrackerDownloadsTileRow: View {
    let entry: TrackerEntry

    private var downloads: [TrackerDownload] { entry.downloads ?? [] }

    var body: some View {
        HStack(spacing: 10) {
            TileIndexerName(name: entry.name, state: entry.state)
            if let state = entry.state, state.isFailing {
                Text(state.word).font(TileFont.note).foregroundStyle(TileInk.alert)
            }
            Spacer(minLength: 8)
            DownloadsHistogram(downloads: downloads)
                .frame(width: 72, height: 22)
            VStack(alignment: .trailing, spacing: 0) {
                Text(downloads.count.formatted())
                    .font(TileFont.value)
                    .monospacedDigit()
                    .foregroundStyle(TileInk.text)
                if downloads.owedBytes > 0 {
                    Text("\(Format.bytes(downloads.owedBytes)) owed")
                        .font(TileFont.note)
                        .monospacedDigit()
                        .foregroundStyle(Palette.toFix)
                        .lineLimit(1)
                }
            }
            .frame(minWidth: 100, alignment: .trailing)
        }
        .frame(minHeight: 40)
    }
}

/// A week of downloads on a tile: a column a day, today last, a block a download in its
/// standing's color, stacked from the bottom.
struct DownloadsHistogram: View {
    let downloads: [TrackerDownload]
    var now = Date.now

    var body: some View {
        let columns = Self.columns(downloads, days: TrackersTile.days, now: now)
        Canvas { context, size in
            let gap: CGFloat = 2
            let days = CGFloat(columns.count)
            let width = (size.width - gap * (days - 1)) / days
            let blocks = Self.blocks(tallest: max(columns.map(\.count).max() ?? 0, 2), in: size.height)
            for (column, colors) in columns.enumerated() {
                for (row, color) in colors.enumerated() {
                    let rect = CGRect(
                        x: CGFloat(column) * (width + gap),
                        y: size.height - CGFloat(row + 1) * blocks.height - CGFloat(row) * blocks.gap,
                        width: width,
                        height: blocks.height
                    )
                    context.fill(Path(roundedRect: rect, cornerRadius: 2), with: .color(color))
                }
            }
        }
        .accessibilityHidden(true)
    }

    /// A block's height and the gap between two, the busiest day's `tallest` blocks stacked in `height`.
    /// A day too busy for the gaps (a season grabbed at once) stacks them touching.
    nonisolated static func blocks(tallest: Int, in height: CGFloat) -> (height: CGFloat, gap: CGFloat) {
        let gap: CGFloat = 2
        let count = CGFloat(max(tallest, 1))
        let apart = (height - gap * (count - 1)) / count
        return apart >= gap ? (apart, gap) : (height / count, 0)
    }

    /// The colors of each day's downloads, oldest first, from `days - 1` days ago to today.
    nonisolated static func columns(_ downloads: [TrackerDownload], days: Int, now: Date, calendar: Calendar = .current) -> [[Color]] {
        let today = calendar.startOfDay(for: now)
        return (0..<days).map { offset in
            let day = calendar.date(byAdding: .day, value: offset - (days - 1), to: today) ?? today
            return downloads.filter { calendar.isDate($0.date, inSameDayAs: day) }.sorted { $0.addedAt < $1.addedAt }.map(\.standing.color)
        }
    }
}

/// The curve on the tile and on the Trackers screen's lines: the ratio readings, without axis, on the readings' own scale.
struct RatioSparkline: View {
    let points: [ChartPoint]
    let color: Color

    var body: some View {
        let scale = ChartScale(ratios: points.map(\.value))
        Chart(points, id: \.date) { point in
            LineMark(x: .value("Time", point.date), y: .value("Ratio", point.value))
                .foregroundStyle(color)
                .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartYScale(domain: scale.curveFloor...scale.ceiling)
        .accessibilityHidden(true)
    }
}
