import Charts
import SwiftUI

typealias TrackerRatio = Components.Schemas.TrackerRatio

extension Components.Schemas.TrackerRatio: Identifiable {
    var id: String { tracker }
}

extension Components.Schemas.RatioReading {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// A ratio's change over the period, as its card says it.
struct RatioChange: Equatable {
    /// "+0.18 this month", "−0.05 this week", "No change this year".
    let text: String
    /// Up: said in the accent; down or flat: in secondary text.
    let isUp: Bool
}

extension Components.Schemas.TrackerRatio {
    /// The tile's figure: "2.41"; "Not read" when the last read failed and none came before; "Not yet" before the first.
    /// Freeleech at its last reading, a reading that still stands (GLOSSARY: Freeleech).
    var isFreeleech: Bool { freeleech == true && notRead == nil }

    var tileRatio: String {
        if let ratio { return Format.ratio(ratio) }
        return notRead == nil ? "Not yet" : "Not read"
    }

    /// The last reading's ratio less the period's first; nil under two readings.
    func change(over period: StoragePeriod, locale: Locale = .current) -> RatioChange? {
        guard readings.count > 1, let first = readings.first, let last = readings.last else { return nil }
        // In hundredths, as the ratio shows: a change too small to show is no change.
        let hundredths = ((last.ratio - first.ratio) * 100).rounded()
        if hundredths == 0 { return RatioChange(text: "No change \(period.span)", isUp: false) }
        let sign = hundredths > 0 ? "+" : "−"
        return RatioChange(text: "\(sign)\(Format.ratio(abs(hundredths) / 100, locale: locale)) \(period.span)", isUp: hundredths > 0)
    }

    /// Under "Ratio not read": the last ratio read, when there is one, then what to do.
    var notReadAdvice: String {
        let advice = "Set a new key in Quai Home's console, Trackers."
        guard let ratio, let readAt else { return advice }
        let when = Date(timeIntervalSince1970: readAt / 1000).formatted(.relative(presentation: .named))
        return "Last read \(when) (\(Format.ratio(ratio))). \(advice)"
    }

    /// "↑ 4.82 TB uploaded  ↓ 2 TB downloaded", what the tracker gives of them; nil when neither.
    var transfer: String? {
        let parts = [
            uploadedBytes.map { "↑ \(Format.bytes($0)) uploaded" },
            downloadedBytes.map { "↓ \(Format.bytes($0)) downloaded" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: "  ")
    }

    /// The chart's ratios: the readings' with some room over and under, never below 0; a flat curve still gets height.
    var chartDomain: ClosedRange<Double> {
        let ratios = readings.map(\.ratio)
        let high = ratios.max() ?? 0
        let low = ratios.min() ?? 0
        let padding = max((high - low) * 0.15, 0.05)
        return max(0, low - padding)...(high + padding)
    }
}

extension Collection<Components.Schemas.TrackerRatio> {
    /// When the latest reading of any tracker was.
    var lastRead: Date? {
        compactMap(\.readAt).max().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}

extension Date {
    /// When the last reading was: "at 10:00" today, "on Nov 30" another day.
    func readingTime(now: Date = .now, calendar: Calendar = .current) -> String {
        calendar.isDate(self, inSameDayAs: now)
            ? "at \(formatted(date: .omitted, time: .shortened))"
            : "on \(formatted(.dateTime.month(.abbreviated).day()))"
    }
}

/// The Home's Trackers tile: each tracker followed and its ratio, side by side up to three, else
/// one per line, and when they were last read. Opens Trackers (GLOSSARY: Ratio readings).
struct TrackersTile: View {
    let trackers: [TrackerRatio]

