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
    var ofTotal: String { String(localized: "free of \(Format.bytes(totalBytes))") }
}

/// The fullest media disk's free space over the last 7 days, as the Storage tile shown as its trend draws it.
struct StorageTrend: Equatable {
    /// Its readings, oldest first.
    let points: [ChartPoint]
    /// What the free space gained (lost, under zero) since the first of them.
    let changeBytes: Double

    static let periodLabel = String(localized: "7 days")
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
        let amount = Format.bytes(abs(changeBytes))
        return changeBytes < 0 ? String(localized: "\(amount) less than 7 days ago") : String(localized: "\(amount) more than 7 days ago")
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

/// What fills the media disks, as the Storage tile shown that way reads it: the library's movies,
/// its series, and what only seeds (GLOSSARY: seeding only). Sizes the app has already read: the
/// library's titles and Free up space's list.
struct StorageFills: Equatable {
    /// One of the three: its name, its size, its color on the bar.
    struct Part: Equatable, Identifiable {
        let name: String
        /// On a line too short for the name ("Only seeding").
        let shortName: String
        let bytes: Double
        let color: Color

        var id: String { name }
        var size: String { Format.bytes(bytes) }
    }

    let movies: Double
    let series: Double
    let seedingOnly: Double

    /// Nil while the library holds nothing on disk: nothing to tell apart.
    init?(library: [Components.Schemas.LibraryItem]?, seedingOnly: Components.Schemas.SeedingOnly?) {
        guard let library else { return nil }
        movies = library.filter { $0.kind == .movie }.reduce(0) { $0 + $1.sizeBytes }
        series = library.filter { $0.kind == .series }.reduce(0) { $0 + $1.sizeBytes }
        self.seedingOnly = seedingOnly?.sizeBytes ?? 0
        guard movies + series > 0 else { return nil }
    }

    /// Movies and series always; what only seeds, only while something does.
    var parts: [Part] {
        let library = [
            Part(name: String(localized: "Movies"), shortName: String(localized: "Movies"), bytes: movies, color: Palette.storage),
            Part(name: String(localized: "Series.plural", defaultValue: "Series"), shortName: String(localized: "Series.plural", defaultValue: "Series"), bytes: series, color: Palette.playback),
        ]
        let seeding = Part(name: String(localized: "Only seeding"), shortName: String(localized: "Seeding"), bytes: seedingOnly, color: Palette.downloads)
        return seedingOnly > 0 ? library + [seeding] : library
    }

    /// Each part's share of the bar, which is the disk: of `totalBytes`, or of what they add up to
    /// when that is more (a home with several disks: the tile's is only the fullest).
    func shares(of totalBytes: Double) -> [Double] {
        let whole = max(totalBytes, movies + series + seedingOnly)
        return parts.map { whole > 0 ? $0.bytes / whole : 0 }
    }

