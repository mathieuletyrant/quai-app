import Charts
import SwiftUI

/// The fullest media disk, as the Storage tile reads it.
struct DiskReading: Equatable {
    let freeBytes: Double
    let totalBytes: Double

    init(_ disk: Components.Schemas.DiskSpace) {
        freeBytes = disk.freeBytes
        totalBytes = disk.totalBytes
    }

    var usedShare: Double { totalBytes > 0 ? 1 - freeBytes / totalBytes : 0 }

    /// "793 GB"
    var free: String { Format.bytes(freeBytes) }

    /// "free of 1.96 TB"
    var ofTotal: String { "free of \(Format.bytes(totalBytes))" }
}

/// The fullest media disk's free space over the last 7 days, as the Storage tile shown as its trend draws it.
struct StorageTrend: Equatable {
    /// Its readings, oldest first.
    let points: [ChartPoint]
    /// What the free space gained (lost, under zero) since the first of them.
    let changeBytes: Double

    static let periodLabel = "7 days"
    /// Under this, the free space hasn't moved enough to say.
    private static let said: Double = 1e8

    /// Nil until the fullest disk has two readings: a curve needs both ends.
    init?(_ storage: Components.Schemas.Storage?) {
        guard let readings = storage?.disks.first?.readings, readings.count > 1,
              let first = readings.first, let last = readings.last else { return nil }
        points = readings.map { ChartPoint(date: Date(timeIntervalSince1970: $0.at / 1000), value: $0.freeBytes) }
        changeBytes = last.freeBytes - first.freeBytes
    }

    /// "−42 GB" when the disk filled up, "+12 GB" when space came back; nil when it barely moved.
    var change: String? {
        guard abs(changeBytes) >= Self.said else { return nil }
        return (changeBytes < 0 ? "−" : "+") + Format.bytes(abs(changeBytes))
    }

    /// "42 GB less than 7 days ago", for VoiceOver.
    var spoken: String? {
        guard abs(changeBytes) >= Self.said else { return nil }
        return "\(Format.bytes(abs(changeBytes))) \(changeBytes < 0 ? "less" : "more") than 7 days ago"
    }
}

/// The trend's curve: the free space's readings, without axis, on their own scale, over a faint fill.
struct FreeSpaceSparkline: View {
    let points: [ChartPoint]
    let color: Color

    var body: some View {
        let scale = ChartScale(freeBytes: points.map(\.value))
        Chart(points, id: \.date) { point in
            AreaMark(
                x: .value("Time", point.date),
                yStart: .value("Floor", scale.curveFloor),
                yEnd: .value("Free", scale.value(point.value))
            )
            .foregroundStyle(color.opacity(0.14))
            LineMark(x: .value("Time", point.date), y: .value("Free", scale.value(point.value)))
                .foregroundStyle(color)
                .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartYScale(domain: scale.curveFloor...scale.ceiling)
        .accessibilityHidden(true)
    }
}

extension Components.Schemas.Storage {
    /// The fullest disk as just read, for the Home's tile; nil when a service didn't answer (its
    /// disks show their last reading) or there is no disk.
    var fullestNow: Components.Schemas.DiskSpace? {
        guard unavailable.isEmpty, let fullest = disks.first else { return nil }
        return .init(freeBytes: fullest.freeBytes, totalBytes: fullest.totalBytes)
    }
}

/// The fullest media disk: large, on one line, the free space and a bar that fills up; small, the
/// free space in large over its bar. Shown as its trend (large only), the free space over the last
/// 7 days' curve, with what it gained or lost. Opens Storage.
struct StorageTile: View {
    let reading: DiskReading
    /// The Low disk space alert is going on.
    var isLow = false
    var small = false
    /// Large, its own tile; unframed, the top of one that holds Free up space's line under it.
    var framed = true
    /// Shown as its trend: the last 7 days. Nil on the tile shown as now, and until they are read.
    var trend: StorageTrend?

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Storage", systemImage: "internaldrive.fill", color: color)
            Spacer(minLength: 8)
            Text(reading.free)
                .font(TileFont.reading)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            TileCaption(text: reading.ofTotal)
            TileDrawing { ProgressBar(value: reading.usedShare * $0, color: color) }
                .padding(.top, 10)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Storage: the disks over time")
    }

    private var largeBody: some View {
        Tile(framed: framed) {
            if let trend { trendContent(trend) } else { largeContent }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(trend?.spoken ?? "")
        .accessibilityHint("Opens Storage: the disks over time")
    }

    @ViewBuilder private func trendContent(_ trend: StorageTrend) -> some View {
        TileHeader(title: "Storage", systemImage: "internaldrive.fill", color: color, detail: StorageTrend.periodLabel, opens: true)
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(reading.free)
                .font(TileFont.value)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .fixedSize()
            TileCaption(text: reading.ofTotal)
            Spacer(minLength: 8)
            if let change = trend.change {
                Text(change)
                    .font(TileFont.caption)
                    .monospacedDigit()
                    .foregroundStyle(TileInk.muted)
                    .lineLimit(1)
            }
        }
        TileDrawing { drawn in
            FreeSpaceSparkline(points: trend.points, color: color)
                .mask(alignment: .leading) { Rectangle().scaleEffect(x: drawn, anchor: .leading) }
        }
        .frame(height: 50)
    }

    @ViewBuilder private var largeContent: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "internaldrive.fill")
                .font(TileFont.symbol)
                .foregroundStyle(color)
            Text(reading.free)
                .font(TileFont.value)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .fixedSize()
            TileCaption(text: reading.ofTotal)
            Spacer(minLength: 8)
            TileChevron()
        }
        TileDrawing { ProgressBar(value: reading.usedShare * $0, color: color) }
            .accessibilityHidden(true)
    }
}

/// The large Storage tile's line while anything only seeds: what comes back, opening Free up space.
/// Orange with the tile while the disk is low.
struct FreeUpSpaceLine: View {
    let list: Components.Schemas.SeedingOnly
    var isLow = false
    let open: () -> Void

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.up.circle")
                    .font(TileFont.symbol)
                    .foregroundStyle(color)
                TitleAndValue(spacing: 8) {
                    Text("\(Text(Format.bytes(list.sizeBytes)).fontWeight(.semibold).foregroundStyle(color)) to win back · \(list.titlesText)")
                        .font(TileFont.caption)
                        .monospacedDigit()
                        .foregroundStyle(TileInk.muted)
                        .oneLineUnlessLarge()
                        .minimumScaleFactor(0.8)
                } value: {
                    Text("Free up space")
                        .font(TileFont.captionEmphasized)
                        .foregroundStyle(color)
                }
            }
            .tileLine()
        }
        .buttonStyle(TileButtonStyle(isPart: true))
        .accessibilityHint("Opens Free up space")
    }
}
