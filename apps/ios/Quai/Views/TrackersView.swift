import Charts
import SwiftUI

typealias TrackerRatio = Components.Schemas.TrackerRatio

extension Components.Schemas.TrackerRatio: Identifiable {
    var id: String { tracker }
}

extension Components.Schemas.RatioReading {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// A ratio's change over the period: the card says it whole, the tile its amount.
struct RatioChange: Equatable {
    /// "+0.18", "−0.05"; empty when too small to show in hundredths.
    let amount: String
    /// "this month".
    let span: String
    /// Up: said in the accent; down or flat: in secondary text.
    let isUp: Bool

    /// "+0.18 this month", "−0.05 this week", "No change this year".
    var text: String { amount.isEmpty ? "No change \(span)" : "\(amount) \(span)" }
}

extension Components.Schemas.TrackerRatio {
    /// Freeleech at its last reading, a reading that still stands (GLOSSARY: Freeleech).
    var isFreeleech: Bool { freeleech == true && notRead == nil }

    /// The tile's figure: "2.41"; "Not read" when the last read failed and none came before; "Not yet" before the first.
    var tileRatio: String {
        if let ratio { return Format.ratio(ratio) }
        return notRead == nil ? "Not yet" : "Not read"
    }

    /// The last reading's ratio less the period's first; nil under two readings.
    func change(over period: StoragePeriod, locale: Locale = .current) -> RatioChange? {
        guard readings.count > 1, let first = readings.first, let last = readings.last else { return nil }
        // In hundredths, as the ratio shows: a change too small to show is no change.
        let hundredths = ((last.ratio - first.ratio) * 100).rounded()
        if hundredths == 0 { return RatioChange(amount: "", span: period.span, isUp: false) }
        let sign = hundredths > 0 ? "+" : "−"
        let amount = "\(sign)\(Format.ratio(abs(hundredths) / 100, locale: locale))"
        return RatioChange(amount: amount, span: period.span, isUp: hundredths > 0)
    }

    /// Its indexer is disabled in Prowlarr (GLOSSARY: Tracker): Radarr and Sonarr don't download from it.
    var isDisabled: Bool { disabled == true }

    /// Under the tile's ratio: "Not read" (in the to-fix color), "Disabled", or the change over the tile's period; nothing without one.
    func tileNote(locale: Locale = .current) -> (text: String, color: Color)? {
        if notRead != nil { return ("Not read", Palette.toFix) }
        if isDisabled { return ("Disabled", Palette.secondaryText) }
        guard let change = change(over: TrackersTile.period, locale: locale), !change.amount.isEmpty else { return nil }
        return (change.amount, change.isUp ? Palette.accent : Palette.secondaryText)
    }

    /// Under "Ratio not read": the last ratio read, when there is one, then what to do.
    var notReadAdvice: String {
        let advice = "Set a new key in Quai Home's console, Trackers."
        guard let ratio, let readAt else { return advice }
        let when = Date(timeIntervalSince1970: readAt / 1000).formatted(.relative(presentation: .named))
        return "Last read \(when) (\(Format.ratio(ratio))). \(advice)"
    }

    /// Under a disabled tracker's chart: "Disabled in Prowlarr by Quai on Dec 1: Radarr and Sonarr
    /// don't download from it."; without Quai's date, disabled by hand. Nil while enabled.
    func disabledNote(locale: Locale = .current, timeZone: TimeZone = .current) -> String? {
        guard isDisabled else { return nil }
        let consequence = "Radarr and Sonarr don't download from it."
        guard let disabledAt else { return "Disabled in Prowlarr: \(consequence)" }
        let day = Date(timeIntervalSince1970: disabledAt / 1000).day(locale: locale, timeZone: timeZone)
        return "Disabled in Prowlarr by Quai on \(day): \(consequence)"
    }