    /// "Movies 612 GB, Series 371 GB, Only seeding 96 GB", for VoiceOver.
    var spoken: String { parts.map { "\($0.name) \($0.size)" }.joined(separator: ", ") }
}

/// The bar of what fills the disk: each part's share in its color, side by side, on the disk's track.
struct FillsBar: View {
    let parts: [StorageFills.Part]
    let shares: [Double]
    /// How far it is drawn, 0 to 1 (`TileDrawing`).
    var drawn: Double = 1
    var height: CGFloat = 8

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.barTrack)
                HStack(spacing: 2) {
                    ForEach(parts.indices, id: \.self) { index in
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(parts[index].color)
                            .frame(width: max(0, geometry.size.width * shares[index] * drawn - 2))
                    }
                }
            }
            .clipShape(Capsule())
        }
        .frame(height: height)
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
/// 7 days' curve, with what it gained or lost. Shown as what fills it, a bar split between the
/// library's movies, its series and what only seeds, each with its size. Opens Storage.
struct StorageTile: View {
    let reading: DiskReading
    /// The Low disk space alert is going on.
    var isLow = false
    var small = false
    /// Large, its own tile; unframed, the top of one that holds Free up space's line under it.
    var framed = true
    /// Shown as its trend: the last 7 days. Nil on the tile shown as now, and until they are read.
    var trend: StorageTrend?
    /// Shown as what fills it: the library's movies and series, and what only seeds.
    var fills: StorageFills?

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        if small, let fills { smallFills(fills) } else if small { smallBody } else { largeBody }
    }

    /// Small, what fills it: the bar, then each part on its line.
    private func smallFills(_ fills: StorageFills) -> some View {
        SquareTile {
            TileHeader(title: String(localized: "Storage"), systemImage: "internaldrive.fill", color: color)
            Spacer(minLength: 8)
            TileDrawing { FillsBar(parts: fills.parts, shares: fills.shares(of: reading.totalBytes), drawn: $0) }
            VStack(spacing: 4) {
                ForEach(fills.parts) { part in
                    HStack(spacing: 6) {
                        Circle().fill(part.color).frame(width: 7, height: 7)
                        Text(part.name)
                            .font(TileFont.caption)
                            .foregroundStyle(TileInk.muted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        Spacer(minLength: 4)
                        Text(part.size)
                            .font(TileFont.captionEmphasized)
                            .monospacedDigit()
                            .foregroundStyle(TileInk.text)
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
            }
            .padding(.top, 10)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Storage")
        .accessibilityValue(fills.spoken)
        .accessibilityHint("Opens Storage: the disks over time")
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: String(localized: "Storage"), systemImage: "internaldrive.fill", color: color)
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
            if let trend { trendContent(trend) } else if let fills { fillsContent(fills) } else { largeContent }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(trend?.spoken ?? fills?.spoken ?? "")
        .accessibilityHint("Opens Storage: the disks over time")
    }

    /// The free space and the disk's size, on a line under a header; `end` at its end.
    private func freeLine(end: String? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(reading.free)
                .font(TileFont.value)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .fixedSize()
            TileCaption(text: reading.ofTotal)
            Spacer(minLength: 8)
            if let end {
                Text(end)
                    .font(TileFont.caption)
                    .monospacedDigit()
                    .foregroundStyle(TileInk.muted)
                    .lineLimit(1)
            }
        }
    }

    /// Large, what fills it: the free space, the bar, then the parts on one line.
    @ViewBuilder private func fillsContent(_ fills: StorageFills) -> some View {
        TileHeader(title: String(localized: "Storage"), systemImage: "internaldrive.fill", color: color, opens: true)
        freeLine()
        TileDrawing { FillsBar(parts: fills.parts, shares: fills.shares(of: reading.totalBytes), drawn: $0) }
        HStack(spacing: 14) {
            ForEach(fills.parts) { part in
                HStack(spacing: 5) {
                    Circle().fill(part.color).frame(width: 7, height: 7)
                    Text("\(part.shortName) \(Text(part.size).fontWeight(.semibold).foregroundStyle(TileInk.text))")
                        .font(TileFont.caption)
                        .monospacedDigit()
                        .foregroundStyle(TileInk.muted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .minimumScaleFactor(0.8)
    }

    @ViewBuilder private func trendContent(_ trend: StorageTrend) -> some View {
        TileHeader(title: String(localized: "Storage"), systemImage: "internaldrive.fill", color: color, detail: StorageTrend.periodLabel, opens: true)
        freeLine(end: trend.change)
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

/// A large Storage tile's line while anything only seeds, under any of its views: what comes back, opening Free up space.
/// Orange with the tile while the disk is low.
struct FreeUpSpaceLine: View {
    let list: Components.Schemas.SeedingOnly
    var isLow = false
    let open: () -> Void

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    /// The list a large Storage tile's line shows, whichever its view.
    nonisolated static func list(_ seedingOnly: Components.Schemas.SeedingOnly?, small: Bool) -> Components.Schemas.SeedingOnly? {
        guard !small, let seedingOnly, !seedingOnly.items.isEmpty else { return nil }
        return seedingOnly
    }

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
