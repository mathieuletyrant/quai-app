import Charts
import SwiftUI

/// How a chart of readings draws its curve, with round values on its left axis ("840", "820"): a
/// disk's free space in GB, or in TB from a terabyte free, with room under the curve for the marks'
/// lane; a tracker's ratio as it is, never under 0; a count (a tracker's bonus points) in whole units.
struct ChartScale: Equatable {
    /// Bytes per unit: 1e9 (GB) or 1e12 (TB), decimal like the rest of the app; 1 for a ratio.
    let divisor: Double
    /// "GB", "TB"; empty for a ratio.
    let unit: String
    /// The most decimals a value on the axis shows.
    let fractionDigits: Int
    /// The bottom of the curve's band; the marks' lane is under it, down to `floor`.
    let curveFloor: Double
    let floor: Double
    let ceiling: Double

    /// The lane's share of the chart's height.
    private static let lane = 0.14

    /// A disk's free space, with the marks' lane under it.
    init(freeBytes: [Double]) {
        let terabytes = (freeBytes.max() ?? 0) >= 1e12
        self.init(
            values: freeBytes,
            divisor: terabytes ? 1e12 : 1e9,
            unit: terabytes ? String(localized: "TB") : String(localized: "GB"),
            fractionDigits: terabytes ? 1 : 0,
            minimumPadding: terabytes ? 0.01 : 1,
            lane: Self.lane
        )
    }

    /// A tracker's ratio; with the lane under it when its downloads are marked there.
    init(ratios: [Double], marked: Bool = false) {
        self.init(values: ratios, divisor: 1, unit: "", fractionDigits: 2, minimumPadding: 0.05, lane: marked ? Self.lane : 0)
    }

    /// A count, a tracker's bonus points: whole values, no marks' lane, never under 0.
    init(counts: [Double]) {
        self.init(values: counts, divisor: 1, unit: "", fractionDigits: 0, minimumPadding: 1, lane: 0)
    }

    private init(values: [Double], divisor: Double, unit: String, fractionDigits: Int, minimumPadding: Double, lane: Double) {
        self.divisor = divisor
        self.unit = unit
        self.fractionDigits = fractionDigits
        let high = (values.max() ?? 0) / divisor
        let low = (values.min() ?? 0) / divisor
        // A flat curve still gets some height: a hundredth of its value, or the minimum.
        let padding = max((high - low) * 0.15, high * 0.01, minimumPadding)
        ceiling = high + padding
        curveFloor = max(0, low - padding)
        floor = curveFloor - (ceiling - curveFloor) * lane / (1 - lane)
    }

    func value(_ bytes: Double) -> Double { bytes / divisor }

    /// The marks' ticks span the lane; a mark shown sits in its middle.
    var laneTop: Double { curveFloor - (curveFloor - floor) * 0.2 }
    var laneBottom: Double { floor + (curveFloor - floor) * 0.2 }
    var laneMiddle: Double { (floor + curveFloor) / 2 }

    /// About four round values over the curve's band: 1, 2 or 5 times a power of ten apart.
    var ticks: [Double] {
        let span = ceiling - curveFloor
        guard span > 0 else { return [] }
        let raw = span / 4
        let magnitude = pow(10, log10(raw).rounded(.down))
        let step = [1.0, 2, 5, 10].map { $0 * magnitude }.first { $0 >= raw } ?? raw
        var values: [Double] = []
        var tick = (curveFloor / step).rounded(.up) * step
        while tick <= ceiling + step * 1e-9 {
            values.append(tick)
            tick += step
        }
        return values
    }

    /// "840" in GB; "1.4" in TB; "2.25" for a ratio; "18,000" for a count.
    func label(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...fractionDigits)))
    }
}

/// A mark in the lane under a chart's curve: a disk mark (GLOSSARY), or one of a tracker's
/// downloads. Shown, its badge says it in its color.
struct ChartTick: Identifiable, Equatable {
    let id: String
    let date: Date
    let color: Color
    /// The badge's symbol: "arrow.down".
    let symbol: String
    /// The symbol's color on the badge.
    let ink: Color
}