    /// "↑ 4.82 TB uploaded  ↓ 2 TB downloaded", what the tracker gives of them; nil when neither.
    var transfer: String? {
        let parts = [
            uploadedBytes.map { "↑ \(Format.bytes($0)) uploaded" },
            downloadedBytes.map { "↓ \(Format.bytes($0)) downloaded" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: "  ")
    }

    /// Its ratio over the period, as its chart draws it.
    var points: [ChartPoint] { readings.map { ChartPoint(date: $0.date, value: $0.ratio) } }

    /// Its bonus points (GLOSSARY) gained over the period: the last reading's less the period's first
    /// that has them, "+16,800"; nil under two such readings, or when they didn't grow.
    func bonusPointsGained(locale: Locale = .current) -> String? {
        let counted = readings.compactMap(\.bonusPoints)
        guard counted.count > 1, let first = counted.first, let last = counted.last else { return nil }
        let gained = (last - first).rounded()
        return gained > 0 ? "+\(Format.count(gained, locale: locale))" : nil
    }

    /// "18,240 bonus points · +16,800 this month · 58 an hour · seeding 64": what the tracker gives of
    /// them (GLOSSARY: Bonus points); nil when it gives neither its bonus points nor its seeds.
    func seedNote(over period: StoragePeriod, locale: Locale = .current) -> String? {
        let parts = [
            bonusPoints.map { "\(Format.count($0, locale: locale)) bonus points" },
            bonusPoints == nil ? nil : bonusPointsGained(locale: locale).map { "\($0) \(period.span)" },
            bonusPointsPerHour.map { "\(Format.count($0, locale: locale)) an hour" },
            seeding.map { "seeding \(Format.count($0, locale: locale))" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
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

    /// "Nov 28": the day alone.
    func day(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        formatted(Date.FormatStyle(locale: locale, timeZone: timeZone).month(.abbreviated).day())
    }
}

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
            HStack(spacing: 6) {
                TileLabel(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers)
                Text("· ratio")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(trackers.prefix(Self.smallRows)) { tracker in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(tracker.name)
                            .font(QuaiFont.subheadline)
                            .foregroundStyle(tracker.isDisabled ? Palette.secondaryText : Palette.primaryText)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if let trend = Self.trend(tracker) {
                            Image(systemName: trend.systemImage)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(trend.color)
                                .accessibilityLabel(trend.label)
                        }
                        Text(tracker.tileRatio)
                            .font(.system(size: 16, weight: .bold))
                            .monospacedDigit()
                            .foregroundStyle(
                                tracker.notRead != nil ? Palette.toFix : tracker.ratio == nil || tracker.isDisabled ? Palette.secondaryText : Palette.primaryText
                            )
                            .lineLimit(1)
                    }
                }
            }
            if trackers.count > Self.smallRows {
                Text("+ \(trackers.count - Self.smallRows) more")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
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
            : RatioTrend(systemImage: "arrow.down", color: Palette.secondaryText, label: "down \(change.amount) this week")
    }

    private var largeBody: some View {
        Tile {
            HStack {
                TileLabel(title: "Trackers", systemImage: "arrow.up.arrow.down", color: Palette.trackers)
                Text("· \(Self.periodLabel)")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
            VStack(spacing: 4) {
                ForEach(trackers.prefix(Self.rows)) { tracker in
                    TrackerTileRow(tracker: tracker)
                }
            }
            if trackers.count > Self.rows {
                Text("+ \(trackers.count - Self.rows) more")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Trackers: the ratios over time")
    }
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
        tracker.notRead == nil && !tracker.isDisabled && tracker.change(over: TrackersTile.period)?.isUp == true ? Palette.accent : Palette.secondaryText
    }

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Text(tracker.name)
                    .font(QuaiFont.subheadline.weight(.medium))
                    .foregroundStyle(tracker.isDisabled ? Palette.secondaryText : Palette.primaryText)
                    .lineLimit(1)
                if tracker.isFreeleech {
                    Badge(text: "FREELEECH", fill: Palette.accent.opacity(0.16), color: Palette.accent)
                }
            }
            Spacer(minLength: 8)
            if tracker.points.count > 1 {
                RatioSparkline(points: tracker.points, color: curveColor)
                    .frame(width: 64, height: 22)
            }
            VStack(alignment: .trailing, spacing: 0) {
                Text(tracker.tileRatio)
                    .font(.system(size: 17, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(
                        tracker.ratio == nil || tracker.notRead != nil || tracker.isDisabled ? Palette.secondaryText : Palette.primaryText
                    )
                    .lineLimit(1)
                if let note = tracker.tileNote() {
                    Text(note.text)
                        .font(.system(size: 11, weight: .semibold))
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

/// Trackers: each tracker's ratio over time, with its upload and download (GLOSSARY: Ratio
/// readings). One card per tracker followed, in the console's order.
struct TrackersView: View {
    @Environment(Connection.self) private var connection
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

/// One tracker: its ratio now and its change over the period, why it wasn't read, its chart with
/// its Low ratio threshold, whether it is disabled (Enable), its upload and download, its bonus
/// points and seeds.
struct TrackerCard: View {
    let tracker: TrackerRatio
    let period: StoragePeriod
    @Environment(Connection.self) private var connection
    @State private var enabling = false
    @State private var failure: String?

    private var tint: Color { tracker.notRead == nil ? Palette.trackers : Palette.toFix }
    /// The curve: grey while it is disabled.
    private var curveTint: Color { tracker.isDisabled ? Palette.secondaryText : Palette.accent }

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
                } else if tracker.isDisabled {
                    Badge(text: "DISABLED", fill: Color.white.opacity(0.08), color: Palette.secondaryText)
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
                ReadingsChart(
                    points: tracker.points,
                    // The threshold in the range, so its line shows.
                    scale: ChartScale(ratios: tracker.readings.map(\.ratio) + [tracker.threshold].compactMap(\.self)),
                    period: period,
                    tint: curveTint,
                    readout: { Format.ratio($0) },
                    threshold: tracker.threshold
                )
                .frame(height: 150)
                .accessibilityLabel("\(tracker.name): ratio over time")
                .accessibilityValue(tracker.ratio.map { "\(Format.ratio($0)) now" } ?? "Not read")
            } else {
                Text("A reading every hour.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
            if let note = tracker.disabledNote() {
                Text(note)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Button(action: enable) {
                    if enabling { ProgressView() } else { Text("Enable") }
                }
                .buttonStyle(FixButtonStyle(prominent: false))
                .disabled(enabling)
            }
            if let transfer = tracker.transfer {
                Text(transfer)
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
            }
            if let seedNote = tracker.seedNote(over: period) {
                Label(seedNote, systemImage: "star.circle")
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .contain)
        .alert("Couldn't enable it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    /// Enables its indexer in Prowlarr again, then reads the trackers again.
    private func enable() {
        enabling = true
        Task {
            do { try await connection.enableIndexer(of: tracker, period: period) } catch { failure = error.message(replacing: failure) }
            enabling = false
        }
    }
}
