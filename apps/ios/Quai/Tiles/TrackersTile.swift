import Charts
import SwiftUI

/// The Home's Trackers tile: a row per indexer, up to `rows`, the failing ones first: its state, then
/// its curve over `period` and its ratio, or what it is when it has none ("Public"). The header says
/// the period once, for every row. When they were read is the Trackers screen's to say. Opens
/// Trackers (GLOSSARY: Ratio readings, Indexer state).
struct TrackersTile: View {
    let trackers: Components.Schemas.Trackers
    /// Small: the ratios alone, without curves, up to `smallRows`.
    var small = false

    /// At most this many rows: the others are counted under them.
    static let rows = 4
    static let smallRows = 3
    /// What the curves and the changes are over: the last week, the Trackers screen for longer.
    nonisolated static let period = StoragePeriod.week
    nonisolated static let periodLabel = "7 days"

    private var indexers: [TrackersRow] { trackers.rows }
    private var hasRatios: Bool { !trackers.trackers.isEmpty }
    private var hint: String { hasRatios ? "Opens Trackers: the ratios over time" : "Opens Trackers: the indexers' states" }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    /// Each tracker's ratio, with how it moved this week: what the large tile's curves say, in a word.
    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers)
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
                TileFootnote(text: "+ \(indexers.count - Self.smallRows) more")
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
            ? RatioTrend(systemImage: "arrow.up", color: Palette.ok, label: "up \(change.amount) this week")
            : RatioTrend(systemImage: "arrow.down", color: TileInk.muted, label: "down \(change.amount) this week")
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers, detail: hasRatios ? Self.periodLabel : nil, opens: true)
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
                TileFootnote(text: "+ \(indexers.count - Self.rows) more")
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

/// The curve on the tile: the ratio readings, without axis, on the readings' own scale.
private struct RatioSparkline: View {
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