extension [ChartTick] {
    /// The mark nearest a date: what a tap on the chart picks.
    func nearest(to date: Date) -> ChartTick? {
        self.min { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) }
    }
}

/// One reading on a chart: a disk's free bytes, or a tracker's ratio or bonus points, at its date.
struct ChartPoint: Equatable {
    let date: Date
    let value: Double

    /// What the cursor says over the curve: "Nov 12, 14:00", a day alone beyond 30 days.
    func when(hourly: Bool) -> String {
        hourly
            ? date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
            : date.formatted(.dateTime.month(.abbreviated).day().year())
    }
}

extension [ChartPoint] {
    /// The value at a date: the last reading then; nil before the first one, where there is no curve.
    func value(at date: Date) -> Double? {
        last { $0.date <= date }?.value
    }

    /// The reading nearest a date: where the cursor stops.
    func point(near date: Date) -> ChartPoint? {
        self.min { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) }
    }
}

/// The chart's dates: about four, on whole hours, days or months, so no hour or day shows twice;
/// months carry their year beyond eleven months, where one comes back. Hours ("14:00") while the
/// readings span less than two days (a disk only just read, in any period), then the period's unit.
struct DateAxis: Equatable {
    let unit: Calendar.Component
    /// Units between two dates.
    let count: Int
    let format: Date.FormatStyle

    init(span: TimeInterval, period: StoragePeriod) {
        let hours = span / 3600
        let days = hours / 24
        if days < 2 {
            self.init(.hour, every: hours, format: .dateTime.hour(.defaultDigits(amPM: .abbreviated)).minute())
            return
        }
        switch period {
        case .week: self.init(.day, every: days, format: .dateTime.weekday(.abbreviated))
        case .month: self.init(.day, every: days, format: .dateTime.month(.abbreviated).day())
        case .year, .all:
            let format: Date.FormatStyle = days < 330 ? .dateTime.month(.abbreviated) : .dateTime.month(.abbreviated).year(.twoDigits)
            self.init(.month, every: days / 30, format: format)
        }
    }

    /// One date every quarter of the span, rounded up to a whole unit.
    private init(_ unit: Calendar.Component, every units: Double, format: Date.FormatStyle) {
        self.unit = unit
        count = max(1, Int((units / 4).rounded(.up)))
        self.format = format
    }
}

/// Readings over the period: a disk's free space, with its marks as ticks in a lane under the
/// curve, the selected one joined to the curve (where it has one then) by a dashed line in its service's color; a
/// tracker's ratio, or its bonus points with a round where some were spent. Pressed then dragged, a cursor follows the curve and says the value then;
/// a tap picks a mark.
struct ReadingsChart: View {
    let points: [ChartPoint]
    let scale: ChartScale
    let period: StoragePeriod
    let tint: Color
    /// The cursor's words for a value: "812 GB", "2.41".
    let readout: (Double) -> String
    /// A tracker's Low ratio threshold, or a disk's disk low one: a dashed line across the chart; the
    /// scale's values include it.
    var threshold: Double?
    /// Where a tracker's bonus points dropped (GLOSSARY: Bonus points): a hollow round on the curve.
    var spends: [ChartPoint] = []
    var marks: [ChartTick] = []
    /// The mark to show.
    var selected: String?
    /// A tap on the chart, at its date.
    var tapped: (Date) -> Void = { _ in }

    /// A finger holds the cursor. Where it is, is the cursor's own state: the chart isn't drawn again at each move.
    @State private var isHeld = false

    private var shown: ChartTick? { !isHeld ? marks.first { $0.id == selected } : nil }

    /// From the first reading (or an earlier mark) to the last one.
    private var dates: ClosedRange<Date> {
        let all = points.map(\.date) + marks.map(\.date)
        let start = all.min() ?? .now
        let end = max(all.max() ?? .now, start.addingTimeInterval(3600))
        return start...end
    }