    var body: some View {
        Tile {
            HStack {
                TileLabel(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.accent)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
            if trackers.count <= 3 {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(trackers) { tracker in
                        VStack(alignment: .leading, spacing: 2) {
                            name(tracker)
                            TileRatio(tracker: tracker, size: 20)
                            if tracker.isFreeleech {
                                freeleech
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(trackers) { tracker in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            name(tracker)
                            if tracker.isFreeleech {
                                freeleech
                            }
                            Spacer(minLength: 8)
                            TileRatio(tracker: tracker, size: 15)
                        }
                    }
                }
            }
            if let read = trackers.lastRead {
                Text("Read \(read.readingTime())")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: the ratios over time")
    }

    /// GLOSSARY: Freeleech: what is downloaded from it now doesn't count.
    private var freeleech: some View {
        Text("Freeleech")
            .font(QuaiFont.tag)
            .foregroundStyle(Palette.accent)
            .lineLimit(1)
    }

    private func name(_ tracker: TrackerRatio) -> some View {
        Text(tracker.name)
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.secondaryText)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}

/// A tracker's ratio on the tile, in bold; "Not read" in the to-fix color, with a warning by a ratio that is older.
private struct TileRatio: View {
    let tracker: TrackerRatio
    let size: CGFloat

    private var color: Color {
        if tracker.ratio != nil { return Palette.primaryText }
        return tracker.notRead == nil ? Palette.tertiaryText : Palette.toFix
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(tracker.tileRatio)
                .font(.system(size: tracker.ratio == nil ? 15 : size, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(color)
                .lineLimit(1)
            if tracker.ratio != nil, tracker.notRead != nil {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Palette.toFix)
                    .accessibilityLabel("Not read")
            }
        }
    }
}

/// Trackers: each tracker's ratio over time, with its upload and download (GLOSSARY: Ratio
/// readings). One card per tracker followed, in the console's order.
struct TrackersView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var period: StoragePeriod = .month

    private var trackers: [TrackerRatio] { connection.trackers?.trackers ?? [] }
    /// The period of the ratios shown: the last answer's, until the next one replaces it.
    private var shownPeriod: StoragePeriod {
        connection.trackers.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    private var subtitle: String {
        guard let read = trackers.lastRead else { return "A reading every hour" }
        return "A reading every hour, last \(read.readingTime())"
    }

    var body: some View {
        Screen {
            HStack {
                GlassIconButton(systemImage: "chevron.left", label: "Back") { dismiss() }
                Spacer()
            }
            ScreenHeader(title: "Trackers", subtitle: subtitle)
        } content: {
            Picker("Period", selection: $period) {
                ForEach(StoragePeriod.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            if let error = connection.trackersError {
                MessageTile(title: "Can't read the ratios", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if connection.awaits(connection.trackers, failure: connection.trackersError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if connection.trackers != nil, trackers.isEmpty {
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
        }
        .task(id: period) { await connection.loadTrackers(period) }
        .refreshable { await connection.loadTrackers(period) }
    }
}

/// One tracker: its ratio now and its change over the period, why it wasn't read, its chart, its upload and download.
struct TrackerCard: View {
    let tracker: TrackerRatio
    let period: StoragePeriod

    private var tint: Color { tracker.notRead == nil ? Palette.accent : Palette.toFix }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.arrow.down")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(tint)
                Text(tracker.name.uppercased())
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                if tracker.notRead != nil {
                    Badge(text: "NOT READ", fill: Palette.toFix.opacity(0.16), color: Palette.toFix)
                } else if tracker.freeleech == true {
                    Badge(text: "FREELEECH", fill: Palette.accent.opacity(0.16), color: Palette.accent)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(tracker.ratio.map { Format.ratio($0) } ?? "–")
                    .font(QuaiFont.value)
                    .monospacedDigit()
                    .foregroundStyle(tracker.ratio == nil ? Palette.tertiaryText : Palette.primaryText)
                if let change = tracker.change(over: period) {
                    Text(change.text)
                        .font(QuaiFont.subheadline)
                        .monospacedDigit()
                        .foregroundStyle(change.isUp ? Palette.accent : Palette.secondaryText)
                }
            }
            if let notRead = tracker.notRead {
                VStack(alignment: .leading, spacing: 2) {
                    Label("Ratio not read: \(notRead.reason)", systemImage: "exclamationmark.triangle.fill")
                        .font(QuaiFont.caption.weight(.semibold))
                        .foregroundStyle(Palette.toFix)
                    Text(tracker.notReadAdvice)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                }
            }
            if tracker.readings.count > 1 {
                RatioChart(tracker: tracker, period: period)
                    .frame(height: 150)
            } else {
                Text("A reading every hour.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
            if let transfer = tracker.transfer {
                Text(transfer)
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .contain)
    }
}

/// A tracker's ratio over the period: an area under a line, the dates as the disks' charts give them.
struct RatioChart: View {
    let tracker: TrackerRatio
    let period: StoragePeriod

    /// From the first reading to the last one.
    private var dates: ClosedRange<Date> {
        let start = tracker.readings.first?.date ?? .now
        let end = max(tracker.readings.last?.date ?? .now, start.addingTimeInterval(3600))
        return start...end
    }

    private var axis: DateAxis { DateAxis(span: dates.upperBound.timeIntervalSince(dates.lowerBound), period: period) }

    var body: some View {
        let domain = tracker.chartDomain
        Chart {
            ForEach(tracker.readings, id: \.at) { reading in
                AreaMark(
                    x: .value("Time", reading.date),
                    yStart: .value("Ratio", domain.lowerBound),
                    yEnd: .value("Ratio", reading.ratio)
                )
                .foregroundStyle(Palette.accent.opacity(0.14))
                LineMark(x: .value("Time", reading.date), y: .value("Ratio", reading.ratio))
                    .foregroundStyle(Palette.accent)
                    .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
            }
        }
        // Room after the last reading, so the last date under it isn't cut by the card's edge.
        .chartXScale(domain: dates, range: .plotDimension(endPadding: 20))
        .chartYScale(domain: domain)
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
                AxisGridLine().foregroundStyle(Palette.separator)
                AxisValueLabel {
                    if let number = value.as(Double.self) {
                        Text(number.formatted(.number.precision(.fractionLength(0...2))))
                            .font(QuaiFont.caption.monospacedDigit())
                            .foregroundStyle(Palette.tertiaryText)
                    }
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: axis.unit, count: axis.count)) { _ in
                AxisValueLabel(format: axis.format)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .accessibilityLabel("\(tracker.name): ratio over time")
        .accessibilityValue(tracker.ratio.map { "\(Format.ratio($0)) now" } ?? "Not read")
    }
}
