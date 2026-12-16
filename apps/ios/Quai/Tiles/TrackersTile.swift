import Charts
import SwiftUI

/// The Home's Trackers tile: a row per tracker followed, its curve over `period` and its ratio, up to
/// `rows`; the header says the period once, for every row. When they were read is the Trackers screen's to say. Opens Trackers (GLOSSARY: Ratio readings).
struct TrackersTile: View {
    let trackers: [TrackerRatio]
    /// Small: the ratios alone, without curves, up to `smallRows`.
    var small = false

    /// At most this many rows: the others are counted under them.
    static let rows = 4
    static let smallRows = 3
    /// What the curves and the changes are over: the last week, the Trackers screen for longer.
    nonisolated static let period = StoragePeriod.week
    nonisolated static let periodLabel = "7 days"

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    /// Each tracker's ratio, with how it moved this week: what the large tile's curves say, in a word.
    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers, detail: "ratio")
            Spacer(minLength: 8)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(trackers.prefix(Self.smallRows)) { tracker in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(tracker.name)
                            .font(TileFont.name)
                            .foregroundStyle(tracker.nameInk)
                            .lineLimit(1)
                        Spacer(minLength: 4)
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
                }
            }
            if trackers.count > Self.smallRows {
                TileFootnote(text: "+ \(trackers.count - Self.smallRows) more")
                    .padding(.top, 4)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: the ratios over time")
    }

    /// How a ratio moved over the tile's week: up in the accent, down in grey; none when it didn't
    /// move, or isn't read.
    nonisolated static func trend(_ tracker: TrackerRatio) -> RatioTrend? {
        guard tracker.notRead == nil, let change = tracker.change(over: period), !change.amount.isEmpty else { return nil }
        return change.isUp
            ? RatioTrend(systemImage: "arrow.up", color: Palette.accent, label: "up \(change.amount) this week")
            : RatioTrend(systemImage: "arrow.down", color: TileInk.muted, label: "down \(change.amount) this week")
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers, detail: Self.periodLabel, opens: true)
            VStack(spacing: 4) {
                ForEach(trackers.prefix(Self.rows)) { tracker in
                    TrackerTileRow(tracker: tracker)
                }
            }
            if trackers.count > Self.rows {
                TileFootnote(text: "+ \(trackers.count - Self.rows) more")
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: the ratios over time")
    }
}

extension TrackerRatio {
    /// A tracker's name on a tile: muted while it is disabled.
    var nameInk: Color { isDisabled ? TileInk.muted : TileInk.text }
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
        tracker.notRead == nil && !tracker.isDisabled && tracker.change(over: TrackersTile.period)?.isUp == true ? Palette.accent : TileInk.muted
    }

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Text(tracker.name)
                    .font(TileFont.name)
                    .foregroundStyle(tracker.nameInk)
                    .lineLimit(1)
                if tracker.isFreeleech {
                    Badge(text: "FREELEECH", fill: Palette.accent.opacity(0.16), color: Palette.accent)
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