    private var axis: DateAxis { DateAxis(span: dates.upperBound.timeIntervalSince(dates.lowerBound), period: period) }

    var body: some View {
        Chart {
            ForEach(points, id: \.date) { point in
                AreaMark(
                    x: .value("Time", point.date),
                    yStart: .value("Value", scale.curveFloor),
                    yEnd: .value("Value", scale.value(point.value))
                )
                .foregroundStyle(tint.opacity(0.14))
                LineMark(x: .value("Time", point.date), y: .value("Value", scale.value(point.value)))
                    .foregroundStyle(tint)
                    .lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
            }
            if let threshold {
                RuleMark(y: .value("Threshold", scale.value(threshold)))
                    .foregroundStyle(Palette.toFix)
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
            }
            ForEach(spends, id: \.date) { spend in
                PointMark(x: .value("Time", spend.date), y: .value("Value", scale.value(spend.value)))
                    .symbol {
                        Circle()
                            .strokeBorder(Palette.primaryText, lineWidth: 2)
                            .background(Circle().fill(Palette.tile))
                            .frame(width: 10, height: 10)
                    }
            }
            ForEach(marks) { mark in
                RuleMark(
                    x: .value("Time", mark.date),
                    yStart: .value("Lane", scale.laneBottom),
                    yEnd: .value("Lane", scale.laneTop)
                )
                .foregroundStyle(mark.color)
                .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round))
            }
            if let shown {
                // A mark from before the first reading has no curve over it to be joined to: its badge alone.
                if let value = points.value(at: shown.date) {
                    RuleMark(
                        x: .value("Time", shown.date),
                        yStart: .value("Value", scale.value(value)),
                        yEnd: .value("Lane", scale.laneMiddle)
                    )
                    .foregroundStyle(shown.color)
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 3]))
                    PointMark(x: .value("Time", shown.date), y: .value("Value", scale.value(value)))
                        .foregroundStyle(shown.color)
                        .symbolSize(30)
                }
                PointMark(x: .value("Time", shown.date), y: .value("Lane", scale.laneMiddle))
                    .symbol { MarkBadge(mark: shown) }
            }
        }
        // Room after the last reading, so the last date under it isn't cut by the card's edge.
        .chartXScale(domain: dates, range: .plotDimension(endPadding: 20))
        .chartYScale(domain: scale.floor...scale.ceiling)
        .chartYAxis {
            AxisMarks(position: .leading, values: scale.ticks) { value in
                AxisGridLine().foregroundStyle(Palette.separator)
                AxisValueLabel {
                    if let number = value.as(Double.self) {
                        Text(scale.label(number))
                            .font(QuaiFont.caption.monospacedDigit())
                            .foregroundStyle(Palette.tertiaryText)
                    }
                }
            }
        }
        .chartYAxisLabel(position: .topLeading) {
            Text(scale.unit)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.tertiaryText)
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: axis.unit, count: axis.count)) { _ in
                AxisValueLabel(format: axis.format)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .chartOverlay { proxy in
            ChartCursor(
                proxy: proxy, points: points, scale: scale, tint: tint, readout: readout, hourly: period.isHourly, tapped: tapped, isHeld: $isHeld
            )
        }
    }
}

/// The cursor over a chart: while a finger holds it, a line and a round at the reading nearest the finger, what
/// it says over them. Drawn over the chart rather than in it, so a move draws the cursor alone.
private struct ChartCursor: View {
    let proxy: ChartProxy
    let points: [ChartPoint]
    let scale: ChartScale
    let tint: Color
    let readout: (Double) -> String
    let hourly: Bool
    let tapped: (Date) -> Void
    @Binding var isHeld: Bool
    @State private var date: Date?
    @State private var readoutSize = CGSize.zero

    private var point: ChartPoint? { date.flatMap { points.point(near: $0) } }

    var body: some View {
        GeometryReader { geometry in
            let plot = proxy.plotFrame.map { geometry[$0] } ?? .zero
            let dateAt = { (location: CGPoint) -> Date? in proxy.value(atX: location.x - plot.minX) }
            Rectangle()
                .fill(.clear)
                .contentShape(Rectangle())
                // UIKit's long press, not a SwiftUI drag: a finger that moves before it fires
                // makes it fail, so the screen scrolls and the back swipe works over the chart.
                .gesture(CursorPress { location in
                    date = location.flatMap(dateAt)
                    if isHeld != (date != nil) { isHeld = date != nil }
                })
                .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                    if date == nil, let date = dateAt(tap.location) { tapped(date) }
                })
            if let point { drawn(at: point, plot: plot, width: geometry.size.width) }
        }
        .sensoryFeedback(.selection, trigger: point?.date)
    }

    @ViewBuilder private func drawn(at point: ChartPoint, plot: CGRect, width: CGFloat) -> some View {
        if let left = proxy.position(forX: point.date), let height = proxy.position(forY: scale.value(point.value)),
           let top = proxy.position(forY: scale.ceiling), let bottom = proxy.position(forY: scale.curveFloor)
        {
            let round = CGPoint(x: plot.minX + left, y: plot.minY + height)
            Group {
                Rectangle()
                    .fill(Palette.secondaryText.opacity(0.5))
                    .frame(width: 1, height: max(bottom - top, 0))
                    .position(x: round.x, y: plot.minY + (top + bottom) / 2)
                Circle()
                    .fill(tint)
                    .frame(width: 9, height: 9)
                    .position(round)
                CursorReadout(value: readout(point.value), when: point.when(hourly: hourly))
                    .fixedSize()
                    .onGeometryChange(for: CGSize.self) { $0.size } action: { readoutSize = $0 }
                    .position(Self.readoutCenter(over: round, size: readoutSize, width: width))
            }
            .allowsHitTesting(false)
        }
    }

    /// Over the round, kept whole within the chart.
    private static func readoutCenter(over round: CGPoint, size: CGSize, width: CGFloat) -> CGPoint {
        let half = size.width / 2
        return CGPoint(
            x: min(max(round.x, half), max(width - half, half)),
            y: max(round.y - 10 - size.height / 2, size.height / 2)
        )
    }
}

/// Holding a finger on a chart: where it is while held, nil once lifted. A UIKit long press, which
/// fails as soon as the finger moves before it fires (the scroll and the back swipe win), then
/// follows the finger once it did.
private struct CursorPress: UIGestureRecognizerRepresentable {
    let moved: (CGPoint?) -> Void

    func makeUIGestureRecognizer(context _: Context) -> UILongPressGestureRecognizer {
        let press = UILongPressGestureRecognizer()
        press.minimumPressDuration = 0.2
        return press
    }

    func handleUIGestureRecognizerAction(_ recognizer: UILongPressGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began, .changed: moved(context.converter.localLocation)
        default: moved(nil)
        }
    }
}

/// Over the cursor: the value then, and when.
private struct CursorReadout: View {
    let value: String
    let when: String

    var body: some View {
        VStack(spacing: 1) {
            Text(value)
                .font(QuaiFont.caption.monospacedDigit().weight(.semibold))
                .foregroundStyle(Palette.primaryText)
            Text(when)
                .font(.system(.caption2).monospacedDigit())
                .foregroundStyle(Palette.secondaryText)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Palette.raised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

/// A mark shown on the chart: a round in its service's color, its arrow inside.
private struct MarkBadge: View {
    let mark: ChartTick

    var body: some View {
        ZStack {
            Circle().fill(mark.color)
            Image(systemName: mark.symbol)
                .font(.system(size: 9, weight: .heavy))
                .foregroundStyle(mark.ink)
        }
        .frame(width: 18, height: 18)
    }
}
